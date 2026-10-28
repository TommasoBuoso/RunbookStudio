/// Nanosecond wall-clock intervals, mapped to a pause-free recording clock.
#[derive(Default)]
pub(crate) struct Timeline {
    pauses: Vec<(u64, Option<u64>)>,
    stopped: Option<u64>,
}

impl Timeline {
    pub fn pause(&mut self, at: u64) -> Result<(), String> {
        if self.stopped.is_some() || self.paused() {
            return Err("Recording is not running".into());
        }
        self.pauses.push((at, None));
        Ok(())
    }
    pub fn resume(&mut self, at: u64) -> Result<(), String> {
        if self.stopped.is_some() || !self.paused() {
            return Err("Recording is not paused".into());
        }
        self.pauses.last_mut().unwrap().1 = Some(at);
        Ok(())
    }
    pub fn paused(&self) -> bool {
        self.pauses.last().is_some_and(|p| p.1.is_none())
    }
    pub fn stop(&mut self, at: u64) {
        self.stopped = Some(at);
    }
    pub fn map(&self, at: u64) -> (u64, bool) {
        let time = self.stopped.map_or(at, |end| at.min(end));
        let mut removed = 0;
        let mut active = self.stopped.is_none_or(|end| at < end);
        for &(start, end) in &self.pauses {
            if time >= start {
                removed += time.min(end.unwrap_or(time)).saturating_sub(start);
                if end.is_none_or(|end| time < end) {
                    active = false;
                }
            }
        }
        (time.saturating_sub(removed), active)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn pause_removes_same_time_from_both_streams_including_delayed_samples() {
        let mut t = Timeline::default();
        t.pause(20).unwrap();
        assert_eq!(t.map(30), (20, false));
        t.resume(50).unwrap();
        t.pause(70).unwrap();
        t.resume(90).unwrap();
        assert_eq!(t.map(10), (10, true));
        assert_eq!(t.map(30), (20, false));
        assert_eq!(t.map(50), (20, true));
        assert_eq!(t.map(80), (40, false));
        assert_eq!(t.map(100), (50, true));
        t.stop(100);
        assert_eq!(t.map(120), (50, false));
    }
    #[test]
    fn transitions_are_checked() {
        let mut t = Timeline::default();
        assert!(t.resume(1).is_err());
        t.pause(2).unwrap();
        assert!(t.pause(3).is_err());
        t.resume(4).unwrap();
        t.stop(5);
        assert!(t.pause(6).is_err());
    }
}
