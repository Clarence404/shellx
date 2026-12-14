import { sessionAck } from "../ipc/commands";
import type { ConnectionId } from "../types/connection";

/**
 * Acknowledgements of processed terminal output, gathered per frame.
 *
 * The backend stops reading a session once too many bytes are in flight
 * unacknowledged (src-tauri/src/ipc/stream.rs), which is what keeps a
 * flood of output from queueing megabytes in the webview. An IPC call per
 * xterm write would put a little of that flood back, so writes add to a
 * running total and one call per session goes out per frame.
 */

/** One frame. Short enough that the backend never waits on us noticeably. */
const FLUSH_MS = 16;

const owed = new Map<ConnectionId, number>();
let timer: ReturnType<typeof setTimeout> | null = null;

function flush(): void {
  timer = null;
  for (const [id, bytes] of owed) {
    // Fire-and-forget. A lost ack costs at most the backend's stall
    // timeout, after which it carries on regardless.
    void sessionAck(id, bytes).catch(() => {});
  }
  owed.clear();
}

export function ackSessionBytes(id: ConnectionId, bytes: number): void {
  if (bytes <= 0) return;
  owed.set(id, (owed.get(id) ?? 0) + bytes);
  if (timer === null) timer = setTimeout(flush, FLUSH_MS);
}

/** Test-only: forget anything pending. */
export function _resetSessionAckForTests(): void {
  if (timer !== null) clearTimeout(timer);
  timer = null;
  owed.clear();
}
