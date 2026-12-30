// Records until the person stops talking, and gives back a small WAV file.
// Recording works in iPhone home screen apps; the browser's own speech recognition
// does not work there reliably, so the AI listens to the recording instead.

const RATE = 16000;
const LONGEST = 60; // seconds
const QUIET = 1.5; // seconds of silence that end it
const PATIENCE = 6; // seconds to wait for the first word

export function record(onLevel) {
  let finish;
  let cancelled = false;
  let over = false;
  const stopped = new Promise((go) => { finish = go; });
  const result = (async () => {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('This browser cannot use the microphone.');
    // Made before waiting, because iPhones only allow it right after a tap.
    const audio = new (window.AudioContext ?? window.webkitAudioContext)();
    audio.resume();
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    } catch (err) {
      audio.close();
      throw new Error(err.name === 'NotAllowedError' ? 'Allow the microphone for Dewdrop, then try again.' : 'No microphone was found.');
    }
    const parts = [];
    let heard = false;
    let silent = 0;
    let length = 0;
    let floor = 0.01; // how loud the room is
    const source = audio.createMediaStreamSource(stream);
    const tap = audio.createScriptProcessor(4096, 1, 1);
    tap.onaudioprocess = ({ inputBuffer }) => {
      if (over) return;
      const samples = inputBuffer.getChannelData(0);
      parts.push(new Float32Array(samples));
      const loud = Math.sqrt(samples.reduce((sum, v) => sum + v * v, 0) / samples.length);
      const seconds = samples.length / audio.sampleRate;
      length += seconds;
      if (!heard) floor = Math.min(0.03, floor * 0.9 + loud * 0.1);
      const talking = loud > Math.max(0.012, floor * 2.2);
      if (talking) { heard = true; silent = 0; } else silent += seconds;
      onLevel(Math.min(1, loud * 7));
      if ((heard && silent > QUIET) || (!heard && length > PATIENCE) || length > LONGEST) finish();
    };
    source.connect(tap);
    tap.connect(audio.destination);
    await stopped;
    over = true;
    onLevel(0);
    tap.disconnect();
    source.disconnect();
    for (const track of stream.getTracks()) track.stop();
    const rate = audio.sampleRate;
    audio.close();
    return heard && !cancelled ? wav(parts, rate) : null;
  })();
  return { result, stop: () => finish(), cancel: () => { cancelled = true; finish(); } };
}

export function wav(parts, rate) {
  const all = new Float32Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { all.set(p, at); at += p.length; }
  const step = rate / RATE;
  const count = Math.floor(all.length / step);
  const file = new DataView(new ArrayBuffer(44 + count * 2));
  const text = (from, s) => [...s].forEach((c, i) => file.setUint8(from + i, c.charCodeAt(0)));
  text(0, 'RIFF'); file.setUint32(4, 36 + count * 2, true); text(8, 'WAVEfmt ');
  file.setUint32(16, 16, true); file.setUint16(20, 1, true); file.setUint16(22, 1, true);
  file.setUint32(24, RATE, true); file.setUint32(28, RATE * 2, true); file.setUint16(32, 2, true); file.setUint16(34, 16, true);
  text(36, 'data'); file.setUint32(40, count * 2, true);
  for (let i = 0; i < count; i++) {
    // The average of the samples in between, so high tones do not turn into noise.
    const from = Math.floor(i * step);
    const to = Math.max(from + 1, Math.floor((i + 1) * step));
    let sum = 0;
    for (let k = from; k < to; k++) sum += all[k];
    file.setInt16(44 + i * 2, Math.max(-1, Math.min(1, sum / (to - from))) * 32767, true);
  }
  return new Uint8Array(file.buffer);
}

export function base64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(s);
}
