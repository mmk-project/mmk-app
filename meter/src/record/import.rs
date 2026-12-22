//! The only fields a codec 2 event cannot carry over directly.
use crate::source_of;
use mmk_proto::wire::{Event, event::Kind};
use prost::Message;

#[derive(Message)]
struct Sources {
    #[prost(message, optional, tag = "5")]
    hit: Option<Hit>,
    #[prost(message, optional, tag = "6")]
    correction: Option<Correction>,
}

#[derive(Message)]
struct Hit {
    #[prost(uint32, tag = "5")]
    skill: u32,
}

#[derive(Message)]
struct Correction {
    #[prost(uint32, tag = "2")]
    skill: u32,
}

/// Convert a length-delimited snapshot or event stream once, before recording it with the current codec.
pub fn import_v2(mut bytes: &[u8]) -> Result<Vec<u8>, String> {
    let mut out = Vec::with_capacity(bytes.len());
    while !bytes.is_empty() {
        let before = bytes;
        let old = Sources::decode_length_delimited(&mut bytes).map_err(|e| e.to_string())?;
        if old.hit.is_none() && old.correction.is_none() {
            out.extend_from_slice(&before[..before.len() - bytes.len()]);
            continue;
        }
        let mut event = Event::decode_length_delimited(before).map_err(|e| e.to_string())?;
        match (&mut event.kind, old.hit, old.correction) {
            (Some(Kind::Hit(h)), Some(s), None) => h.source = source_of(s.skill),
            (Some(Kind::HitCorrected(c)), None, Some(s)) => c.source = source_of(s.skill),
            _ => return Err("inconsistent recorded hit".into()),
        }
        event
            .encode_length_delimited(&mut out)
            .expect("a Vec grows");
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::import_v2;
    use crate::{record::decode, skill_of};
    use mmk_proto::wire::event::Kind;

    #[test]
    fn skill_and_correction_survive() {
        let v2 = [6, 42, 4, 8, 7, 40, 9, 6, 50, 4, 8, 7, 16, 1];
        let events = decode(&import_v2(&v2).unwrap()).unwrap();
        let Some(Kind::Hit(h)) = &events[0].kind else {
            panic!()
        };
        let Some(Kind::HitCorrected(c)) = &events[1].kind else {
            panic!()
        };
        assert_eq!((h.seq, skill_of(h.source.as_ref())), (7, 9));
        assert_eq!((c.seq, skill_of(c.source.as_ref())), (7, 1));
    }

    #[test]
    fn preserves_sources_and_hit_fields_in_order() {
        let cast = [6, 58, 4, 16, 5, 24, 9];
        let mut v2 = cast.to_vec();
        for skill in [&[0u8][..], &[1], &[0x87, 0x80, 0x80, 0x80, 8], &[42]] {
            let mut hit = vec![8, 7, 17];
            hit.extend(1.25f64.to_le_bytes());
            hit.extend([24, 5, 32, 9, 40]);
            hit.extend(skill);
            hit.extend([48, 100, 56, 8, 64, 3, 72, 1]);
            v2.extend([hit.len() as u8 + 2, 42, hit.len() as u8]);
            v2.extend(hit);
        }
        let converted = import_v2(&v2).unwrap();
        assert!(converted.starts_with(&cast));
        let events = decode(&converted).unwrap();
        assert_eq!(events.len(), 5);
        for (e, skill) in events[1..].iter().zip([0, 1, 0x80000007, 42]) {
            let Some(Kind::Hit(h)) = &e.kind else {
                panic!()
            };
            assert_eq!((h.seq, h.t, h.src, h.dst), (7, 1.25, 5, 9));
            assert_eq!(
                (h.amount, h.absorbed, h.flags, h.estimated),
                (100, 8, 3, true)
            );
            assert_eq!(skill_of(h.source.as_ref()), skill);
        }
        v2.pop();
        assert!(import_v2(&v2).is_err());
    }
}
