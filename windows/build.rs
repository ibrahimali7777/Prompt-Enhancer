use std::{fs, path::Path};

// The screen is shared with the basic version, so both always look the same.
fn main() {
    let from = Path::new("../basic/src");
    let to = Path::new("ui");
    fs::create_dir_all(to.join("fonts")).unwrap();
    for file in ["style.css", "renderer.js", "glass.js", "fonts/inter-latin-opsz-normal.woff2", "fonts/inter-latin-ext-opsz-normal.woff2"] {
        fs::copy(from.join(file), to.join(file)).unwrap();
        println!("cargo:rerun-if-changed=../basic/src/{file}");
    }
    println!("cargo:rerun-if-changed=../basic/src/index.html");
    let html = fs::read_to_string(from.join("index.html")).unwrap();
    // Tauri's page-to-Rust messages use this local-only address.
    let allowed = html.replace("default-src 'none';", "default-src 'none'; connect-src ipc: http://ipc.localhost;");
    assert_ne!(html, allowed, "the page's security policy has changed");
    fs::write(to.join("index.html"), allowed).unwrap();

    tauri_build::build();
}
