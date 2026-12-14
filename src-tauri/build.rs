fn main() {
    // The app icon is compiled into the exe and the window; without this, a cached build
    // keeps the old icon after `pnpm tauri icon` regenerates the files.
    println!("cargo:rerun-if-changed=icons");
    tauri_build::build()
}
