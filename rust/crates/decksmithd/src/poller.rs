//! Ultra-low-overhead background polling coordinator for `decksmithd`.
//!
//! Sleeps on an OS condition variable (`Condvar`) paired with an `AtomicBool`
//! stop flag so idle CPU usage stays near 0%, `trigger_now()` nudges an
//! immediate poll, and `stop()` / `Drop` shut down cleanly in under a
//! millisecond instead of waiting for the full polling interval.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Condvar, Mutex};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

/// Minimum allowed poll interval to prevent accidental tight busy-loops.
const MIN_POLL_INTERVAL: Duration = Duration::from_millis(1);

struct GateState {
    trigger_seq: u64,
}

struct PollerShared {
    stop: AtomicBool,
    gate: Mutex<GateState>,
    wake: Condvar,
}

/// Lightweight background poller that executes a closure periodically and can
/// be nudged immediately or shut down without blocking.
pub struct BackgroundPoller {
    shared: Arc<PollerShared>,
    handle: Mutex<Option<JoinHandle<()>>>,
}

impl BackgroundPoller {
    /// Starts a dedicated background polling thread running `on_tick` every
    /// `interval` (or immediately when [`Self::trigger_now`] is called).
    pub fn start<F>(interval: Duration, on_tick: F) -> Self
    where
        F: Fn() + Send + 'static,
    {
        let interval = interval.max(MIN_POLL_INTERVAL);
        let shared = Arc::new(PollerShared {
            stop: AtomicBool::new(false),
            gate: Mutex::new(GateState { trigger_seq: 0 }),
            wake: Condvar::new(),
        });

        let worker_shared = Arc::clone(&shared);
        let handle = thread::Builder::new()
            .name("decksmithd-poller".to_string())
            .spawn(move || run_loop(&worker_shared, interval, on_tick))
            .ok();

        Self {
            shared,
            handle: Mutex::new(handle),
        }
    }

    /// Nudges the background thread to wake up immediately and run `on_tick`.
    /// Multiple rapid calls while a tick is already running coalesce cleanly.
    #[allow(dead_code)]
    pub fn trigger_now(&self) {
        if self.shared.stop.load(Ordering::Acquire) {
            return;
        }
        let mut guard = match self.shared.gate.lock() {
            Ok(g) => g,
            Err(poisoned) => poisoned.into_inner(),
        };
        guard.trigger_seq = guard.trigger_seq.wrapping_add(1);
        self.shared.wake.notify_all();
    }

    /// Signals the polling thread to exit immediately and joins it.
    /// Safe to call multiple times.
    pub fn stop(&self) {
        self.shared.stop.store(true, Ordering::Release);
        // Lock the gate before notifying so the worker cannot observe
        // `stop == false` and then enter `wait_timeout` after `notify_all()`.
        {
            let _guard = match self.shared.gate.lock() {
                Ok(g) => g,
                Err(poisoned) => poisoned.into_inner(),
            };
            self.shared.wake.notify_all();
        }

        let handle = {
            let mut slot = match self.handle.lock() {
                Ok(g) => g,
                Err(poisoned) => poisoned.into_inner(),
            };
            slot.take()
        };

        if let Some(handle) = handle {
            if handle.thread().id() != thread::current().id() {
                let _ = handle.join();
            }
        }
    }
}

impl Drop for BackgroundPoller {
    fn drop(&mut self) {
        self.stop();
    }
}

fn run_loop<F>(shared: &PollerShared, interval: Duration, on_tick: F)
where
    F: Fn(),
{
    let mut last_seq = 0u64;

    loop {
        if shared.stop.load(Ordering::Acquire) {
            break;
        }

        let mut guard = match shared.gate.lock() {
            Ok(g) => g,
            Err(poisoned) => poisoned.into_inner(),
        };

        if shared.stop.load(Ordering::Acquire) {
            break;
        }

        let deadline = Instant::now() + interval;
        while !shared.stop.load(Ordering::Acquire) && guard.trigger_seq == last_seq {
            let now = Instant::now();
            if now >= deadline {
                break;
            }
            let remaining = deadline.saturating_duration_since(now);
            let (next_guard, wait_result) = match shared.wake.wait_timeout(guard, remaining) {
                Ok(pair) => pair,
                Err(poisoned) => poisoned.into_inner(),
            };
            guard = next_guard;
            if wait_result.timed_out() {
                break;
            }
        }

        if shared.stop.load(Ordering::Acquire) {
            break;
        }

        last_seq = guard.trigger_seq;
        drop(guard);

        on_tick();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::AtomicUsize;
    use std::sync::mpsc;

    #[test]
    fn trigger_now_wakes_poller_immediately() {
        let (tx, rx) = mpsc::channel();
        let poller = BackgroundPoller::start(Duration::from_secs(300), move || {
            let _ = tx.send(Instant::now());
        });

        let started = Instant::now();
        poller.trigger_now();

        let fired_at = rx
            .recv_timeout(Duration::from_millis(200))
            .expect("poller should wake immediately on trigger_now()");
        assert!(
            fired_at.saturating_duration_since(started) < Duration::from_millis(200),
            "expected immediate wakeup"
        );

        poller.stop();
    }

    #[test]
    fn stop_shuts_down_in_under_50ms() {
        let ticks = Arc::new(AtomicUsize::new(0));
        let ticks_worker = Arc::clone(&ticks);

        let poller = BackgroundPoller::start(Duration::from_secs(300), move || {
            ticks_worker.fetch_add(1, Ordering::SeqCst);
        });

        // Allow the background thread to enter its idle condvar wait.
        thread::sleep(Duration::from_millis(10));

        let t0 = Instant::now();
        poller.stop();
        let elapsed = t0.elapsed();

        assert!(
            elapsed < Duration::from_millis(50),
            "expected sub-50ms clean shutdown, took {elapsed:?}"
        );
        assert_eq!(ticks.load(Ordering::SeqCst), 0);
    }

    #[test]
    fn periodic_ticks_fire_and_drop_stops_cleanly() {
        let (tx, rx) = mpsc::channel();
        let ticks = Arc::new(AtomicUsize::new(0));
        let ticks_worker = Arc::clone(&ticks);

        let poller = BackgroundPoller::start(Duration::from_millis(15), move || {
            let count = ticks_worker.fetch_add(1, Ordering::SeqCst) + 1;
            let _ = tx.send(count);
        });

        let first = rx
            .recv_timeout(Duration::from_millis(250))
            .expect("first periodic tick");
        let second = rx
            .recv_timeout(Duration::from_millis(250))
            .expect("second periodic tick");
        assert_eq!(first, 1);
        assert_eq!(second, 2);

        let drop_start = Instant::now();
        drop(poller);
        let drop_elapsed = drop_start.elapsed();
        assert!(
            drop_elapsed < Duration::from_millis(50),
            "expected sub-50ms teardown on Drop, took {drop_elapsed:?}"
        );
    }
}
