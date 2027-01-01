use mmk_proto::{
    CONTRACT_MAJOR, CONTRACT_MINOR, Message, abi,
    wire::{decoded_field::Value, *},
};

#[test]
fn batch_roundtrip() {
    assert_eq!((abi::VERSION, CONTRACT_MAJOR, CONTRACT_MINOR), (3, 3, 6));
    let field = |value| DecodedField {
        value,
        ..Default::default()
    };
    let row = field(Some(Value::Children(DecodedFields {
        items: vec![
            field(Some(Value::Unsigned(7))),
            field(Some(Value::Text("key".into()))),
        ],
    })));
    let mut fields: Vec<_> = [
        Value::Signed(i64::MIN),
        Value::Unsigned(u64::MAX),
        Value::Unsigned(0),
        Value::F64(1.01),
        Value::F32(-0.5),
        Value::Boolean(false),
        Value::Text(String::new()),
        Value::Binary(vec![0, 255]),
        Value::Binary(vec![]),
        Value::Children(DecodedFields::default()),
        Value::Unreadable(UnreadableValue {}),
        Value::Children(DecodedFields {
            items: vec![row.clone(), row],
        }),
    ]
    .into_iter()
    .map(|v| field(Some(v)))
    .collect();
    fields[0].name = Some("number".into());
    fields[0].name_inferred = true;
    fields[0].type_name = "i64".into();
    fields.push(field(None));
    for status in [
        DecodeStatus::Complete,
        DecodeStatus::Unknown,
        DecodeStatus::Protected,
        DecodeStatus::LayoutMismatch,
        DecodeStatus::Unreadable,
    ] {
        let batch = Events {
            t: 1.5,
            events: if status == DecodeStatus::Complete {
                vec![Event {
                    kind: Some(event::Kind::Zone(Zone::default())),
                }]
            } else {
                vec![]
            },
            decoded: Some(DecodedFrame {
                flow: Some(Flow::default()),
                opcode: 42,
                name: Some("sample".into()),
                status: status as i32,
                fields: fields.clone(),
                content: (status == DecodeStatus::LayoutMismatch).then(|| vec![0, 255]),
            }),
        };
        let bytes = batch.encode_to_vec();
        assert!(bytes.contains(&0x22));
        assert_eq!(Events::decode(bytes.as_slice()).unwrap(), batch);
    }
}

#[test]
fn abyss_round_trip() {
    use abyss_signal::Kind;
    let now = 1_799_999_999_987;
    let window = AbyssSignal {
        kind: Kind::Window as i32,
        starts_at_ms: Some(now - 100),
        expires_at_ms: Some(now + 900_000),
        observed_at_ms: now,
        server_sample_ms: Some(now + 10),
        area: Some("forest".into()),
    };
    let shortcut = AbyssSignal {
        kind: Kind::Shortcut as i32,
        observed_at_ms: now,
        ..Default::default()
    };
    assert_eq!(shortcut.starts_at_ms, None);
    assert_eq!(shortcut.expires_at_ms, None);
    assert_eq!(shortcut.server_sample_ms, None);
    assert_eq!(shortcut.area, None);
    let batch = Events {
        events: [window, shortcut]
            .into_iter()
            .map(|s| Event {
                kind: Some(event::Kind::Abyss(s)),
            })
            .collect(),
        ..Default::default()
    };
    assert_eq!(&batch.events[0].encode_to_vec()[..2], &[0x92, 2]);
    assert_eq!(
        Events::decode(batch.encode_to_vec().as_slice()).unwrap(),
        batch
    );
}

#[test]
fn abyss_unknown_kind() {
    use abyss_signal::Kind;
    assert_eq!(AbyssSignal::default().kind(), Kind::Unspecified);
    let signal = AbyssSignal::decode(&[8, 99][..]).unwrap();
    assert!(Kind::try_from(signal.kind).is_err());
    assert_eq!(signal.kind(), Kind::Unspecified);
}

#[test]
fn abyss_old_batch() {
    // A pre-existing zone event and an unknown future event.
    let batch = Events::decode(&[0x12, 2, 0x12, 0, 0x12, 3, 0xfa, 7, 0][..]).unwrap();
    assert_eq!(batch.events.len(), 2);
    assert_eq!(
        batch.events[0].kind,
        Some(event::Kind::Zone(Zone::default()))
    );
    assert_eq!(batch.events[1].kind, None);
}

#[test]
fn abyss_reporting_is_independent_of_recording() {
    assert!(!SetAbyssReporting::default().enabled);
    for (kind, bytes) in [
        (
            request::Kind::SetOptions(SetOptions { tap: true }),
            vec![0x3a, 2, 8, 1],
        ),
        (
            request::Kind::SetAbyssReporting(SetAbyssReporting { enabled: true }),
            vec![0x82, 1, 2, 8, 1],
        ),
        (
            request::Kind::SetAbyssReporting(SetAbyssReporting { enabled: false }),
            vec![0x82, 1, 0],
        ),
    ] {
        let request = Request { kind: Some(kind) };
        assert_eq!(request.encode_to_vec(), bytes);
        assert_eq!(Request::decode(bytes.as_slice()).unwrap(), request);
    }
}

#[test]
fn attack_target_roundtrip() {
    let target = Some(9_007_199_254_740_993);
    let original = Events {
        events: [
            event::Kind::AimChange(AimChange { t: 1.5, target }),
            event::Kind::AttackTarget(AttackTarget {
                target,
                npc: Some(7),
                name: Some("Sentinel".into()),
                instance: u64::MAX,
            }),
            event::Kind::AttackTarget(AttackTarget::default()),
        ]
        .into_iter()
        .map(|kind| Event { kind: Some(kind) })
        .collect(),
        ..Default::default()
    };
    let bytes = original.encode_to_vec();
    assert_eq!(Events::decode(bytes.as_slice()).unwrap(), original);
}

#[test]
fn live_markers_use_fields_four_to_six_only_when_set() {
    let old = [0x08, 9, 0x18, 1];
    let gone = TargetStatus::decode(old.as_slice()).unwrap();
    assert_eq!(gone.entity, 9);
    assert!(gone.gone && !gone.past_update_follows && gone.effects.is_empty());
    assert!(!gone.identity_lost);
    assert_eq!(gone.encode_to_vec(), old);

    let marker = [0x08, 9, 0x20, 1];
    let status = TargetStatus::decode(marker.as_slice()).unwrap();
    assert!(status.past_update_follows);
    assert!(!status.identity_lost);
    assert_eq!(status.encode_to_vec(), marker);

    let lost = [0x08, 9, 0x28, 1];
    let status = TargetStatus::decode(lost.as_slice()).unwrap();
    assert!(status.identity_lost && !status.past_update_follows && !status.gone);
    assert_eq!(status.encode_to_vec(), lost);

    use target_status::HealthPart;
    assert_eq!(gone.health_part(), HealthPart::Full);
    for (value, part) in [(1, HealthPart::CurrentOnly), (2, HealthPart::MaximumOnly)] {
        let partial = [0x08, 9, 0x30, value];
        let status = TargetStatus::decode(partial.as_slice()).unwrap();
        assert_eq!(status.health_part(), part);
        assert_eq!(status.encode_to_vec(), partial);
    }
}

#[test]
fn source_and_health_roundtrip() {
    for current in [None, Some(0), Some(100)] {
        let e = Event {
            kind: Some(event::Kind::TargetHealth(TargetHealth {
                t: 1.5,
                target: 9,
                current,
                maximum: None,
                unreadable: current.is_none(),
            })),
        };
        let bytes = e.encode_to_vec();
        assert_eq!(&bytes[..2], &[0xe2, 1]);
        assert_eq!(Event::decode(bytes.as_slice()).unwrap(), e);
    }
    for sample in [
        None,
        Some(FeedPackets {
            start: true,
            ..Default::default()
        }),
    ] {
        let req = Request {
            kind: Some(request::Kind::CheckSource(CheckSource { sample })),
        };
        assert_eq!(
            Request::decode(req.encode_to_vec().as_slice()).unwrap(),
            req
        );
    }
    let info = Response {
        kind: Some(response::Kind::SourceInfo(SourceInfo {
            service: Region::Tw as i32,
            protocol_version: Some("sample".into()),
            client_version: None,
        })),
    };
    assert_eq!(
        Response::decode(info.encode_to_vec().as_slice()).unwrap(),
        info
    );
}

#[test]
fn icon_roundtrip() {
    let layers = DyeLayers {
        base: vec![1],
        mask0: vec![2],
        mask1: vec![3],
    };
    for kind in [
        request::Kind::GetIcon(GetIcon {
            kind: IconKind::Item as i32,
            name: "hat".into(),
            dye: vec![0xff0000],
            layers: Some(layers.clone()),
        }),
        request::Kind::FinishIcons(FinishIcons {}),
    ] {
        let request = Request { kind: Some(kind) };
        let decoded = Request::decode(request.encode_to_vec().as_slice()).unwrap();
        assert_eq!(decoded, request);
    }
    for kind in [
        response::Kind::Png(Png {
            data: vec![7],
            dye_unknown: true,
            layers: Some(layers),
        }),
        response::Kind::IconMissing(IconMissing {}),
    ] {
        let response = Response { kind: Some(kind) };
        let decoded = Response::decode(response.encode_to_vec().as_slice()).unwrap();
        assert_eq!(decoded, response);
    }
}

#[test]
fn inventory_catalog_and_slices_roundtrip() {
    let catalog = InventoryCatalog {
        categories: vec![InventoryCategory {
            hide_when_empty: true,
            ..Default::default()
        }],
        entries: ["item:7", "equipment:7"]
            .into_iter()
            .map(|id| {
                (
                    id.to_owned(),
                    InventoryEntry {
                        name: id.to_owned(),
                        transferable: Some(false),
                        ..Default::default()
                    },
                )
            })
            .collect(),
        ..Default::default()
    };
    assert_eq!(
        InventoryCatalog::decode(catalog.encode_to_vec().as_slice()).unwrap(),
        catalog
    );
    let empty = InventorySlice {
        place: ItemPlace::AccountChest as i32,
        kind: "item".into(),
        observed_at: 123.0,
        complete: true,
        lots: vec![],
    };
    let original = InventoryRecords {
        slices: vec![
            empty.clone(),
            InventorySlice {
                place: ItemPlace::Bag as i32,
                lots: vec![StockLot {
                    id: "item:7".into(),
                    instance: Some(9007199254740993),
                    count: 2,
                    transferable: Some(false),
                    ..Default::default()
                }],
                ..empty
            },
        ],
        ..Default::default()
    };
    let decoded = InventoryRecords::decode(original.encode_to_vec().as_slice()).unwrap();
    assert_eq!(decoded, original);
    let legacy = InventoryRecords::decode(&[10u8, 0][..]).unwrap();
    assert!(legacy.slices.is_empty());
    assert_eq!(legacy.items.len(), 1);
}
