pub fn assert_sample_pixels(bytes: &[u8]) {
    let mut reader = png::Decoder::new(std::io::Cursor::new(bytes))
        .read_info()
        .unwrap();
    let mut pixels = vec![0; reader.output_buffer_size().unwrap()];
    let frame = reader.next_frame(&mut pixels).unwrap();
    assert_eq!(
        (frame.width, frame.height, frame.color_type),
        (640, 360, png::ColorType::Rgb)
    );
    let mut original = png::Decoder::new(std::io::Cursor::new(include_bytes!(
        "../../../fixtures/sample/risorse/schermata.png"
    )))
    .read_info()
    .unwrap();
    let mut expected = vec![0; original.output_buffer_size().unwrap()];
    let expected_frame = original.next_frame(&mut expected).unwrap();
    assert_eq!(expected_frame.color_type, png::ColorType::Rgb);
    assert_eq!(
        &pixels[..frame.buffer_size()],
        &expected[..expected_frame.buffer_size()]
    );
}

#[allow(dead_code)]
pub fn published_img_paths(version_dir: &std::path::Path) -> Vec<std::path::PathBuf> {
    let html = std::fs::read_to_string(version_dir.join("index.html")).unwrap();
    html.split("<img src=\"")
        .skip(1)
        .map(|part| version_dir.join(part.split('"').next().unwrap()))
        .collect()
}

#[allow(dead_code)]
pub fn published_video_paths(version_dir: &std::path::Path) -> Vec<std::path::PathBuf> {
    let html = std::fs::read_to_string(version_dir.join("index.html")).unwrap();
    html.split("<video controls preload=\"metadata\" src=\"")
        .skip(1)
        .map(|part| version_dir.join(part.split('"').next().unwrap()))
        .collect()
}
