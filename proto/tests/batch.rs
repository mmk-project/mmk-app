use mmk_proto::{
    CONTRACT_MAJOR, CONTRACT_MINOR, Message, abi,
    wire::{decoded_field::Value, *},
};

#[test]
fn batch_roundtrip() {
    assert_eq!((abi::VERSION, CONTRACT_MAJOR, CONTRACT_MINOR), (3, 3, 2));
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
