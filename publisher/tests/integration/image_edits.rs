use runbook_publisher::{Archive, Block};
use std::fs;

fn png(width: u32, height: u32, pixels: &[u8]) -> Vec<u8> {
    let mut bytes = Vec::new();
    {
        let mut encoder = png::Encoder::new(&mut bytes, width, height);
        encoder.set_color(png::ColorType::Rgba);
        encoder
            .add_text_chunk("Comment".into(), "PRIVATE_METADATA_SECRET".into())
            .unwrap();
        let mut writer = encoder.write_header().unwrap();
        writer.write_image_data(pixels).unwrap();
    }
    bytes
}
fn decoded(bytes: &[u8]) -> (u32, u32, png::ColorType, Vec<u8>) {
    let mut reader = png::Decoder::new(std::io::Cursor::new(bytes))
        .read_info()
        .unwrap();
    let mut pixels = vec![0; reader.output_buffer_size().unwrap()];
    let info = reader.next_frame(&mut pixels).unwrap();
    pixels.truncate(info.buffer_size());
    (info.width, info.height, info.color_type, pixels)
}

fn editable_project(
    opened: &runbook_publisher::OpenProject,
    path: &str,
    layer: &str,
) -> serde_json::Value {
    let mut p = serde_json::to_value(opened.project()).unwrap();
    p["schema_version"] = 3.into();
    p["title"] = "Guida".into();
    p["authors"] = serde_json::json!(["autore"]);
    p["maintainer"] = "autore".into();
    p["steps"][0]["title"] = "Osserva".into();
    p["steps"][0]["expected"] = "Visibile".into();
    p["steps"][0]["blocks"] = serde_json::json!([{ "type":"editedimage", "path":path, "alt":"Composto", "edit":{
        "version":1,"layer":layer,"objects":[{"id":"freccia-1","kind":"arrow","x":0,"y":0,"width":1,"height":1}],
        "crop":null,"masks":[{"x":0,"y":0,"width":1,"height":1}]
    }}]);
    p
}

fn bind_cache(
    opened: &runbook_publisher::OpenProject,
    p: &mut serde_json::Value,
    raster: &[u8],
) -> String {
    let edit = &mut p["steps"][0]["blocks"][0]["edit"];
    let objects: Vec<runbook_publisher::ImageObject> =
        serde_json::from_value(edit["objects"].clone()).unwrap();
    let layer = opened.create_annotation_layer(&objects, raster).unwrap();
    edit["layer"] = layer.clone().into();
    layer
}

#[test]
fn unbound_legacy_annotation_cache_requires_explicit_reapply_without_overwriting_source() {
    let root = tempfile::tempdir().unwrap();
    let archive = Archive::open(root.path()).unwrap();
    let mut opened = archive.create().unwrap();
    let path = opened.import_image(&png(2, 1, &[255; 8])).unwrap();
    let layer = opened.import_image(&png(2, 1, &[0; 8])).unwrap();
    let legacy = editable_project(&opened, &path, &layer);
    let source = root
        .path()
        .join("progetti")
        .join(&opened.project().id)
        .join("progetto.json");
    fs::write(&source, serde_json::to_vec(&legacy).unwrap()).unwrap();
    opened = archive.open_project(&opened.project().id).unwrap();
    let before = fs::read(&source).unwrap();
    let Block::Editedimage { path: block_path, edit: block_edit, .. } = &opened.project().steps[0].blocks[0] else {
        panic!("missing edited image");
    };
    assert!(opened.preview(opened.project()).is_ok());
    assert!(opened
        .preview_image(block_path, Some(block_edit))
        .unwrap_err()
        .contains("Riapplicare"));
    assert!(opened
        .save(opened.project().clone())
        .unwrap_err()
        .contains("Riapplicare"));
    assert!(opened.publish().is_err());
    assert_eq!(fs::read(&source).unwrap(), before);
    let mut reapplied = legacy;
    bind_cache(&opened, &mut reapplied, &png(2, 1, &[0; 8]));
    opened
        .save(serde_json::from_value(reapplied).unwrap())
        .unwrap();
    let reopened = archive.open_project(&opened.project().id).unwrap();
    let Block::Editedimage { path: block_path, edit: block_edit, .. } = &reopened.project().steps[0].blocks[0] else {
        panic!("missing edited image");
    };
    assert!(reopened.preview(reopened.project()).is_ok());
    assert!(reopened.preview_image(block_path, Some(block_edit)).is_ok());
}

#[test]
fn stale_objects_cannot_be_saved_previewed_or_published_and_regenerated_pixels_survive_reopen() {
    let root = tempfile::tempdir().unwrap();
    let archive = Archive::open(root.path()).unwrap();
    let mut opened = archive.create().unwrap();
    let path = opened
        .import_image(&png(2, 1, &[0, 0, 255, 255, 0, 0, 255, 255]))
        .unwrap();
    let mut p = editable_project(&opened, &path, "unused");
    p["steps"][0]["blocks"][0]["edit"]["masks"] = serde_json::json!([]);
    p["steps"][0]["blocks"][0]["edit"]["objects"] = serde_json::json!([
        {"id":"arrow","kind":"arrow","direction":"right","x":0,"y":0,"width":1,"height":1},
        {"id":"text","kind":"text","text":"Prima è 私","x":0,"y":0,"width":1,"height":1}
    ]);
    let objects: Vec<runbook_publisher::ImageObject> =
        serde_json::from_value(p["steps"][0]["blocks"][0]["edit"]["objects"].clone()).unwrap();
    let layer = opened
        .create_annotation_layer(&objects, &png(2, 1, &[224, 32, 32, 255, 0, 0, 0, 0]))
        .unwrap();
    p["steps"][0]["blocks"][0]["edit"]["layer"] = layer.clone().into();
    opened.save(serde_json::from_value(p).unwrap()).unwrap();
    let source = root
        .path()
        .join("progetti")
        .join(&opened.project().id)
        .join("progetto.json");
    let before = fs::read(&source).unwrap();
    let valid = serde_json::to_value(opened.project()).unwrap();
    for (pointer, value) in [
        (
            "/steps/0/blocks/0/edit/objects/0/direction",
            serde_json::json!("left"),
        ),
        (
            "/steps/0/blocks/0/edit/objects/1/text",
            serde_json::json!("Dopo è 字"),
        ),
        ("/steps/0/blocks/0/edit/objects/0/x", serde_json::json!(1)),
        ("/steps/0/blocks/0/edit/objects", serde_json::json!([])),
    ] {
        let mut stale = valid.clone();
        *stale.pointer_mut(pointer).unwrap() = value;
        let candidate: runbook_publisher::Project = serde_json::from_value(stale.clone()).unwrap();
        let Block::Editedimage { path: block_path, edit: block_edit, .. } = &candidate.steps[0].blocks[0] else {
            panic!("missing edited image");
        };
        assert!(opened.preview(&candidate).is_ok());
        assert!(opened
            .preview_image(block_path, Some(block_edit))
            .unwrap_err()
            .contains("Riapplicare"));
        assert!(opened.save(candidate).unwrap_err().contains("Riapplicare"));
        assert_eq!(fs::read(&source).unwrap(), before);
        fs::write(&source, serde_json::to_vec(&stale).unwrap()).unwrap();
        let mut external = archive.open_project(&opened.project().id).unwrap();
        assert!(external.publish().is_err());
        assert!(!root.path().join("pubblicato/catalogo").exists());
        fs::write(&source, &before).unwrap();
    }
    let mut regenerated = valid.clone();
    for object in regenerated["steps"][0]["blocks"][0]["edit"]["objects"]
        .as_array_mut()
        .unwrap()
    {
        object["x"] = 1.into();
    }
    let objects: Vec<runbook_publisher::ImageObject> =
        serde_json::from_value(regenerated["steps"][0]["blocks"][0]["edit"]["objects"].clone())
            .unwrap();
    let new_layer = opened
        .create_annotation_layer(&objects, &png(2, 1, &[0, 0, 0, 0, 224, 32, 32, 255]))
        .unwrap();
    regenerated["steps"][0]["blocks"][0]["edit"]["layer"] = new_layer.into();
    opened
        .save(serde_json::from_value(regenerated).unwrap())
        .unwrap();
    opened = archive.open_project(&opened.project().id).unwrap();
    let preview = opened.preview(opened.project()).unwrap();
    assert!(!preview.contains("data:image/png"));
    let Block::Editedimage { path: block_path, edit: block_edit, .. } = &opened.project().steps[0].blocks[0] else {
        panic!("missing edited image");
    };
    let bytes = opened.preview_image(block_path, Some(block_edit)).unwrap();
    assert_eq!(decoded(&bytes).3, [0, 0, 255, 224, 32, 32]);
    assert!(opened.publish().unwrap().published);
    let publication = root
        .path()
        .join("pubblicato/catalogo/guides")
        .join(&opened.project().id)
        .join("versions/r3-v1");
    assert_eq!(
        fs::read(&crate::support::published_img_paths(&publication)[0]).unwrap(),
        bytes
    );
    let mut deleted = serde_json::to_value(opened.project()).unwrap();
    deleted["steps"][0]["blocks"][0]["edit"]["objects"] = serde_json::json!([]);
    deleted["steps"][0]["blocks"][0]["edit"]["layer"] = serde_json::Value::Null;
    opened
        .save(serde_json::from_value(deleted).unwrap())
        .unwrap();
    opened = archive.open_project(&opened.project().id).unwrap();
    let preview = opened.preview(opened.project()).unwrap();
    assert!(!preview.contains("data:image/png"));
    let Block::Editedimage { path: block_path, edit: block_edit, .. } = &opened.project().steps[0].blocks[0] else {
        panic!("missing edited image");
    };
    let bytes = opened.preview_image(block_path, Some(block_edit)).unwrap();
    assert_eq!(decoded(&bytes).3, [0, 0, 255, 255, 0, 0, 255, 255]);
    assert!(opened.publish().unwrap().published);
    let cleared = root
        .path()
        .join("pubblicato/catalogo/guides")
        .join(&opened.project().id)
        .join("versions/r4-v2");
    assert_eq!(
        decoded(&fs::read(&crate::support::published_img_paths(&cleared)[0]).unwrap()).3,
        [0, 0, 255, 0, 0, 255]
    );
}

#[test]
fn arrow_directions_roundtrip_and_legacy_arrows_remain_readable() {
    let root = tempfile::tempdir().unwrap();
    let archive = Archive::open(root.path()).unwrap();
    let mut opened = archive.create().unwrap();
    let path = opened.import_image(&png(2, 1, &[255; 8])).unwrap();
    for direction in [
        "up",
        "down",
        "left",
        "right",
        "up-left",
        "up-right",
        "down-left",
        "down-right",
    ] {
        let mut p = editable_project(&opened, &path, "unused");
        p["steps"][0]["blocks"][0]["edit"]["objects"][0]["direction"] = direction.into();
        bind_cache(&opened, &mut p, &png(2, 1, &[0; 8]));
        opened.save(serde_json::from_value(p).unwrap()).unwrap();
        opened = archive.open_project(&opened.project().id).unwrap();
        let saved = serde_json::to_value(opened.project()).unwrap();
        assert_eq!(
            saved["steps"][0]["blocks"][0]["edit"]["objects"][0]["direction"],
            direction
        );
        assert!(opened.preview(opened.project()).is_ok());
    }
    let mut legacy = editable_project(&opened, &path, "unused");
    bind_cache(&opened, &mut legacy, &png(2, 1, &[0; 8]));
    opened
        .save(serde_json::from_value(legacy.clone()).unwrap())
        .unwrap();
    assert!(opened.preview(opened.project()).is_ok());
    let legacy = serde_json::to_value(opened.project()).unwrap();
    for (kind, direction) in [("arrow", "sideways"), ("rectangle", "left"), ("text", "up")] {
        let mut p = legacy.clone();
        p["steps"][0]["blocks"][0]["edit"]["objects"][0]["kind"] = kind.into();
        p["steps"][0]["blocks"][0]["edit"]["objects"][0]["direction"] = direction.into();
        if kind == "text" {
            p["steps"][0]["blocks"][0]["edit"]["objects"][0]["text"] = "Testo".into();
        }
        if let Ok(p) = serde_json::from_value(p) {
            assert!(opened.save(p).is_err());
        }
    }
}

#[test]
fn hostile_objects_and_layers_cannot_enter_preview_or_publication() {
    let root = tempfile::tempdir().unwrap();
    let archive = Archive::open(root.path()).unwrap();
    let mut opened = archive.create().unwrap();
    let original = png(2, 1, &[255, 0, 0, 255, 0, 0, 255, 255]);
    let path = opened.import_image(&original).unwrap();
    let mut valid = editable_project(&opened, &path, "unused");
    let layer = bind_cache(&opened, &mut valid, &original);
    for (pointer, value) in [
        ("/steps/0/blocks/0/edit/version", serde_json::json!(2)),
        (
            "/steps/0/blocks/0/edit/objects/0/kind",
            serde_json::json!("merged"),
        ),
        (
            "/steps/0/blocks/0/edit/objects/0/x",
            serde_json::json!(1e100),
        ),
        ("/steps/0/blocks/0/edit/objects/0/x", serde_json::json!(-1)),
        ("/steps/0/blocks/0/edit/objects/0/x", serde_json::json!(0.5)),
        (
            "/steps/0/blocks/0/edit/objects/0/width",
            serde_json::json!(0),
        ),
        (
            "/steps/0/blocks/0/edit/objects/0/width",
            serde_json::json!(4294967295u32),
        ),
        (
            "/steps/0/blocks/0/edit/objects/0/width",
            serde_json::json!(3),
        ),
        ("/steps/0/blocks/0/edit/masks/0/x", serde_json::json!(2)),
        (
            "/steps/0/blocks/0/edit/crop",
            serde_json::json!({"x":1,"y":0,"width":2,"height":1}),
        ),
        (
            "/steps/0/blocks/0/edit/layer",
            serde_json::json!("risorse/../../secret.png"),
        ),
        (
            "/steps/0/blocks/0/edit/objects",
            serde_json::json!([
            {"id":"same","kind":"rectangle","x":0,"y":0,"width":1,"height":1},
            {"id":"same","kind":"rectangle","x":0,"y":0,"width":1,"height":1}]),
        ),
        (
            "/steps/0/blocks/0/edit/objects/0/text",
            serde_json::json!("unknown-for-arrow"),
        ),
    ] {
        let mut p = valid.clone();
        if pointer.ends_with("/text") {
            p["steps"][0]["blocks"][0]["edit"]["objects"][0]["text"] = value;
        } else {
            *p.pointer_mut(pointer).unwrap() = value;
        }
        if let Ok(p) = serde_json::from_value::<runbook_publisher::Project>(p) {
            let Block::Editedimage { path: block_path, edit: block_edit, .. } = &p.steps[0].blocks[0] else {
                panic!("missing edited image");
            };
            assert!(
                opened.preview(&p).is_err() || opened.preview_image(block_path, Some(block_edit)).is_err(),
                "accepted {pointer}"
            );
        }
    }
    let source = root.path().join("progetti").join(&opened.project().id);
    opened.save(serde_json::from_value(valid).unwrap()).unwrap();
    let mut animated = Vec::new();
    {
        let mut encoder = png::Encoder::new(&mut animated, 2, 1);
        encoder.set_animated(1, 0).unwrap();
        let mut writer = encoder.write_header().unwrap();
        writer.write_image_data(&[0, 0]).unwrap();
    }
    let mut late_animation = original.clone();
    let ac = animated.windows(4).position(|w| w == b"acTL").unwrap() - 4;
    late_animation.splice(
        late_animation.len() - 12..late_animation.len() - 12,
        animated[ac..ac + 20].iter().copied(),
    );
    for bad in [
        b"not PNG".to_vec(),
        png(1, 1, &[0, 0, 0, 0]),
        animated,
        late_animation,
    ] {
        fs::write(source.join(&layer), bad).unwrap();
        let Block::Editedimage { path: block_path, edit: block_edit, .. } = &opened.project().steps[0].blocks[0] else {
            panic!("missing edited image");
        };
        assert!(opened.preview(opened.project()).is_ok());
        assert!(opened.preview_image(block_path, Some(block_edit)).is_err());
        assert!(opened.publish().is_err());
    }
    assert!(!root.path().join("pubblicato/catalogo").exists());
    assert_eq!(fs::read(source.join(path)).unwrap(), original);
}

#[test]
fn publication_binds_every_raw_input_and_recovery_remaps_all_private_inputs() {
    let root = tempfile::tempdir().unwrap();
    let archive = Archive::open(root.path()).unwrap();
    let mut opened = archive.create().unwrap();
    let original = png(2, 1, &[255, 0, 0, 255, 0, 0, 255, 255]);
    let annotation = png(2, 1, &[0, 255, 0, 255, 0, 0, 0, 0]);
    let path = opened.import_image(&original).unwrap();
    let mut p = editable_project(&opened, &path, "unused");
    let layer = bind_cache(&opened, &mut p, &annotation);
    opened.save(serde_json::from_value(p).unwrap()).unwrap();
    let source = root.path().join("progetti").join(&opened.project().id);
    let annotation = fs::read(source.join(&layer)).unwrap();
    let Block::Editedimage { edit: original_edit, .. } = &opened.project().steps[0].blocks[0] else {
        panic!("missing edited image");
    };
    let expected_preview = opened.preview_image(&path, Some(original_edit)).unwrap();
    let catalog = root.path().join("pubblicato/catalogo");
    fs::write(&catalog, b"blocked destination").unwrap();
    assert!(opened.publish().is_err());
    assert_eq!(fs::read(&catalog).unwrap(), b"blocked destination");
    for (input, bytes) in [(&path, &original), (&layer, &annotation)] {
        let mut modified = bytes.clone();
        modified.extend_from_slice(b"changed private payload");
        fs::write(source.join(input), modified).unwrap();
        assert!(opened.publish().is_err());
        assert_eq!(fs::read(&catalog).unwrap(), b"blocked destination");
        fs::write(source.join(input), bytes).unwrap();
    }
    fs::remove_file(&catalog).unwrap();
    assert!(opened.publish().unwrap().published);
    let published = catalog
        .join("guides")
        .join(&opened.project().id)
        .join("versions/r2-v1");
    let published_img = crate::support::published_img_paths(&published)[0].clone();
    let before = fs::read(&published_img).unwrap();
    assert_eq!(decoded(&before).3, vec![0, 0, 0, 0, 0, 255]);
    opened.preserve_local(opened.project().clone()).unwrap();
    fs::remove_file(source.join(&path)).unwrap();
    fs::remove_file(source.join(&layer)).unwrap();
    let mut external: serde_json::Value =
        serde_json::from_slice(&fs::read(source.join("progetto.json")).unwrap()).unwrap();
    external["title"] = "Archivio esterno".into();
    fs::write(
        source.join("progetto.json"),
        serde_json::to_vec(&external).unwrap(),
    )
    .unwrap();
    opened.resolve_recovery(true).unwrap();
    let mut opened = archive.open_project(&opened.project().id).unwrap();
    let Block::Editedimage {
        path: restored,
        edit,
        ..
    } = &opened.project().steps[0].blocks[0]
    else {
        panic!("lost objects")
    };
    assert_ne!(restored, &path);
    assert_ne!(edit.layer.as_ref().unwrap(), &layer);
    assert_eq!(fs::read(source.join(restored)).unwrap(), original);
    assert_eq!(
        fs::read(source.join(edit.layer.as_ref().unwrap())).unwrap(),
        annotation
    );
    assert_eq!(opened.preview_image(restored, Some(edit)).unwrap(), expected_preview);
    assert_eq!(
        fs::read(&published_img).unwrap(),
        before
    );
    for _ in 0..6 {
        opened.resolve_recovery(true).unwrap();
    }
    let origin = opened
        .begin_image_capture(&opened.project().steps[0].id, 0, true)
        .unwrap();
    opened.complete_image_capture(origin, &original).unwrap();
    assert!(matches!(
        opened.project().steps[0].blocks[0],
        Block::Image { .. }
    ));
    assert_eq!(
        fs::read(&published_img).unwrap(),
        before
    );
}

#[test]
fn author_reopens_editable_objects_and_publishes_only_the_exact_opaque_cropped_preview() {
    let root = tempfile::tempdir().unwrap();
    let archive = Archive::open(root.path()).unwrap();
    let mut opened = archive.create().unwrap();
    let mut original = png(
        3,
        2,
        &[
            255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 42, 43, 44, 0, 255, 255, 0, 255, 0,
            255, 255, 255,
        ],
    );
    original.extend_from_slice(b"PRIVATE_TRAILING_SECRET");
    let path = opened.import_image(&original).unwrap();
    let annotation = png(
        3,
        2,
        &[
            0, 0, 0, 0, 255, 0, 255, 255, 255, 0, 0, 128, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
        ],
    );
    let layer = "unused";
    let mut p = serde_json::to_value(opened.project()).unwrap();
    p["schema_version"] = 3.into();
    p["title"] = "Guida".into();
    p["authors"] = serde_json::json!(["autore"]);
    p["maintainer"] = "autore".into();
    p["steps"][0]["title"] = "Osserva".into();
    p["steps"][0]["expected"] = "Visibile".into();
    p["steps"][0]["blocks"] = serde_json::json!([
      {"type":"editedimage", "path":path, "alt":"Composto", "edit":{"version":1,"layer":layer,"objects":[{"id":"testo-1","kind":"text","x":1,"y":0,"width":1,"height":1,"text":"PRIVATE_OBJECT_SECRET"}],"crop":{"x":1,"y":0,"width":2,"height":2},"masks":[{"x":1,"y":0,"width":1,"height":1}]}},
      {"type":"image", "path":path, "alt":"Altro risultato"}
    ]);
    let layer = bind_cache(&opened, &mut p, &annotation);
    p["steps"][0]["blocks"].as_array_mut().unwrap().extend([
        serde_json::json!({"type":"image","path":layer,"alt":"Cache come originale"}),
        serde_json::json!({"type":"editedimage","path":layer,"alt":"Cache ritagliata","edit":{
            "version":1,"objects":[],"layer":null,"crop":{"x":2,"y":0,"width":1,"height":1},"masks":[]
        }}),
    ]);
    opened
        .save(serde_json::from_value(p.clone()).unwrap())
        .unwrap();
    let mut opened = archive.open_project(&opened.project().id).unwrap();
    assert_eq!(
        serde_json::to_value(opened.project()).unwrap()["steps"],
        p["steps"]
    );
    let preview = opened.preview(opened.project()).unwrap();
    assert!(!preview.contains("data:image/png"));
    let Block::Editedimage { path: block_path, edit: block_edit, .. } = &opened.project().steps[0].blocks[0] else {
        panic!("missing edited image");
    };
    let composed = opened.preview_image(block_path, Some(block_edit)).unwrap();
    assert_eq!(
        decoded(&composed),
        (
            2,
            2,
            png::ColorType::Rgb,
            vec![0, 0, 0, 128, 0, 127, 255, 255, 0, 0, 255, 255]
        )
    );
    let status = opened.publish().unwrap();
    assert!(status.published, "{:?}", status.error);
    let publication = root
        .path()
        .join("pubblicato/catalogo/guides")
        .join(&opened.project().id)
        .join("versions/r2-v1");
    let imgs = crate::support::published_img_paths(&publication);
    assert_eq!(imgs.len(), 4);
    assert_eq!(
        fs::read(&imgs[0]).unwrap(),
        composed
    );
    assert_eq!(
        decoded(&fs::read(&imgs[1]).unwrap()),
        (
            3,
            2,
            png::ColorType::Rgb,
            vec![255, 0, 0, 0, 255, 0, 0, 0, 255, 255, 255, 255, 255, 255, 0, 0, 255, 255]
        )
    );
    assert_eq!(
        fs::read_dir(root.path().join("pubblicato/catalogo/guides").join(&opened.project().id).join("media")).unwrap().count(),
        4
    );
    assert_eq!(
        decoded(&fs::read(&imgs[2]).unwrap()).3,
        [255, 255, 255, 255, 0, 255, 255, 127, 127, 255, 255, 255, 255, 255, 255, 255, 255, 255]
    );
    assert_eq!(
        decoded(&fs::read(&imgs[3]).unwrap()).3,
        [255, 127, 127]
    );
    fn inspect(path: &std::path::Path) {
        for entry in fs::read_dir(path).unwrap() {
            let path = entry.unwrap().path();
            if path.is_dir() {
                inspect(&path);
            } else {
                let bytes = fs::read(&path).unwrap();
                for secret in [
                    b"PRIVATE_TRAILING_SECRET".as_slice(),
                    b"PRIVATE_OBJECT_SECRET",
                    b"PRIVATE_METADATA_SECRET",
                ] {
                    assert!(!bytes.windows(secret.len()).any(|w| w == secret));
                }
                if path.extension().unwrap() == "png" {
                    assert_eq!(decoded(&bytes).2, png::ColorType::Rgb);
                    let mut offset = 8;
                    while offset < bytes.len() {
                        let length =
                            u32::from_be_bytes(bytes[offset..offset + 4].try_into().unwrap())
                                as usize;
                        let kind = &bytes[offset + 4..offset + 8];
                        assert!([b"IHDR", b"IDAT", b"IEND"].contains(&kind.try_into().unwrap()));
                        offset += length + 12;
                        if kind == b"IEND" {
                            assert_eq!(offset, bytes.len(), "trailing payload");
                            break;
                        }
                    }
                    assert_eq!(offset, bytes.len());
                }
            }
        }
    }
    inspect(&root.path().join("pubblicato"));
    assert!(!publication.join(&path).exists());
    assert!(!publication.join(&layer).exists());
    let source = root.path().join("progetti").join(&opened.project().id);
    assert_eq!(fs::read(source.join(&path)).unwrap(), original);
    assert!(matches!(
        opened.project().steps[0].blocks[0],
        Block::Editedimage { .. }
    ));
}

#[test]
fn badge_annotations_roundtrip_bind_number_and_reject_invalid_payloads() {
    let root = tempfile::tempdir().unwrap();
    let archive = Archive::open(root.path()).unwrap();
    let mut opened = archive.create().unwrap();
    let original = png(4, 2, &[0, 0, 255, 255].repeat(8));
    let path = opened.import_image(&original).unwrap();
    let mut p = editable_project(&opened, &path, "unused");
    p["steps"][0]["blocks"][0]["edit"]["masks"] = serde_json::json!([]);
    p["steps"][0]["blocks"][0]["edit"]["objects"] = serde_json::json!([
        {"id":"badge-1","kind":"badge","number":1,"x":0,"y":0,"width":2,"height":2},
        {"id":"badge-3","kind":"badge","number":3,"x":2,"y":0,"width":2,"height":2}
    ]);
    let raster = png(
        4,
        2,
        &[
            224, 32, 32, 255, 255, 255, 255, 255, 224, 32, 32, 255, 255, 255, 255, 255,
            224, 32, 32, 255, 224, 32, 32, 255, 224, 32, 32, 255, 224, 32, 32, 255,
        ],
    );
    bind_cache(&opened, &mut p, &raster);
    opened.save(serde_json::from_value(p.clone()).unwrap()).unwrap();

    opened = archive.open_project(&opened.project().id).unwrap();
    let saved = serde_json::to_value(opened.project()).unwrap();
    assert_eq!(
        saved["steps"][0]["blocks"][0]["edit"]["objects"][0]["kind"],
        "badge"
    );
    assert_eq!(
        saved["steps"][0]["blocks"][0]["edit"]["objects"][0]["number"],
        1
    );
    assert_eq!(
        saved["steps"][0]["blocks"][0]["edit"]["objects"][1]["number"],
        3
    );

    let Block::Editedimage { path: block_path, edit: block_edit, .. } =
        &opened.project().steps[0].blocks[0]
    else {
        panic!("missing edited image");
    };
    let preview = opened.preview_image(block_path, Some(block_edit)).unwrap();
    assert_eq!(decoded(&preview).0, 4);
    assert_eq!(decoded(&preview).1, 2);
    assert_eq!(&decoded(&preview).3[0..6], &[224, 32, 32, 255, 255, 255]);
    assert!(opened.publish().unwrap().published);

    let mut stale_number = saved.clone();
    stale_number["steps"][0]["blocks"][0]["edit"]["objects"][1]["number"] = 4.into();
    let stale_project: runbook_publisher::Project = serde_json::from_value(stale_number).unwrap();
    let Block::Editedimage { path: stale_path, edit: stale_edit, .. } =
        &stale_project.steps[0].blocks[0]
    else {
        panic!("missing edited image");
    };
    assert!(opened
        .preview_image(stale_path, Some(stale_edit))
        .unwrap_err()
        .contains("Riapplicare"));
    assert!(opened
        .save(stale_project)
        .unwrap_err()
        .contains("Riapplicare"));

    for invalid_object in [
        serde_json::json!({"id":"b0","kind":"badge","number":0,"x":0,"y":0,"width":2,"height":2}),
        serde_json::json!({"id":"b-missing","kind":"badge","x":0,"y":0,"width":2,"height":2}),
        serde_json::json!({"id":"b-text","kind":"badge","number":1,"text":"no","x":0,"y":0,"width":2,"height":2}),
        serde_json::json!({"id":"b-dir","kind":"badge","number":1,"direction":"up","x":0,"y":0,"width":2,"height":2}),
        serde_json::json!({"id":"b-oob","kind":"badge","number":1,"x":3,"y":0,"width":2,"height":2}),
        serde_json::json!({"id":"r-num","kind":"rectangle","number":1,"x":0,"y":0,"width":2,"height":2}),
        serde_json::json!({"id":"a-num","kind":"arrow","number":1,"x":0,"y":0,"width":2,"height":2}),
        serde_json::json!({"id":"t-num","kind":"text","text":"ok","number":1,"x":0,"y":0,"width":2,"height":2}),
    ] {
        if let Ok(objs) =
            serde_json::from_value::<Vec<runbook_publisher::ImageObject>>(serde_json::json!([
                invalid_object.clone()
            ]))
        {
            assert!(
                opened.create_annotation_layer(&objs, &raster).is_err(),
                "create_annotation_layer accepted invalid object {invalid_object}"
            );
        }
        let mut candidate = saved.clone();
        candidate["steps"][0]["blocks"][0]["edit"]["objects"] = serde_json::json!([invalid_object]);
        if let Ok(project) = serde_json::from_value::<runbook_publisher::Project>(candidate) {
            assert!(
                opened.save(project).is_err(),
                "save accepted invalid object {invalid_object}"
            );
        }
    }
}

#[test]
fn free_point_arrows_validate_bind_persist_preview_and_publish_alongside_legacy_arrows() {
    let root = tempfile::tempdir().unwrap();
    let archive = Archive::open(root.path()).unwrap();
    let mut opened = archive.create().unwrap();
    let original = png(4, 3, &vec![255u8; 4 * 3 * 4]);
    let layer_bytes = png(4, 3, &[224, 32, 32, 255].repeat(4 * 3));
    let path = opened.import_image(&original).unwrap();

    let mut project = editable_project(&opened, &path, "unused");
    project["steps"][0]["blocks"][0]["edit"]["masks"] = serde_json::json!([]);
    project["steps"][0]["blocks"][0]["edit"]["objects"] = serde_json::json!([
        {
            "id": "arrow-free",
            "kind": "arrow",
            "from": { "x": 0, "y": 2 },
            "to": { "x": 4, "y": 0 },
            "x": 0,
            "y": 0,
            "width": 4,
            "height": 2
        },
        {
            "id": "arrow-legacy",
            "kind": "arrow",
            "direction": "up-right",
            "x": 1,
            "y": 0,
            "width": 2,
            "height": 2
        }
    ]);

    bind_cache(&opened, &mut project, &layer_bytes);
    let saved_project: runbook_publisher::Project = serde_json::from_value(project.clone()).unwrap();
    opened.save(saved_project).unwrap();

    let reopened = archive.open_project(&opened.project().id).unwrap();
    let serialized = serde_json::to_value(reopened.project()).unwrap();
    let objs = serialized["steps"][0]["blocks"][0]["edit"]["objects"].as_array().unwrap();
    assert_eq!(objs[0].get("direction"), None);
    assert_eq!(objs[0]["from"], serde_json::json!({ "x": 0, "y": 2 }));
    assert_eq!(objs[0]["to"], serde_json::json!({ "x": 4, "y": 0 }));
    assert_eq!(objs[1]["direction"], serde_json::json!("up-right"));
    assert_eq!(objs[1].get("from"), None);
    assert_eq!(objs[1].get("to"), None);

    let Block::Editedimage { path: block_path, edit: block_edit, .. } = &reopened.project().steps[0].blocks[0] else {
        panic!("missing edited image");
    };
    assert!(reopened.preview_image(block_path, Some(block_edit)).is_ok());

    let mut stale = serialized.clone();
    stale["steps"][0]["blocks"][0]["edit"]["objects"][0]["to"]["x"] = 3.into();
    let stale_project: runbook_publisher::Project = serde_json::from_value(stale).unwrap();
    let Block::Editedimage { path: stale_path, edit: stale_edit, .. } = &stale_project.steps[0].blocks[0] else {
        panic!("missing edited image");
    };
    assert!(reopened
        .preview_image(stale_path, Some(stale_edit))
        .unwrap_err()
        .contains("Riapplicare"));
    assert!(opened.save(stale_project).unwrap_err().contains("Riapplicare"));

    let status = opened.publish().unwrap();
    assert!(status.published, "{:?}", status.error);

    for invalid_object in [
        serde_json::json!({
            "id": "only-from",
            "kind": "arrow",
            "from": { "x": 0, "y": 0 },
            "x": 0, "y": 0, "width": 2, "height": 2
        }),
        serde_json::json!({
            "id": "only-to",
            "kind": "arrow",
            "to": { "x": 2, "y": 2 },
            "x": 0, "y": 0, "width": 2, "height": 2
        }),
        serde_json::json!({
            "id": "both-dir-and-points",
            "kind": "arrow",
            "direction": "right",
            "from": { "x": 0, "y": 1 },
            "to": { "x": 3, "y": 1 },
            "x": 0, "y": 1, "width": 3, "height": 1
        }),
        serde_json::json!({
            "id": "points-on-rect",
            "kind": "rectangle",
            "from": { "x": 0, "y": 0 },
            "to": { "x": 2, "y": 2 },
            "x": 0, "y": 0, "width": 2, "height": 2
        }),
        serde_json::json!({
            "id": "zero-length",
            "kind": "arrow",
            "from": { "x": 2, "y": 1 },
            "to": { "x": 2, "y": 1 },
            "x": 2, "y": 1, "width": 1, "height": 1
        }),
        serde_json::json!({
            "id": "points-on-badge",
            "kind": "badge",
            "number": 1,
            "from": { "x": 0, "y": 0 },
            "to": { "x": 2, "y": 2 },
            "x": 0, "y": 0, "width": 2, "height": 2
        }),
        serde_json::json!({
            "id": "out-of-bounds",
            "kind": "arrow",
            "from": { "x": 0, "y": 0 },
            "to": { "x": 5, "y": 1 },
            "x": 0, "y": 0, "width": 2, "height": 2
        }),
    ] {
        let candidate: Vec<runbook_publisher::ImageObject> =
            serde_json::from_value(serde_json::json!([invalid_object])).unwrap();
        assert!(
            opened.create_annotation_layer(&candidate, &layer_bytes).is_err(),
            "expected invalid object to be rejected: {candidate:?}"
        );
    }
}
