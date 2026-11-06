import { create } from "zustand";

/**
 * Whether a session's file browser follows its terminal.
 *
 * On, the listing jumps to the shell's working directory each time the
 * pane switches from the terminal to Files — the common case, since you
 * usually want the files of whatever you were just looking at.
 *
 * Per session rather than one global switch: pinning a folder is "I am
 * working in here, on this host", and a global flag would unpin every
 * other session along with it. New sessions start following.
 *
 * Deliberately not persisted. It tracks what you are doing this
 * afternoon, not how you like the app set up, and a pin silently
 * restored weeks later would be a surprise rather than a convenience.
 */

interface FollowTerminalState {
  /** Only sessions that have been turned off appear here. */
  off: Record<string, true>;
  following: (connId: string) => boolean;
  toggle: (connId: string) => void;
  forget: (connId: string) => void;
}

export const useFollowTerminal = create<FollowTerminalState>((set, get) => ({
  off: {},
  following: (connId) => !get().off[connId],
  toggle: (connId) => set((s) => {
    if (s.off[connId]) {
      const { [connId]: _on, ...rest } = s.off;
      return { off: rest };
    }
    return { off: { ...s.off, [connId]: true } };
  }),
  forget: (connId) => set((s) => {
    if (!s.off[connId]) return s;
    const { [connId]: _gone, ...rest } = s.off;
    return { off: rest };
  }),
}));
