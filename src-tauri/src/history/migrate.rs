//! One-time import. Only the first eight bytes are needed to skip a current file.
use super::*;
use crate::fs::{read_file, replace, staged};
use std::io::Read;

pub(super) fn directory(dir: &Path) -> (HashSet<String>, HashMap<String, Saved>) {
    let mut current = HashSet::new();
    let mut imported = HashMap::new();
    for suffix in [EXT, PART] {
        for path in files_with(dir, &format!(".{suffix}")) {
            let partial = suffix == PART;
            let name = path.file_name().unwrap().to_string_lossy();
            match codec(&path) {
                Ok(CODEC_VERSION) => {
                    if !partial {
                        current.insert(name.into_owned());
                    }
                }
                Ok(2 | 3) => match import(&path, partial) {
                    Ok(row) => {
                        imported.insert(row.file.clone(), row);
                    }
                    Err(e) => crate::log::warn(format_args!("history: kept {name}: {e}")),
                },
                Ok(v) => {
                    crate::log::warn(format_args!("history: kept {name}: unsupported codec {v}"))
                }
                Err(e) => crate::log::warn(format_args!("history: kept {name}: {e}")),
            }
        }
    }
    (current, imported)
}

fn codec(path: &Path) -> Result<u16, Msg> {
    let mut head = [0; 8];
    File::open(path)
        .and_then(|mut f| f.read_exact(&mut head))
        .map_err(Msg::text)?;
    if &head[..4] != MAGIC || head[4..6] != CONTAINER_VERSION.to_le_bytes() {
        return Err(Msg::key("err.replay.invalid"));
    }
    Ok(u16::from_le_bytes([head[6], head[7]]))
}

fn convert(mut p: Parsed, partial: bool) -> Result<Vec<u8>, Msg> {
    if !partial && (p.damaged || p.summary.is_none()) {
        return Err("incomplete recording".into());
    }
    match p.codec {
        2 => {
            p.snapshot = record::import_v2(&p.snapshot)?;
            p.events = record::import_v2(&p.events)?;
        }
        3 => {}
        _ => return Err("unexpected recording codec".into()),
    }
    if record::decode(&p.events)?.len() != p.count as usize {
        return Err("wrong event count".into());
    }
    p.meta
        .source
        .protocol_version
        .get_or_insert_with(|| "pre-2026-12-16".into());
    let f = record::replay(&p.snapshot, &p.events, p.meta.id, p.meta.idle)?;
    if f.current.is_empty() || f.current.id != p.meta.id {
        return Err("recording did not replay as one fight".into());
    }
    let summary = summary_of(&f, &f.current);
    Ok(encode(&p.meta, &p.snapshot, &p.events, p.count, &summary))
}

fn import(path: &Path, partial: bool) -> Result<Saved, Msg> {
    let original = read_file(path).map_err(Msg::text)?;
    let p = parse(&original)?;
    let dest = if partial {
        path.with_file_name(file_name(p.meta.start, p.meta.id))
    } else {
        path.to_owned()
    };
    let data = convert(p, partial)?;
    let backup = path
        .with_file_name("migration-backup")
        .join(path.file_name().unwrap());
    if !backup.try_exists().map_err(Msg::text)? {
        staged(&backup, &original)
            .map_err(Msg::text)?
            .persist_noclobber(&backup)
            .map_err(Msg::text)?;
    }
    if read_file(&backup).map_err(Msg::text)? != original {
        return Err("different backup already exists".into());
    }

    let tmp = staged(&dest, &data).map_err(Msg::text)?;
    // Byte equality covers the header, snapshot and all events. Check the CRCs and replay the actual file too.
    let bytes = read_file(tmp.path()).map_err(Msg::text)?;
    if bytes != data {
        return Err("record verification failed".into());
    }
    let verified = parse(&bytes)?;
    let f = replay(&verified)?;
    let summary = verified.summary.ok_or("missing summary")?;
    let actual = summary_of(&f, &f.current);
    if verified.damaged
        || (actual.id, actual.hits, actual.total) != (summary.id, summary.hits, summary.total)
    {
        return Err("replay verification failed".into());
    }
    if partial {
        if dest.try_exists().map_err(Msg::text)? {
            if read_file(&dest).map_err(Msg::text)? != data {
                return Err("different recording already exists".into());
            }
        } else {
            tmp.persist_noclobber(&dest).map_err(Msg::text)?;
        }
        crate::fs::remove("history", path, false);
    } else {
        replace(tmp, &dest).map_err(Msg::text)?;
    }
    Ok(Saved {
        file: dest.file_name().unwrap().to_string_lossy().into_owned(),
        summary,
        codec: CODEC_VERSION,
        rules: RULES_VERSION,
        events: verified.count,
        bytes: data.len() as u64,
    })
}
