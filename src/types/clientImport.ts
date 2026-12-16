// Mirrors src-tauri/src/clients/mod.rs (serde camelCase).

export type ImportClient = "finalShell" | "putty" | "xshell" | "mobaXterm" | "secureCrt";

export type PasswordState = "recovered" | "none" | "locked";

export interface ImportHost {
  label: string;
  host: string;
  port: number;
  user: string;
  authMethod: string; // "password" | "publickey"
  keyPath?: string | null;
  group?: string | null;
  passwordState: PasswordState;
  password?: string | null;
}

export interface SkippedHost {
  label: string;
  reason: string;
}

export interface ImportScan {
  client: ImportClient;
  source: string;
  found: boolean;
  hosts: ImportHost[];
  skipped: SkippedHost[];
}

export interface ClientPresence {
  client: ImportClient;
  found: boolean;
  hosts: number;
}
