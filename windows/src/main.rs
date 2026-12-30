#![cfg_attr(all(windows, not(debug_assertions)), windows_subsystem = "windows")]

#[cfg(windows)]
mod app;
#[cfg(windows)]
mod dewdrop;
#[cfg(windows)]
mod hands;
#[cfg(windows)]
mod speech;
#[cfg(windows)]
mod web;
#[cfg(windows)]
mod win;

fn main() {
    #[cfg(windows)]
    app::run();
    #[cfg(not(windows))]
    println!("This app is for Windows.");
}
