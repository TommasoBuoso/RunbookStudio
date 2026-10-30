//! The live microphone encoder profile, also exercised with synthetic samples (no device capture).
use std::path::Path;
use windows_capture::encoder::{
    AudioSettingsBuilder, AudioSettingsSubType, ContainerSettingsBuilder, VideoEncoder,
    VideoEncoderError, VideoSettingsBuilder, VideoSettingsSubType,
};

pub(crate) fn new(
    path: &Path,
    width: u32,
    height: u32,
    rate: u32,
    channels: u16,
) -> Result<VideoEncoder, VideoEncoderError> {
    VideoEncoder::new(
        // Match the video-only Sink Writer's 30 fps / 4 Mbit/s profile, not the SDK's HEVC default.
        VideoSettingsBuilder::new(width, height)
            .frame_rate(30)
            .bitrate(4_000_000)
            .sub_type(VideoSettingsSubType::H264),
        AudioSettingsBuilder::default()
            .sub_type(AudioSettingsSubType::AAC)
            .sample_rate(rate)
            .channel_count(u32::from(channels))
            .bit_per_sample(16),
        ContainerSettingsBuilder::default(),
        path,
    )
}
