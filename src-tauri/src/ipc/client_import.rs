//! Commands behind the "import from another SSH client" dialog.
//!
//! `client_import_detect` runs a quick scan of every supported client so the
//! dialog can show which ones have sessions to offer; `client_import_scan`
//! returns the full host list for one client, ready to tick and import.

use crate::clients::{self, Client, ClientPresence, ImportScan};
use serde::Deserialize;

#[derive(Deserialize)]
pub struct ScanArgs {
    pub client: Client,
    /// Optional path to a hand-picked file or directory, overriding the
    /// client's default location. Ignored by registry-based clients.
    pub path: Option<String>,
}

#[tauri::command]
pub fn client_import_detect() -> Vec<ClientPresence> {
    clients::detect()
}

#[tauri::command]
pub fn client_import_scan(args: ScanArgs) -> ImportScan {
    let path = args.path.as_deref().map(std::path::Path::new);
    let scan = clients::scan(args.client, path);
    crate::log_info!(
        crate::logs::categories::HOST,
        "scanned client for import",
        "client": format!("{:?}", args.client),
        "found": scan.found,
        "hosts": scan.hosts.len(),
        "skipped": scan.skipped.len(),
    );
    scan
}
