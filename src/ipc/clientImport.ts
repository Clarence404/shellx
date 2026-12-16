import { invoke } from "@tauri-apps/api/core";
import type { ClientPresence, ImportClient, ImportScan } from "../types/clientImport";

/** Quick scan of every supported client — which ones have sessions to offer. */
export const clientImportDetect = () =>
  invoke<ClientPresence[]>("client_import_detect");

/** Full host list for one client. `path` overrides the default location. */
export const clientImportScan = (client: ImportClient, path?: string) =>
  invoke<ImportScan>("client_import_scan", { args: { client, path: path ?? null } });
