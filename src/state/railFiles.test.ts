import { describe, it, expect, beforeEach, vi } from "vitest";
import { useRailFiles } from "./railFiles";
import { useSessions } from "./sessions";
import { useFollowTerminal } from "./followTerminal";
import * as sftp from "../ipc/sftp";

vi.mock("../ipc/sftp", () => ({
  shellCwd: vi.fn(),
  sftpRealpath: vi.fn(),
  sftpListDir: vi.fn(async () => []),
  sftpMkdir: vi.fn(),
  sftpRename: vi.fn(),
  sftpRemoveFile: vi.fn(),
  sftpRemoveDirRecursive: vi.fn(),
}));

describe("useRailFiles", () => {
  beforeEach(() => {
    localStorage.clear();
    useRailFiles.setState({
      leftPath: "",
      leftEntries: [], leftLoading: false, leftError: null, leftSelected: [],
      rightHost: null, rightPath: "",
      rightEntries: [], rightLoading: false, rightError: null, rightSelected: [],
      splitterPercent: 50,
    });
  });

  it("splitter defaults to 50", () => {
    expect(useRailFiles.getState().splitterPercent).toBe(50);
  });

  it("setSplitter clamps to [20, 80]", () => {
    useRailFiles.getState().setSplitter(10);
    expect(useRailFiles.getState().splitterPercent).toBe(20);
    useRailFiles.getState().setSplitter(90);
    expect(useRailFiles.getState().splitterPercent).toBe(80);
    useRailFiles.getState().setSplitter(65);
    expect(useRailFiles.getState().splitterPercent).toBe(65);
  });

  it("setSplitterDraft updates state but does not persist; setSplitter does", () => {
    useRailFiles.getState().setSplitterDraft(65);
    expect(useRailFiles.getState().splitterPercent).toBe(65);
    expect(localStorage.getItem("railFiles")).toBeNull();

    useRailFiles.getState().setSplitter(65);
    expect(useRailFiles.getState().splitterPercent).toBe(65);
    const raw = localStorage.getItem("railFiles");
    expect(raw).not.toBeNull();
    expect(JSON.parse(raw!).splitterPercent).toBe(65);
  });

  it("toggleSelectLeft multi vs single adds and replaces", () => {
    useRailFiles.getState().toggleSelectLeft("a", false);
    expect(useRailFiles.getState().leftSelected).toEqual(["a"]);
    useRailFiles.getState().toggleSelectLeft("b", false);
    expect(useRailFiles.getState().leftSelected).toEqual(["b"]);
    useRailFiles.getState().toggleSelectLeft("c", true);
    expect(useRailFiles.getState().leftSelected).toEqual(["b", "c"]);
    useRailFiles.getState().toggleSelectLeft("b", true);
    expect(useRailFiles.getState().leftSelected).toEqual(["c"]);
  });
});

describe("useRailFiles.setRightHost follows the terminal", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    useRailFiles.setState({
      rightHost: null, rightPath: "",
      rightEntries: [], rightLoading: false, rightError: null, rightSelected: [],
    });
    useFollowTerminal.setState({ off: {} });
    useSessions.setState({
      sessions: [{ id: "c1", host_id: "h1", state: "active" }],
    } as any);
  });

  it("opens the remote pane at the shell cwd when following", async () => {
    (sftp.shellCwd as any).mockResolvedValue("/var/log");
    (sftp.sftpRealpath as any).mockResolvedValue("/root");
    await useRailFiles.getState().setRightHost("c1");
    expect(sftp.shellCwd).toHaveBeenCalledWith("c1");
    expect(useRailFiles.getState().rightPath).toBe("/var/log");
  });

  it("falls back to $HOME when the probe finds nothing", async () => {
    (sftp.shellCwd as any).mockResolvedValue(null);
    (sftp.sftpRealpath as any).mockResolvedValue("/home/me");
    await useRailFiles.getState().setRightHost("c1");
    expect(useRailFiles.getState().rightPath).toBe("/home/me");
  });

  it("falls back to $HOME when the probe throws", async () => {
    (sftp.shellCwd as any).mockRejectedValue(new Error("no /proc"));
    (sftp.sftpRealpath as any).mockResolvedValue("/home/me");
    await useRailFiles.getState().setRightHost("c1");
    expect(useRailFiles.getState().rightPath).toBe("/home/me");
  });

  it("a pinned host skips the probe and resolves $HOME", async () => {
    useFollowTerminal.setState({ off: { c1: true } });
    (sftp.sftpRealpath as any).mockResolvedValue("/root");
    await useRailFiles.getState().setRightHost("c1");
    expect(sftp.shellCwd).not.toHaveBeenCalled();
    expect(useRailFiles.getState().rightPath).toBe("/root");
  });
});
