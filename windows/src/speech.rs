//! The microphone, the voice, and the name. "Hey Dewdrop" is recognized by Windows itself
//! on this PC, and only while that is switched on.

use island_core::{Ears, Heard, Order};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;
use windows::core::{w, Interface, HSTRING, PCWSTR};
use windows::Win32::Foundation::{CloseHandle, HANDLE};
use windows::Win32::Media::Audio::*;
use windows::Win32::Media::Speech::*;
use windows::Win32::System::Com::{CoCreateInstance, CoInitializeEx, CoTaskMemFree, CLSCTX_ALL, COINIT_MULTITHREADED};
use windows::Win32::System::Threading::{CreateEventW, WaitForSingleObject};

const RATE: u32 = 16_000;
const PART: usize = 800; // a twentieth of a second
const PARTS: usize = 8;
const NO_MICROPHONE: &str = "No microphone. Check it in Windows Settings.";

struct Recorder {
    device: HWAVEIN,
    ready: HANDLE,
    parts: Vec<Box<(WAVEHDR, [i16; PART])>>,
}

impl Recorder {
    fn start() -> Result<Self, String> {
        let format = WAVEFORMATEX {
            wFormatTag: WAVE_FORMAT_PCM as u16,
            nChannels: 1,
            nSamplesPerSec: RATE,
            nAvgBytesPerSec: RATE * 2,
            nBlockAlign: 2,
            wBitsPerSample: 16,
            cbSize: 0,
        };
        unsafe {
            let ready = CreateEventW(None, false, false, None).map_err(|_| NO_MICROPHONE)?;
            let mut device = HWAVEIN::default();
            if waveInOpen(Some(&mut device), WAVE_MAPPER, &format, Some(ready.0 as usize), None, CALLBACK_EVENT) != 0 {
                let _ = CloseHandle(ready);
                return Err(NO_MICROPHONE.into());
            }
            let mut recorder = Self { device, ready, parts: vec![] };
            for _ in 0..PARTS {
                // Boxed, because Windows keeps the address of each part.
                let mut part = Box::new((WAVEHDR::default(), [0i16; PART]));
                part.0.lpData = windows::core::PSTR(part.1.as_mut_ptr().cast());
                part.0.dwBufferLength = (PART * 2) as u32;
                waveInPrepareHeader(device, &mut part.0, size_of::<WAVEHDR>() as u32);
                waveInAddBuffer(device, &mut part.0, size_of::<WAVEHDR>() as u32);
                recorder.parts.push(part);
            }
            if waveInStart(device) != 0 {
                return Err(NO_MICROPHONE.into());
            }
            Ok(recorder)
        }
    }

    /// Hands over what was recorded since the last time.
    fn read(&mut self, mut take: impl FnMut(&[i16])) {
        unsafe { WaitForSingleObject(self.ready, 100) };
        for _ in 0..PARTS {
            // They fill in order, so the first one is always the oldest.
            // SAFETY: Windows changes the flags from its own thread.
            let flags = unsafe { std::ptr::read_volatile(&raw const self.parts[0].0.dwFlags) };
            if flags & WHDR_DONE == 0 {
                return;
            }
            let mut part = self.parts.remove(0);
            let count = part.0.dwBytesRecorded as usize / 2;
            take(&part.1[..count.min(PART)]);
            part.0.dwFlags &= !WHDR_DONE;
            unsafe { waveInAddBuffer(self.device, &mut part.0, size_of::<WAVEHDR>() as u32) };
            self.parts.push(part);
        }
    }
}

impl Drop for Recorder {
    fn drop(&mut self) {
        unsafe {
            waveInReset(self.device); // gives every part back
            for part in &mut self.parts {
                waveInUnprepareHeader(self.device, &mut part.0, size_of::<WAVEHDR>() as u32);
            }
            waveInClose(self.device);
            let _ = CloseHandle(self.ready);
        }
    }
}

/// Records until the talking stops. "Done" ends it early and keeps what was said.
pub fn listen(patience: f32, mut level: impl FnMut(f32), mut order: impl FnMut() -> Option<Order>) -> Result<Heard, String> {
    let mut recorder = Recorder::start()?;
    let mut ears = Ears::new(patience);
    loop {
        match order() {
            Some(Order::Done) if ears.heard => break,
            Some(other) => return Ok(Heard::Order(other)),
            None => {}
        }
        let (mut loud, mut over) = (0.0f32, false);
        recorder.read(|samples| {
            let sound = ears.listen(samples);
            loud = loud.max(sound.level);
            over |= sound.over;
        });
        level(loud);
        if over {
            break;
        }
    }
    Ok(ears.recording().map_or(Heard::Nothing, Heard::Sound))
}

fn start_com() {
    let _ = unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) };
}

/// Waits until it is said, so the microphone does not hear it.
pub fn say(text: &str) {
    start_com();
    unsafe {
        if let Ok(voice) = CoCreateInstance::<_, ISpVoice>(&SpVoice, None, CLSCTX_ALL) {
            let _ = voice.Speak(&HSTRING::from(text), SPF_DEFAULT.0 as u32, None);
        }
    }
}

const NAMES: [PCWSTR; 2] = [w!("hey dewdrop"), w!("hey dew drop")];
/// Without other choices, anything that sounds a little like the name would count as it.
const OTHERS: [PCWSTR; 12] = [
    w!("hey"), w!("hey there"), w!("hey you"), w!("hey dude"), w!("hey drop"), w!("hey do"),
    w!("dewdrop"), w!("they do drop"), w!("raindrop"), w!("hey what's up"), w!("okay"), w!("hey do that"),
];
const NAME_RULE: u32 = 1;

fn english_engine() -> windows::core::Result<ISpObjectToken> {
    unsafe {
        let all: ISpObjectTokenCategory = CoCreateInstance(&SpObjectTokenCategory, None, CLSCTX_ALL)?;
        all.SetId(SPCAT_RECOGNIZERS, false)?;
        // American, British, Australian, Canadian and Indian English.
        for language in [w!("Language=409"), w!("Language=809"), w!("Language=c09"), w!("Language=1009"), w!("Language=4009")] {
            let mut found = None;
            if all.EnumTokens(language, PCWSTR::null())?.Next(1, &mut found, None).is_ok() {
                if let Some(token) = found {
                    return Ok(token);
                }
            }
        }
        Err(windows::core::Error::empty())
    }
}

/// Listens to the microphone, or to a sound file in tests, and reports every "Hey Dewdrop"
/// until `on` is false.
fn wait_for_name(on: &AtomicBool, file: Option<&str>, heard: impl Fn()) -> windows::core::Result<()> {
    start_com();
    unsafe {
        let engine: ISpRecognizer = CoCreateInstance(&SpInprocRecognizer, None, CLSCTX_ALL)?;
        engine.SetRecognizer(&english_engine()?)?;
        if let Some(file) = file {
            let sound: ISpStream = CoCreateInstance(&SpStream, None, CLSCTX_ALL)?;
            sound.BindToFile(&HSTRING::from(file), SPFM_OPEN_READONLY, None, None, 0)?;
            engine.SetInput(&sound, true)?;
        } else {
            let microphone: ISpAudio = CoCreateInstance(&SpMMAudioIn, None, CLSCTX_ALL)?;
            engine.SetInput(&microphone, true)?;
        }
        let context = engine.CreateRecoContext()?;
        context.SetNotifyWin32Event()?;
        let interest = 1u64 << SPEI_RECOGNITION.0 | 1 << SPEI_END_SR_STREAM.0 | 1 << 30 | 1 << 33; // the last two are required marks
        context.SetInterest(interest, interest)?;
        let grammar = context.CreateGrammar(1)?;
        for (id, phrases) in [(NAME_RULE, &NAMES[..]), (2, &OTHERS[..])] {
            let mut state = SPSTATEHANDLE::default();
            grammar.GetRule(PCWSTR::null(), id, (SPRAF_TopLevel.0 | SPRAF_Active.0) as u32, true, &mut state)?;
            for phrase in phrases {
                grammar.AddWordTransition(state, SPSTATEHANDLE::default(), *phrase, w!(" "), SPWT_LEXICAL, 1.0, std::ptr::null())?;
            }
        }
        grammar.Commit(0)?;
        grammar.SetRuleIdState(0, SPRS_ACTIVE)?;
        while on.load(Ordering::Relaxed) {
            let _ = context.WaitForNotifyEvent(250);
            loop {
                let (mut event, mut count) = (SPEVENT::default(), 0);
                if context.GetEvents(1, &mut event, &mut count).is_err() || count == 0 {
                    break;
                }
                let kind = event._bitfield & 0xffff;
                if kind == SPEI_END_SR_STREAM.0 {
                    // The microphone was taken away, or the test file is over.
                    return if file.is_some() { Ok(()) } else { Err(windows::core::Error::empty()) };
                }
                if kind != SPEI_RECOGNITION.0 || event.lParam.0 == 0 {
                    continue;
                }
                // SAFETY: with this event Windows hands over one result, which is ours to free.
                let result = ISpRecoResult::from_raw(event.lParam.0 as *mut _);
                let phrase = result.GetPhrase()?;
                let rule = &(*phrase).Base.Rule;
                // 1 is "high"; anything lower may have been the television.
                let sure = rule.ulId == NAME_RULE && rule.Confidence >= 1;
                if file.is_some() {
                    eprintln!("rule {} confidence {} score {}", rule.ulId, rule.Confidence, rule.SREngineConfidence);
                }
                CoTaskMemFree(Some(phrase.cast()));
                if sure {
                    heard();
                }
            }
        }
        Ok(())
    }
}

/// Returns false if Windows cannot recognize English on this PC.
pub fn can_hear_name() -> bool {
    start_com();
    english_engine().is_ok()
}

/// Listens for the name on its own thread, and starts again when the microphone changes.
pub fn start_waiting(on: Arc<AtomicBool>, heard: impl Fn() + Send + 'static) {
    std::thread::spawn(move || {
        while on.load(Ordering::Relaxed) {
            if let Err(err) = wait_for_name(&on, None, &heard) {
                eprintln!("Not listening for the name: {err}");
                std::thread::sleep(Duration::from_secs(5));
            }
        }
    });
}

/// For the build's test: how often the name is heard in a sound file.
pub fn count_names(file: &str) -> Result<usize, String> {
    let count = std::cell::Cell::new(0);
    wait_for_name(&AtomicBool::new(true), Some(file), || count.set(count.get() + 1)).map_err(|e| e.to_string())?;
    Ok(count.get())
}
