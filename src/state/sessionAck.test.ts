import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const sessionAck = vi.fn(() => Promise.resolve());
vi.mock("../ipc/commands", () => ({ sessionAck: (...a: unknown[]) => sessionAck(...(a as [])) }));

import { ackSessionBytes, _resetSessionAckForTests } from "./sessionAck";

beforeEach(() => {
  vi.useFakeTimers();
  sessionAck.mockClear();
  _resetSessionAckForTests();
});
afterEach(() => vi.useRealTimers());

describe("acknowledging terminal output", () => {
  it("gathers a frame's worth of writes into one call", () => {
    // A flood is many small xterm writes; one IPC call each would put a
    // little of the flood straight back.
    for (let i = 0; i < 500; i++) ackSessionBytes("s1", 100);
    expect(sessionAck).not.toHaveBeenCalled();
    vi.advanceTimersByTime(16);
    expect(sessionAck).toHaveBeenCalledTimes(1);
    expect(sessionAck).toHaveBeenCalledWith("s1", 50_000);
  });

  it("keeps each session's count to itself", () => {
    ackSessionBytes("s1", 10);
    ackSessionBytes("s2", 20);
    ackSessionBytes("s1", 5);
    vi.advanceTimersByTime(16);
    expect(sessionAck).toHaveBeenCalledWith("s1", 15);
    expect(sessionAck).toHaveBeenCalledWith("s2", 20);
  });

  it("starts a fresh count after each flush", () => {
    ackSessionBytes("s1", 10);
    vi.advanceTimersByTime(16);
    ackSessionBytes("s1", 7);
    vi.advanceTimersByTime(16);
    expect(sessionAck).toHaveBeenNthCalledWith(2, "s1", 7);
  });

  it("does not call for nothing", () => {
    ackSessionBytes("s1", 0);
    vi.advanceTimersByTime(100);
    expect(sessionAck).not.toHaveBeenCalled();
  });

  it("a failed ack is not an error anyone sees", async () => {
    sessionAck.mockImplementationOnce(() => Promise.reject(new Error("session gone")));
    ackSessionBytes("s1", 10);
    vi.advanceTimersByTime(16);
    // The backend carries on after its stall timeout regardless; an
    // unhandled rejection here would only be noise.
    await vi.runAllTimersAsync();
  });
});
