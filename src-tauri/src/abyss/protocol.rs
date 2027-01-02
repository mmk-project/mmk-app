//! Only a complete v1 snapshot can replace an earlier schedule.
use super::{INTERVAL, Mode, Region, Snapshot, Source, UNCERTAINTY};

pub(super) const MAX_BYTES: usize = 4096;

pub(super) fn decode(region: Region, text: &str, now: i64) -> Option<Snapshot> {
    if text.len() > MAX_BYTES {
        return None;
    }
    let s: Snapshot = serde_json::from_str(text).ok()?;
    let utc = s.server_now_ms;
    if s.schema_version != 1
        || !region.accepts(&s)
        || s.revision > (1 << 53) - 1
        || utc <= 0
        || utc.abs_diff(now) > UNCERTAINTY as u64
        || s.source_updated_at
            .is_some_and(|t| t <= 0 || t > utc.saturating_add(UNCERTAINTY))
        || (s.source == Source::None) != s.source_updated_at.is_none()
    {
        return None;
    }
    if s.mode != Mode::Ready {
        return (s.confirmed.is_none() && s.next.is_none()).then_some(s);
    }
    // A past measurement can still anchor the very next prediction.
    if s.source == Source::None || (s.confirmed.is_none() && s.next.is_none()) {
        return None;
    }
    if let Some(w) = s.confirmed
        && (s.source != Source::Mmk
            || !w.valid()
            || w.starts_at > utc
            || w.next().expires_at <= utc
            || s.next.is_some_and(|next| next != w.next()))
    {
        return None;
    }
    if let Some(w) = s.next
        && (!w.valid()
            || w.expires_at <= utc
            || w.starts_at > utc.saturating_add(INTERVAL)
            || (s.source == Source::Mmd
                && w.starts_at > s.source_updated_at?.saturating_add(INTERVAL)))
    {
        return None;
    }
    Some(s)
}
