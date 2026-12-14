//! Terminal output, from a session's reader to the webview, without
//! drowning it.
//!
//! Every byte a session prints used to cross as its own `session:data`
//! event, one per SSH packet, with the bytes as a JSON array of numbers.
//! A log tailing fast enough produced thousands of those a second, each
//! parsed on the webview's one JS thread, and that thread then had no time
//! left for anything else: the titlebar buttons, the tabs, the menus all
//! stopped answering. Ctrl+C reached the server and stopped the output
//! there, but megabytes already queued in the webview went on rendering,
//! so it looked as if it had not.
//!
//! Three changes, all here:
//!
//! - **Coalesced.** At most one event per frame (`MIN_INTERVAL`). The
//!   first chunk after a quiet spell goes out at once — a keystroke's echo
//!   is never held back — and anything arriving within the frame rides
//!   along with the next one.
//! - **Base64.** A string the webview decodes in one pass, instead of a
//!   JSON array three to four times the size of the bytes.
//! - **Flow-controlled.** The frontend acknowledges bytes once xterm has
//!   actually processed them (`session_ack`). Past `HIGH_WATER` unacked
//!   bytes the pump stops reading; the reader's bounded channel then
//!   fills, the reader stops pulling from the SSH channel, and SSH's own
//!   window brings the server to a halt. The backlog behind a Ctrl+C is
//!   therefore a few hundred KB at most, gone in a frame or two.

use super::events::{DataEvent, EV_DATA};
use crate::session::SessionId;
use base64::Engine as _;
use std::collections::HashMap;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;
use tauri::{AppHandle, Emitter};
use tokio::sync::{mpsc, Notify};
use tokio::time::Instant;

/// One frame at 60 Hz. xterm repaints once per animation frame anyway, so
/// delivering more often than this buys nothing but work.
const MIN_INTERVAL: Duration = Duration::from_millis(16);
/// Largest single event. Keeps one decode on the JS side short.
const MAX_BATCH: usize = 256 * 1024;
/// Unacknowledged bytes allowed in flight before the pump stops reading.
/// The worst case for what still renders after a Ctrl+C.
const HIGH_WATER: usize = 256 * 1024;
/// How long to wait for an acknowledgement before deciding nobody is
/// listening. A webview that reloaded, or a session whose view went away,
/// will never acknowledge what it was sent; without this the session
/// would freeze for good.
const STALL: Duration = Duration::from_secs(3);

#[derive(Default)]
struct Flow {
    unacked: AtomicUsize,
    acked: Notify,
}

fn flows() -> &'static Mutex<HashMap<SessionId, Arc<Flow>>> {
    static FLOWS: OnceLock<Mutex<HashMap<SessionId, Arc<Flow>>>> = OnceLock::new();
    FLOWS.get_or_init(Default::default)
}

fn flow_for(id: SessionId) -> Arc<Flow> {
    flows().lock().unwrap().entry(id).or_default().clone()
}

/// Bytes the frontend has finished with. Unknown ids are ignored: an ack
/// can arrive after its session has closed.
pub fn ack(id: SessionId, bytes: usize) {
    let flow = flows().lock().unwrap().get(&id).cloned();
    if let Some(flow) = flow {
        // Saturating: a stale ack from before a reconnect must not wrap.
        let _ = flow.unacked.fetch_update(Ordering::AcqRel, Ordering::Acquire, |n| {
            Some(n.saturating_sub(bytes))
        });
        flow.acked.notify_waiters();
    }
}

/// Where the bytes go. A seam so the batching and flow control can be
/// tested without a webview.
pub trait Sink {
    fn send(&self, id: SessionId, bytes: &[u8]);
}

impl Sink for AppHandle {
    fn send(&self, id: SessionId, bytes: &[u8]) {
        let data = base64::engine::general_purpose::STANDARD.encode(bytes);
        let _ = self.emit(EV_DATA, DataEvent { id, data });
    }
}

/// Drive one session's output to the frontend until its reader ends.
pub async fn pump(sink: &impl Sink, id: SessionId, rx: &mut mpsc::Receiver<Vec<u8>>) {
    let flow = flow_for(id);
    // A reconnect reuses the id: whatever was owed by the last stream is
    // not owed by this one.
    flow.unacked.store(0, Ordering::Release);
    // Long enough ago that the first chunk is never held back.
    let mut last_sent = Instant::now() - MIN_INTERVAL;

    'stream: loop {
        while flow.unacked.load(Ordering::Acquire) >= HIGH_WATER {
            let waited = tokio::time::timeout(STALL, flow.acked.notified()).await;
            if waited.is_err() {
                flow.unacked.store(0, Ordering::Release);
            }
        }

        let Some(mut batch) = rx.recv().await else { break };
        let due = last_sent + MIN_INTERVAL;
        let mut closed = false;
        while batch.len() < MAX_BATCH {
            match tokio::time::timeout_at(due, rx.recv()).await {
                Ok(Some(more)) => batch.extend_from_slice(&more),
                Ok(None) => { closed = true; break; }
                // The frame is up. Before it is, anything waiting rides
                // along; after it, the first chunk goes alone.
                Err(_) => break,
            }
        }

        flow.unacked.fetch_add(batch.len(), Ordering::AcqRel);
        sink.send(id, &batch);
        last_sent = Instant::now();
        if closed {
            break 'stream;
        }
    }

    flows().lock().unwrap().remove(&id);
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Mutex as StdMutex;

    #[derive(Default, Clone)]
    struct Recorder(Arc<StdMutex<Vec<Vec<u8>>>>);
    impl Sink for Recorder {
        fn send(&self, _: SessionId, bytes: &[u8]) {
            self.0.lock().unwrap().push(bytes.to_vec());
        }
    }
    impl Recorder {
        fn events(&self) -> Vec<Vec<u8>> { self.0.lock().unwrap().clone() }
    }

    fn id() -> SessionId { uuid::Uuid::new_v4() }

    #[tokio::test(start_paused = true)]
    async fn a_keystroke_echo_is_never_held_back() {
        let (tx, mut rx) = mpsc::channel(64);
        let sink = Recorder::default();
        let s = sink.clone();
        let sid = id();
        let task = tokio::spawn(async move { pump(&s, sid, &mut rx).await });

        tx.send(b"a".to_vec()).await.unwrap();
        // Well inside one frame: an idle session's first byte goes out at once.
        tokio::time::sleep(Duration::from_millis(1)).await;
        tokio::task::yield_now().await;
        assert_eq!(sink.events(), vec![b"a".to_vec()]);
        drop(tx);
        task.await.unwrap();
    }

    #[tokio::test(start_paused = true)]
    async fn a_flood_arrives_as_one_event_per_frame() {
        let (tx, mut rx) = mpsc::channel(4096);
        let sink = Recorder::default();
        let s = sink.clone();
        let sid = id();
        let task = tokio::spawn(async move { pump(&s, sid, &mut rx).await });

        // A thousand packets inside a few milliseconds — a log in full flow.
        for _ in 0..1000 {
            tx.send(b"line\n".to_vec()).await.unwrap();
        }
        drop(tx);
        task.await.unwrap();

        let events = sink.events();
        let total: usize = events.iter().map(Vec::len).sum();
        assert_eq!(total, 5000, "every byte arrives");
        assert!(events.len() <= 3, "a thousand packets, {} events", events.len());
    }

    #[tokio::test(start_paused = true)]
    async fn order_is_kept_across_batches() {
        let (tx, mut rx) = mpsc::channel(4096);
        let sink = Recorder::default();
        let s = sink.clone();
        let sid = id();
        let task = tokio::spawn(async move { pump(&s, sid, &mut rx).await });
        for i in 0..2000u32 {
            tx.send(i.to_be_bytes().to_vec()).await.unwrap();
        }
        drop(tx);
        task.await.unwrap();
        let all: Vec<u8> = sink.events().concat();
        let want: Vec<u8> = (0..2000u32).flat_map(|i| i.to_be_bytes()).collect();
        assert_eq!(all, want);
    }

    #[tokio::test(start_paused = true)]
    async fn reading_stops_when_the_frontend_falls_behind() {
        let (tx, mut rx) = mpsc::channel(4096);
        let sink = Recorder::default();
        let s = sink.clone();
        let sid = id();
        let task = tokio::spawn(async move { pump(&s, sid, &mut rx).await });

        // Far more than the high-water mark, and no acknowledgement.
        let chunk = vec![b'x'; 64 * 1024];
        for _ in 0..32 {
            let _ = tx.try_send(chunk.clone());
        }
        tokio::time::sleep(Duration::from_millis(200)).await;
        let sent: usize = sink.events().iter().map(Vec::len).sum();
        assert!(
            sent <= HIGH_WATER + MAX_BATCH,
            "{sent} bytes sent with nothing acknowledged"
        );

        // The frontend catches up; the stream resumes.
        ack(sid, sent);
        tokio::time::sleep(Duration::from_millis(200)).await;
        let after: usize = sink.events().iter().map(Vec::len).sum();
        assert!(after > sent, "acknowledging should let more through");

        drop(tx);
        ack(sid, usize::MAX);
        let _ = tokio::time::timeout(Duration::from_secs(10), task).await;
    }

    #[tokio::test(start_paused = true)]
    async fn a_frontend_that_never_acknowledges_does_not_freeze_the_session() {
        let (tx, mut rx) = mpsc::channel(4096);
        let sink = Recorder::default();
        let s = sink.clone();
        let sid = id();
        let task = tokio::spawn(async move { pump(&s, sid, &mut rx).await });

        let chunk = vec![b'x'; 64 * 1024];
        for _ in 0..16 {
            let _ = tx.try_send(chunk.clone());
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
        let stalled: usize = sink.events().iter().map(Vec::len).sum();
        // A reloaded webview will never acknowledge; after the stall
        // timeout the pump assumes as much and carries on.
        tokio::time::sleep(STALL + Duration::from_secs(1)).await;
        let later: usize = sink.events().iter().map(Vec::len).sum();
        assert!(later > stalled, "stuck at {stalled} bytes");

        drop(tx);
        let _ = tokio::time::timeout(Duration::from_secs(30), task).await;
    }

    #[test]
    fn an_ack_for_a_closed_session_is_ignored() {
        ack(id(), 1024);
    }
}
