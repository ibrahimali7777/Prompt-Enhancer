use std::{fs, path::Path};

fn main() {
    let from = Path::new("ui-src");
    let to = Path::new("ui");
    fs::create_dir_all(to.join("fonts")).unwrap();
    for file in ["style.css", "renderer.js", "dewdrop.js", "glass.js", "fonts/inter-latin-opsz-normal.woff2", "fonts/inter-latin-ext-opsz-normal.woff2"] {
        fs::copy(from.join(file), to.join(file)).unwrap();
        println!("cargo:rerun-if-changed=ui-src/{file}");
    }
    println!("cargo:rerun-if-changed=ui-src/index.html");
    let html = fs::read_to_string(from.join("index.html")).unwrap();
    // Tauri's page-to-Rust messages use this local-only address.
    let allowed = html.replace("default-src 'none';", "default-src 'none'; connect-src ipc: http://ipc.localhost;");
    assert_ne!(html, allowed, "the page's security policy has changed");
    fs::write(to.join("index.html"), allowed).unwrap();

    // The rest of the code can also be tested on other systems.
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows") {
        tauri_build::build();
    }
}
