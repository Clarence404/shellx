import { render, screen, cleanup, fireEvent, waitFor } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { FileBrowserView } from "./FileBrowserView";
import { useFilesStore } from "../state/files";
import { useFollowTerminal } from "../state/followTerminal";
import { useSessions } from "../state/sessions";
import { sftpRealpath, sftpListDir, shellCwd } from "../ipc/sftp";

// Real stores, mocked IPC: what is under test is the decision about
// where the listing opens, which lives in the component.
vi.mock("../ipc/sftp", () => ({
  sftpRealpath: vi.fn(),
  sftpListDir: vi.fn(),
  shellCwd: vi.fn(),
  sftpMkdir: vi.fn(),
  sftpRename: vi.fn(),
  sftpRemoveFile: vi.fn(),
  sftpRemoveDir: vi.fn(),
}));
vi.mock("../ipc/transfers", () => ({
  sftpUpload: vi.fn(),
  sftpDownload: vi.fn(),
  sftpUploadDir: vi.fn(),
  sftpDownloadDir: vi.fn(),
}));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn(), save: vi.fn() }));
vi.mock("@tauri-apps/api/webviewWindow", () => ({
  getCurrentWebviewWindow: () => ({
    onDragDropEvent: vi.fn().mockResolvedValue(() => {}),
  }),
}));

const mocked = (fn: unknown) => fn as ReturnType<typeof vi.fn>;
const cwdOf = (id = "c1") => useFilesStore.getState().perConnection[id]?.cwd;

/** The pane keeps the view mounted and hides it, so showing Files is a
 *  change of activity rather than a mount. */
function showFiles(id = "c1") {
  useSessions.setState({ activeActivity: { [id]: "files" } });
}

beforeEach(() => {
  vi.clearAllMocks();
  useFilesStore.setState({ perConnection: {} });
  useFollowTerminal.setState({ off: {} });
  useSessions.setState({ activeActivity: {} });
  mocked(sftpListDir).mockResolvedValue([]);
  mocked(sftpRealpath).mockResolvedValue("/home/chen");
});
afterEach(cleanup);

describe("the file browser following the terminal", () => {
  it("opens at the shell's directory when the pane is shown", async () => {
    mocked(shellCwd).mockResolvedValue("/root/obe");
    showFiles();
    render(<FileBrowserView connectionId="c1" />);
    await waitFor(() => expect(cwdOf()).toBe("/root/obe"));
  });

  it("falls back to home when the shell's directory cannot be known", async () => {
    // A BSD host, or any probe that found nothing: not an error, just
    // nothing to follow.
    mocked(shellCwd).mockResolvedValue(null);
    showFiles();
    render(<FileBrowserView connectionId="c1" />);
    await waitFor(() => expect(cwdOf()).toBe("/home/chen"));
  });

  it("does not probe for a pane nobody is looking at", async () => {
    render(<FileBrowserView connectionId="c1" />);
    // Still resolves home, as it always did — the first listing is
    // prepared eagerly so the first switch has something to show.
    await waitFor(() => expect(cwdOf()).toBe("/home/chen"));
    expect(shellCwd).not.toHaveBeenCalled();
  });

  it("catches up with the shell on a later switch, not only the first", async () => {
    mocked(shellCwd).mockResolvedValue("/etc");
    showFiles();
    const { rerender } = render(<FileBrowserView connectionId="c1" />);
    await waitFor(() => expect(cwdOf()).toBe("/etc"));

    // Away to the terminal, the shell walks somewhere else, back again.
    useSessions.setState({ activeActivity: { c1: "terminal" } });
    rerender(<FileBrowserView connectionId="c1" />);
    mocked(shellCwd).mockResolvedValue("/var/log");
    showFiles();
    rerender(<FileBrowserView connectionId="c1" />);
    await waitFor(() => expect(cwdOf()).toBe("/var/log"));
  });

  it("leaves a pinned pane where it is", async () => {
    mocked(shellCwd).mockResolvedValue("/root/obe");
    useFollowTerminal.setState({ off: { c1: true } });
    useFilesStore.setState({
      perConnection: { c1: { cwd: "/etc/nginx", entries: [], loading: false, error: null, selectedNames: [] } },
    });
    showFiles();
    render(<FileBrowserView connectionId="c1" />);
    await waitFor(() => expect(shellCwd).not.toHaveBeenCalled());
    expect(cwdOf()).toBe("/etc/nginx");
  });

  it("the toggle pins and releases, and releasing catches up at once", async () => {
    mocked(shellCwd).mockResolvedValue("/root/obe");
    showFiles();
    render(<FileBrowserView connectionId="c1" />);
    await waitFor(() => expect(cwdOf()).toBe("/root/obe"));

    const toggle = screen.getByLabelText("Follow the terminal's directory");
    expect(toggle).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(toggle);
    expect(useFollowTerminal.getState().following("c1")).toBe(false);

    // Pinned: the shell moves and the listing does not.
    mocked(shellCwd).mockResolvedValue("/tmp");
    useFilesStore.setState({
      perConnection: { c1: { cwd: "/root/obe", entries: [], loading: false, error: null, selectedNames: [] } },
    });
    fireEvent.click(toggle);
    await waitFor(() => expect(cwdOf()).toBe("/tmp"));
  });

  it("does not reload when the shell is already where the listing is", async () => {
    useFilesStore.setState({
      perConnection: { c1: { cwd: "/srv", entries: [], loading: false, error: null, selectedNames: [] } },
    });
    mocked(shellCwd).mockResolvedValue("/srv");
    showFiles();
    render(<FileBrowserView connectionId="c1" />);
    await waitFor(() => expect(shellCwd).toHaveBeenCalled());
    expect(sftpListDir).not.toHaveBeenCalled();
  });

  it("a probe that fails is not an error anyone has to see", async () => {
    mocked(shellCwd).mockRejectedValue(new Error("channel closed"));
    useFilesStore.setState({
      perConnection: { c1: { cwd: "/srv", entries: [], loading: false, error: null, selectedNames: [] } },
    });
    showFiles();
    render(<FileBrowserView connectionId="c1" />);
    await waitFor(() => expect(shellCwd).toHaveBeenCalled());
    expect(cwdOf()).toBe("/srv");
    expect(useFilesStore.getState().perConnection.c1.error).toBeNull();
  });
});

describe("the follow flag", () => {
  it("every session starts following", () => {
    expect(useFollowTerminal.getState().following("anything")).toBe(true);
  });

  it("pinning one session leaves its neighbour following", () => {
    useFollowTerminal.getState().toggle("c1");
    expect(useFollowTerminal.getState().following("c1")).toBe(false);
    expect(useFollowTerminal.getState().following("c2")).toBe(true);
  });

  it("closing a session drops its pin rather than leaking it", () => {
    useSessions.setState({
      sessions: [{ id: "c1", label: "h", kind: "ssh", host_id: null, state: "active" } as never],
      activeId: "c1",
      layout: null,
    });
    useFollowTerminal.getState().toggle("c1");
    useSessions.getState().removeSession("c1");
    expect(useFollowTerminal.getState().off).toEqual({});
  });
});
