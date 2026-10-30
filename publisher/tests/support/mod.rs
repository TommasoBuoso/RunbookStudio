// Legacy unedited publications preserve the independent fixture's visible pixels, not its encoding.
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
