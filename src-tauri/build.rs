fn main() {
    // Rebuild the native binary when CI changes the Netlify API origin so a
    // cached Cargo artifact can never retain a stale endpoint.
    println!("cargo:rerun-if-env-changed=RYANAI_API_BASE_URL");
    tauri_build::build()
}
