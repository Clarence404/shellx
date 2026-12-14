use crate::session::SessionId;
use serde::Serialize;

pub const EV_DATA: &str = "session:data";
pub const EV_CLOSED: &str = "connection:closed";

#[derive(Serialize, Clone)]
pub struct DataEvent {
    pub id: SessionId,
    /// Base64. A JSON array of numbers was three to four times the size
    /// of the bytes and was parsed on the webview's only JS thread.
    pub data: String,
}

#[derive(Serialize, Clone)]
pub struct ClosedEvent {
    pub id: SessionId,
    pub reason: String,
}
