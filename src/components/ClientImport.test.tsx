import { render, screen, waitFor, cleanup } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { ClientImport } from "./ClientImport";
import { useHostsStore } from "../state/hosts";
import { clientImportDetect, clientImportScan } from "../ipc/clientImport";
import { saveHost } from "../ipc/hosts";
import type { Mock } from "vitest";
import type { ClientPresence, ImportHost, ImportScan } from "../types/clientImport";
import type { HostInfo } from "../types/host";

vi.mock("../ipc/clientImport", () => ({
  clientImportDetect: vi.fn(),
  clientImportScan: vi.fn(),
}));
vi.mock("../ipc/hosts", () => ({
  saveHost: vi.fn(),
  listHosts: vi.fn(),
  keychainAvailable: vi.fn(),
  updateHost: vi.fn(),
  deleteHost: vi.fn(),
}));

function host(over: Partial<ImportHost> = {}): ImportHost {
  return {
    label: "web",
    host: "10.0.0.1",
    port: 22,
    user: "root",
    authMethod: "password",
    keyPath: null,
    group: null,
    passwordState: "locked",
    password: null,
    ...over,
  };
}

function saved(over: Partial<HostInfo> = {}): HostInfo {
  return {
    id: "h1", label: "web", host: "10.0.0.1", port: 22, username: "root",
    notes: null, created_at: 0, last_connected_at: null, sort_order: 0,
    auth_method: "password", key_path: null, connection_mode: "terminal_only",
    group_name: null,
    ...over,
  } as HostInfo;
}

const detect = (over: Partial<ClientPresence>[] = []): ClientPresence[] =>
  over.length
    ? (over as ClientPresence[])
    : [{ client: "finalShell", found: true, hosts: 2 }];

const scan = (over: Partial<ImportScan> = {}): ImportScan => ({
  client: "finalShell",
  source: "C:/x/finalshell/conn",
  found: true,
  hosts: [],
  skipped: [],
  ...over,
});

describe("ClientImport", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useHostsStore.setState({ hosts: [], keychainAvailable: false, loaded: true });
    (saveHost as Mock).mockImplementation(async (args) => ({
      ...saved(), ...args, id: `id-${args.label}`, password_stored: false,
    }));
    (clientImportDetect as Mock).mockResolvedValue(detect());
  });
  afterEach(cleanup);

  it("imports the checked hosts, carrying the folder as a group", async () => {
    const user = userEvent.setup();
    (clientImportScan as Mock).mockResolvedValue(
      scan({ hosts: [host({ label: "web", group: "prod" }), host({ label: "db", host: "10.0.0.2" })] }),
    );
    render(<ClientImport open onClose={() => {}} />);

    await screen.findByText("web");
    const boxes = screen.getAllByRole("checkbox");
    await user.click(boxes[2]); // uncheck "db"
    await user.click(screen.getByRole("button", { name: /^Import/ }));

    await waitFor(() => expect(saveHost).toHaveBeenCalledTimes(1));
    expect((saveHost as Mock).mock.calls[0][0]).toMatchObject({
      label: "web", host: "10.0.0.1", port: 22, username: "root",
      auth_method: "password", group_name: "prod",
    });
    // A locked password is NOT carried — the user sets it on first connect.
    expect((saveHost as Mock).mock.calls[0][0].password).toBeUndefined();
  });

  it("carries a recovered password through to the keychain", async () => {
    const user = userEvent.setup();
    (clientImportScan as Mock).mockResolvedValue(
      scan({ hosts: [host({ passwordState: "recovered", password: "s3cret" })] }),
    );
    render(<ClientImport open onClose={() => {}} />);

    await screen.findByText("web");
    await user.click(screen.getByRole("button", { name: /^Import/ }));

    await waitFor(() => expect(saveHost).toHaveBeenCalled());
    expect((saveHost as Mock).mock.calls[0][0].password).toBe("s3cret");
  });

  it("leaves an already-saved host unchecked", async () => {
    useHostsStore.setState({ hosts: [saved({ host: "10.0.0.1", port: 22, username: "root" })] });
    (clientImportScan as Mock).mockResolvedValue(
      scan({ hosts: [host({ label: "web" }), host({ label: "db", host: "10.0.0.9" })] }),
    );
    render(<ClientImport open onClose={() => {}} />);

    await screen.findByText("Already saved");
    const boxes = screen.getAllByRole("checkbox");
    expect((boxes[1] as HTMLInputElement).checked).toBe(false); // web — dup
    expect((boxes[2] as HTMLInputElement).checked).toBe(true); // db — new
  });

  it("shows the empty state when the client has no sessions", async () => {
    (clientImportDetect as Mock).mockResolvedValue([
      { client: "putty", found: true, hosts: 0 },
    ]);
    (clientImportScan as Mock).mockResolvedValue(scan({ client: "putty", hosts: [] }));
    render(<ClientImport open onClose={() => {}} />);
    await screen.findByText("No sessions found");
  });
});
