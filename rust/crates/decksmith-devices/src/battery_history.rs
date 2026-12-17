//! Ultra-low-RAM fixed-capacity ring buffer for device battery sparklines and ETA estimates.

use std::collections::VecDeque;

use decksmith_protocol::{BatteryHistorySnapshot, BatterySample};

/// Maximum number of samples retained in memory per device (~4 KB).
pub const MAX_SAMPLES: usize = 256;
/// Minimum interval in seconds before recording an unchanged reading (5 minutes).
pub const DEDUP_INTERVAL_SECS: i64 = 300;
/// Maximum contiguous segment gap before resetting rate estimation (12 hours).
const MAX_SEGMENT_GAP_SECS: i64 = 12 * 3600;

/// Fixed-capacity ring buffer storing timestamped battery samples with
/// 5-minute / 1% deduplication and linear charge/discharge rate estimation.
#[derive(Debug, Clone, Default)]
pub struct BatteryHistory {
    samples: VecDeque<BatterySample>,
}

impl BatteryHistory {
    /// Creates an empty battery history buffer.
    pub fn new() -> Self {
        Self {
            samples: VecDeque::with_capacity(MAX_SAMPLES.min(32)),
        }
    }

    /// Returns the number of stored samples.
    pub fn len(&self) -> usize {
        self.samples.len()
    }

    /// Returns `true` if no samples have been recorded yet.
    pub fn is_empty(&self) -> bool {
        self.samples.is_empty()
    }

    /// Returns the most recently recorded sample, if any.
    pub fn latest(&self) -> Option<BatterySample> {
        self.samples.back().copied()
    }

    /// Clears all stored samples.
    pub fn clear(&mut self) {
        self.samples.clear();
    }

    /// Records a battery reading if valid and not deduplicated.
    ///
    /// A sample is accepted when the buffer is empty, the charging state changed,
    /// the percentage changed by at least 1%, or at least 5 minutes (`300s`) have
    /// elapsed since the previous point. Out-of-range percentages (`> 100`) and
    /// backwards timestamps are ignored.
    ///
    /// Returns `true` if the sample was appended.
    pub fn record(&mut self, ts: i64, pct: u8, charging: bool) -> bool {
        if pct > 100 {
            return false;
        }

        if let Some(last) = self.samples.back() {
            if ts < last.ts {
                return false;
            }
            let pct_changed = pct.abs_diff(last.pct) >= 1;
            let state_changed = last.charging != charging;
            let interval_elapsed = ts - last.ts >= DEDUP_INTERVAL_SECS;
            if !pct_changed && !state_changed && !interval_elapsed {
                return false;
            }
        }

        if self.samples.len() >= MAX_SAMPLES {
            self.samples.pop_front();
        }
        self.samples.push_back(BatterySample { ts, pct, charging });
        true
    }

    /// Produces a [`BatteryHistorySnapshot`] with all retained samples,
    /// linear percentage-per-hour rate, and estimated minutes to full/empty.
    pub fn snapshot(&self) -> BatteryHistorySnapshot {
        let samples: Vec<BatterySample> = self.samples.iter().copied().collect();
        if samples.len() < 2 {
            return BatteryHistorySnapshot {
                samples,
                rate_per_hour: None,
                estimated_minutes: None,
            };
        }

        let latest = samples[samples.len() - 1];
        let mut start = samples.len() - 1;
        while start > 0 && samples[start - 1].charging == latest.charging {
            let prev = samples[start - 1];
            let curr = samples[start];
            if curr.ts - prev.ts > MAX_SEGMENT_GAP_SECS {
                break;
            }
            // Stop on direction reversal indicating an unrecorded charge/discharge cycle.
            if !latest.charging && prev.pct < curr.pct {
                break;
            }
            if latest.charging && prev.pct > curr.pct {
                break;
            }
            start -= 1;
        }

        let anchor = samples[start];
        let elapsed_secs = latest.ts - anchor.ts;
        let delta = i32::from(latest.pct) - i32::from(anchor.pct);

        if elapsed_secs < DEDUP_INTERVAL_SECS || delta.abs() < 2 {
            return BatteryHistorySnapshot {
                samples,
                rate_per_hour: None,
                estimated_minutes: None,
            };
        }

        let hours = elapsed_secs as f64 / 3600.0;
        let rate_per_hour = ((f64::from(delta) / hours) * 10.0).round() / 10.0;

        let estimated_minutes = if latest.charging && rate_per_hour > 0.2 && latest.pct < 100 {
            let mins = ((f64::from(100 - latest.pct) / rate_per_hour) * 60.0)
                .round()
                .clamp(1.0, (24 * 60) as f64) as u32;
            Some(mins)
        } else if !latest.charging && rate_per_hour < -0.1 && latest.pct > 0 {
            let mins = ((f64::from(latest.pct) / -rate_per_hour) * 60.0)
                .round()
                .clamp(1.0, (60 * 24 * 60) as f64) as u32;
            Some(mins)
        } else {
            None
        };

        BatteryHistorySnapshot {
            samples,
            rate_per_hour: Some(rate_per_hour),
            estimated_minutes,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn deduplicates_within_five_minutes_unless_percent_or_state_changes() {
        let mut h = BatteryHistory::new();
        assert!(h.record(1_000, 80, false));
        // Same pct & charging within 5 minutes -> skipped
        assert!(!h.record(1_120, 80, false));
        // Percentage changed by 1% within 5 minutes -> recorded
        assert!(h.record(1_180, 79, false));
        // Charging state changed within 5 minutes -> recorded
        assert!(h.record(1_200, 79, true));
        // Unchanged reading after >= 5 minutes -> recorded
        assert!(h.record(1_500, 79, true));
        // Out-of-range percentage & backwards timestamp rejected
        assert!(!h.record(1_600, 101, true));
        assert!(!h.record(1_400, 80, true));

        assert_eq!(h.len(), 4);
    }

    #[test]
    fn enforces_256_sample_ring_buffer_cap() {
        let mut h = BatteryHistory::new();
        for i in 0..300 {
            let ts = i * 300;
            let pct = (i % 101) as u8;
            assert!(h.record(ts, pct, false));
        }
        assert_eq!(h.len(), MAX_SAMPLES);
        assert_eq!(h.snapshot().samples.first().unwrap().ts, 44 * 300);
        assert_eq!(h.latest().unwrap().ts, 299 * 300);
    }

    #[test]
    fn computes_discharge_and_charge_rates_and_etas() {
        let mut discharging = BatteryHistory::new();
        // Drop 10% over 1 hour => -10.0%/hr; at 50% remaining => 300 min ETA
        discharging.record(0, 60, false);
        discharging.record(1800, 55, false);
        discharging.record(3600, 50, false);

        let snap = discharging.snapshot();
        assert_eq!(snap.rate_per_hour, Some(-10.0));
        assert_eq!(snap.estimated_minutes, Some(300));

        // Transition into charging resets anchor to the charging segment
        discharging.record(3900, 50, true);
        discharging.record(4800, 65, true); // +15% in 15 min => +60.0%/hr; 35% left => 35 min ETA
        let chg_snap = discharging.snapshot();
        assert_eq!(chg_snap.rate_per_hour, Some(60.0));
        assert_eq!(chg_snap.estimated_minutes, Some(35));
    }
}
