//! The only code that uses the internet. It talks to Google's Gemini and to nothing else,
//! and only while the person asks for a prompt or saves their key.

use windows::core::{w, HSTRING, PCWSTR};
use windows::Win32::Networking::WinHttp::*;

const HOST: PCWSTR = w!("generativelanguage.googleapis.com");
const NO_INTERNET: &str = "No connection to Gemini. Check your internet.";

struct Handle(*mut core::ffi::c_void);

impl Handle {
    fn new(raw: *mut core::ffi::c_void) -> Result<Self, String> {
        if raw.is_null() { Err(NO_INTERNET.into()) } else { Ok(Self(raw)) }
    }
}

impl Drop for Handle {
    fn drop(&mut self) {
        let _ = unsafe { WinHttpCloseHandle(self.0) };
    }
}

/// Sends `body`, or only asks when there is none. Returns the status and the answer.
pub fn gemini(path: &str, key: &str, body: Option<&[u8]>) -> Result<(u32, Vec<u8>), String> {
    // A key with a line break in it could add headers of its own.
    if key.is_empty() || !key.bytes().all(|b| b.is_ascii_graphic()) {
        return Err("This does not look like a key.".into());
    }
    let failed = |_| NO_INTERNET.to_owned();
    unsafe {
        let session = Handle::new(WinHttpOpen(w!("Dewdrop"), WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY, PCWSTR::null(), PCWSTR::null(), 0))?;
        WinHttpSetTimeouts(session.0, 10_000, 10_000, 30_000, 45_000).map_err(failed)?;
        let server = Handle::new(WinHttpConnect(session.0, HOST, INTERNET_DEFAULT_HTTPS_PORT, 0))?;
        let verb = if body.is_some() { w!("POST") } else { w!("GET") };
        let request = Handle::new(WinHttpOpenRequest(server.0, verb, &HSTRING::from(path), PCWSTR::null(), PCWSTR::null(), std::ptr::null(), WINHTTP_FLAG_SECURE))?;
        let headers: Vec<u16> = format!("Content-Type: application/json\r\nx-goog-api-key: {key}").encode_utf16().collect();
        let body = body.unwrap_or_default();
        let start = (!body.is_empty()).then_some(body.as_ptr().cast());
        WinHttpSendRequest(request.0, Some(&headers), start, body.len() as u32, body.len() as u32, 0).map_err(failed)?;
        WinHttpReceiveResponse(request.0, std::ptr::null_mut()).map_err(failed)?;
        let (mut status, mut size) = (0u32, 4u32);
        WinHttpQueryHeaders(request.0, WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER, PCWSTR::null(), Some((&raw mut status).cast()), &mut size, std::ptr::null_mut()).map_err(failed)?;
        let mut answer = vec![];
        let mut part = [0u8; 8192];
        loop {
            let mut read = 0;
            WinHttpReadData(request.0, part.as_mut_ptr().cast(), part.len() as u32, &mut read).map_err(failed)?;
            if read == 0 || answer.len() > 4_000_000 {
                return Ok((status, answer));
            }
            answer.extend_from_slice(&part[..read as usize]);
        }
    }
}
