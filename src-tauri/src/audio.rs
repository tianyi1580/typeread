use std::collections::HashMap;
use std::fs;
use std::io::Cursor;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, AtomicU64, AtomicUsize, Ordering};
use std::sync::{mpsc, Arc, Mutex, RwLock};
use std::thread;
use std::time::Duration;

use anyhow::{anyhow, Context, Result};
use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use cpal::{BufferSize, FromSample, SampleFormat, SizedSample, Stream, StreamConfig, SupportedBufferSize};

const RING_SIZE: usize = 64;
const RING_MASK: usize = RING_SIZE - 1;
const MAX_VOICES: usize = 32;
const DEVICE_POLL_INTERVAL: Duration = Duration::from_secs(5);
const IDLE_SUSPEND_DURATION: Duration = Duration::from_secs(60);
const RETRY_INITIAL_DELAY: Duration = Duration::from_millis(500);
const RETRY_MAX_DELAY: Duration = Duration::from_secs(2);
const START_FADE_SAMPLES: u8 = 6;
const START_FADE_THRESHOLD: f32 = 0.003;

#[derive(Clone, Copy, Debug)]
struct SliceRange {
    start: u32,
    len: u32,
}

struct SoundBank {
    gen: u64,
    samples: Vec<f32>,
}

struct KeyLookup {
    gen: u64,
    total_frames: u32,
    keys: Option<HashMap<String, SliceRange>>,
    fallback: SliceRange,
}

#[derive(Clone)]
enum ActiveSource {
    Pack {
        samples: Vec<f32>,
        sample_rate: u32,
        keys: HashMap<String, [f64; 2]>,
    },
    Custom {
        samples: Vec<f32>,
        sample_rate: u32,
    },
}

struct TriggerSlot {
    seq: AtomicUsize,
    start: AtomicU32,
    len: AtomicU32,
    rate_bits: AtomicU32,
    gen: AtomicU64,
}

impl TriggerSlot {
    fn new(index: usize) -> Self {
        Self {
            seq: AtomicUsize::new(index),
            start: AtomicU32::new(0),
            len: AtomicU32::new(0),
            rate_bits: AtomicU32::new(1.0_f32.to_bits()),
            gen: AtomicU64::new(0),
        }
    }
}

/// Vyukov bounded lock-free MPSC trigger ring shared between Tauri IPC and the real-time audio thread.
struct TriggerRing {
    slots: [TriggerSlot; RING_SIZE],
    write_pos: AtomicUsize,
    read_pos: AtomicUsize,
}

impl TriggerRing {
    fn new() -> Self {
        Self {
            slots: std::array::from_fn(TriggerSlot::new),
            write_pos: AtomicUsize::new(0),
            read_pos: AtomicUsize::new(0),
        }
    }

    fn push(&self, start: u32, len: u32, rate: f32, gen: u64) -> bool {
        let mut pos = self.write_pos.load(Ordering::Relaxed);
        loop {
            let slot = &self.slots[pos & RING_MASK];
            let seq = slot.seq.load(Ordering::Acquire);
            let diff = seq.wrapping_sub(pos) as isize;
            if diff == 0 {
                match self.write_pos.compare_exchange_weak(
                    pos,
                    pos.wrapping_add(1),
                    Ordering::Relaxed,
                    Ordering::Relaxed,
                ) {
                    Ok(_) => {
                        slot.start.store(start, Ordering::Relaxed);
                        slot.len.store(len, Ordering::Relaxed);
                        slot.rate_bits.store(rate.to_bits(), Ordering::Relaxed);
                        slot.gen.store(gen, Ordering::Relaxed);
                        slot.seq.store(pos.wrapping_add(1), Ordering::Release);
                        return true;
                    }
                    Err(next) => pos = next,
                }
            } else if diff < 0 {
                return false;
            } else {
                pos = self.write_pos.load(Ordering::Relaxed);
            }
        }
    }

    /// Single-consumer peek: inspects the head trigger without consuming it.
    fn peek(&self) -> Option<(u32, u32, f32, u64)> {
        let pos = self.read_pos.load(Ordering::Relaxed);
        let slot = &self.slots[pos & RING_MASK];
        let seq = slot.seq.load(Ordering::Acquire);
        let diff = seq.wrapping_sub(pos.wrapping_add(1)) as isize;
        if diff != 0 {
            return None;
        }
        let start = slot.start.load(Ordering::Relaxed);
        let len = slot.len.load(Ordering::Relaxed);
        let rate = f32::from_bits(slot.rate_bits.load(Ordering::Relaxed));
        let gen = slot.gen.load(Ordering::Relaxed);
        Some((start, len, rate, gen))
    }

    /// Single-consumer consume: must only be called immediately after a successful `peek()`.
    fn advance_read(&self) {
        let pos = self.read_pos.load(Ordering::Relaxed);
        let slot = &self.slots[pos & RING_MASK];
        self.read_pos.store(pos.wrapping_add(1), Ordering::Relaxed);
        slot.seq.store(pos.wrapping_add(RING_SIZE), Ordering::Release);
    }

    fn pop(&self) -> Option<(u32, u32, f32, u64)> {
        let item = self.peek()?;
        self.advance_read();
        Some(item)
    }

    /// Single-consumer drain: must only be called when no audio callback is running.
    fn clear(&self) {
        while self.pop().is_some() {}
    }
}

#[derive(Clone, Copy, Default)]
struct Voice {
    active: bool,
    pos: f64,
    end: f64,
    end_idx: usize,
    rate: f64,
    age: u64,
    fade_in_pos: u8,
    fade_in_len: u8,
}

struct MixerState {
    voices: [Voice; MAX_VOICES],
    active_count: usize,
    voice_seq: u64,
    bank: Option<Arc<SoundBank>>,
}

impl MixerState {
    fn new(bank: Option<Arc<SoundBank>>) -> Self {
        Self {
            voices: [Voice::default(); MAX_VOICES],
            active_count: 0,
            voice_seq: 0,
            bank,
        }
    }

    fn reset_voices(&mut self) {
        for v in &mut self.voices {
            v.active = false;
        }
        self.active_count = 0;
    }

    fn spawn_voice(&mut self, start: u32, len: u32, rate: f32) {
        let Some(bank) = &self.bank else {
            return;
        };
        let total = bank.samples.len() as u32;
        if start >= total || len == 0 {
            return;
        }
        let clamped_end = start.saturating_add(len).min(total);
        if clamped_end <= start {
            return;
        }

        // Pick an inactive voice slot, or steal the oldest active voice.
        let mut chosen = 0usize;
        let mut oldest_age = u64::MAX;
        let mut found_free = false;
        for (i, v) in self.voices.iter().enumerate() {
            if !v.active {
                chosen = i;
                found_free = true;
                break;
            }
            if v.age < oldest_age {
                oldest_age = v.age;
                chosen = i;
            }
        }
        if found_free {
            self.active_count += 1;
        }
        let first_amp = bank.samples[start as usize].abs();
        let fade_in_len = if first_amp > START_FADE_THRESHOLD {
            START_FADE_SAMPLES
        } else {
            0
        };
        self.voice_seq = self.voice_seq.wrapping_add(1);
        self.voices[chosen] = Voice {
            active: true,
            pos: start as f64,
            end: clamped_end as f64,
            end_idx: clamped_end as usize,
            rate: (rate as f64).clamp(0.5, 2.0),
            age: self.voice_seq,
            fade_in_pos: 0,
            fade_in_len,
        };
    }

    #[inline]
    fn has_active_voices(&self) -> bool {
        self.active_count > 0
    }

    #[inline]
    fn next_sample(&mut self) -> f32 {
        let Some(bank) = &self.bank else {
            self.active_count = 0;
            return 0.0;
        };
        let samples = &bank.samples;
        let len = samples.len();
        if len == 0 || self.active_count == 0 {
            self.active_count = 0;
            return 0.0;
        }
        let mut mix = 0.0_f32;
        let mut remaining_active = 0usize;
        for v in &mut self.voices {
            if !v.active {
                continue;
            }
            let idx = v.pos as usize;
            if v.pos >= v.end || idx >= len {
                v.active = false;
                continue;
            }
            let frac = (v.pos - idx as f64) as f32;
            let s0 = samples[idx];
            let s1 = if idx + 1 < v.end_idx && idx + 1 < len {
                samples[idx + 1]
            } else {
                0.0
            };
            let mut val = s0 + (s1 - s0) * frac;

            // Optional ~0.12 ms anti-click micro-ramp only when a slice starts off zero.
            if v.fade_in_pos < v.fade_in_len {
                val *= v.fade_in_pos as f32 / v.fade_in_len as f32;
                v.fade_in_pos += 1;
            }

            // Gentle 12-sample (~0.25 ms) end taper to prevent slice-end clicks.
            let remaining = v.end - v.pos;
            if remaining < 12.0 {
                val *= (remaining / 12.0).max(0.0) as f32;
            }

            mix += val;
            v.pos += v.rate;
            if v.pos >= v.end {
                v.active = false;
            } else {
                remaining_active += 1;
            }
        }
        self.active_count = remaining_active;
        // Soft-knee limiter above 0.85 to reduce clipping on fast polyphonic rolls.
        let abs_mix = mix.abs();
        let limited = if abs_mix > 0.85 {
            let excess = abs_mix - 0.85;
            mix.signum() * (0.85 + 0.15 * (excess / (0.15 + excess)))
        } else {
            mix
        };
        limited.clamp(-1.0, 1.0)
    }
}

enum ManagerCmd {
    LoadPack {
        pack_id: String,
        resource_dir: Option<PathBuf>,
        reply: mpsc::SyncSender<Result<StreamInfo, String>>,
    },
    LoadCustom {
        samples: Vec<f32>,
        sample_rate: u32,
        reply: mpsc::SyncSender<Result<StreamInfo, String>>,
    },
    Stop {
        reply: mpsc::SyncSender<()>,
    },
    Wake(Option<String>),
    StreamError(u64),
    Shutdown,
}

#[derive(Clone, Debug)]
pub struct StreamInfo {
    pub sample_rate: u32,
    #[allow(dead_code)]
    pub buffer_frames: Option<u32>,
    pub device_name: String,
}

struct NativeAudioInner {
    cmd_tx: mpsc::Sender<ManagerCmd>,
    ring: Arc<TriggerRing>,
    lookup: Arc<RwLock<Option<Arc<KeyLookup>>>>,
    last_trigger_ms: Arc<AtomicU64>,
    stream_suspended: Arc<std::sync::atomic::AtomicBool>,
}

impl Drop for NativeAudioInner {
    fn drop(&mut self) {
        if let Ok(mut guard) = self.lookup.write() {
            *guard = None;
        }
        let _ = self.cmd_tx.send(ManagerCmd::Shutdown);
    }
}

/// Low-latency native keyboard sound engine backed by `cpal`.
#[derive(Clone)]
pub struct NativeAudioEngine {
    inner: Arc<NativeAudioInner>,
}

impl NativeAudioEngine {
    pub fn new() -> Self {
        let (cmd_tx, cmd_rx) = mpsc::channel::<ManagerCmd>();
        let ring = Arc::new(TriggerRing::new());
        let lookup: Arc<RwLock<Option<Arc<KeyLookup>>>> = Arc::new(RwLock::new(None));
        let last_trigger_ms = Arc::new(AtomicU64::new(current_epoch_ms()));
        let stream_suspended = Arc::new(std::sync::atomic::AtomicBool::new(false));

        let ring_clone = Arc::clone(&ring);
        let lookup_clone = Arc::clone(&lookup);
        let last_trigger_clone = Arc::clone(&last_trigger_ms);
        let suspended_clone = Arc::clone(&stream_suspended);
        let error_tx = cmd_tx.clone();

        let _ = thread::Builder::new()
            .name("typeread-audio".to_string())
            .spawn(move || {
                run_audio_manager(
                    cmd_rx,
                    error_tx,
                    ring_clone,
                    lookup_clone,
                    last_trigger_clone,
                    suspended_clone,
                );
            });

        Self {
            inner: Arc::new(NativeAudioInner {
                cmd_tx,
                ring,
                lookup,
                last_trigger_ms,
                stream_suspended,
            }),
        }
    }

    pub fn enqueue_prepare_pack(
        &self,
        pack_id: String,
        resource_dir: Option<PathBuf>,
    ) -> Result<mpsc::Receiver<Result<StreamInfo, String>>, String> {
        if !is_valid_pack_id(&pack_id) {
            return Err("Invalid sound pack identifier.".to_string());
        }
        let (tx, rx) = mpsc::sync_channel(1);
        self.inner
            .cmd_tx
            .send(ManagerCmd::LoadPack {
                pack_id,
                resource_dir,
                reply: tx,
            })
            .map_err(|_| "Audio manager thread is unavailable.".to_string())?;
        Ok(rx)
    }

    pub fn enqueue_load_custom(
        &self,
        samples: Vec<f32>,
        sample_rate: u32,
    ) -> Result<mpsc::Receiver<Result<StreamInfo, String>>, String> {
        if samples.is_empty() || !(8_000..=384_000).contains(&sample_rate) {
            return Err("Custom sound clip is empty or has an unsupported sample rate.".to_string());
        }
        let (tx, rx) = mpsc::sync_channel(1);
        self.inner
            .cmd_tx
            .send(ManagerCmd::LoadCustom {
                samples,
                sample_rate,
                reply: tx,
            })
            .map_err(|_| "Audio manager thread is unavailable.".to_string())?;
        Ok(rx)
    }

    pub fn enqueue_stop(&self) -> Option<mpsc::Receiver<()>> {
        if let Ok(mut guard) = self.inner.lookup.write() {
            *guard = None;
        }
        let (tx, rx) = mpsc::sync_channel(1);
        self.inner.cmd_tx.send(ManagerCmd::Stop { reply: tx }).ok()?;
        Some(rx)
    }

    /// Pre-warms the native audio stream if it was suspended while idle.
    pub fn wake(&self) {
        if self.inner.stream_suspended.load(Ordering::Acquire) {
            let _ = self.inner.cmd_tx.send(ManagerCmd::Wake(None));
        }
    }

    /// Lock-free hot path invoked on every keydown.
    pub fn play(&self, code: &str) -> bool {
        self.inner
            .last_trigger_ms
            .store(current_epoch_ms(), Ordering::Relaxed);
        if self.inner.stream_suspended.load(Ordering::Acquire) {
            return self
                .inner
                .cmd_tx
                .send(ManagerCmd::Wake(Some(code.to_string())))
                .is_ok();
        }
        let Ok(guard) = self.inner.lookup.read() else {
            return false;
        };
        let Some(lookup) = guard.as_ref() else {
            return false;
        };
        let (slice, rate) = if let Some(keys) = &lookup.keys {
            let range = keys.get(code).copied().unwrap_or(lookup.fallback);
            (range, 1.0_f32)
        } else {
            let range = SliceRange {
                start: 0,
                len: lookup.total_frames,
            };
            (range, compute_custom_pitch_rate(code))
        };
        self.inner
            .ring
            .push(slice.start, slice.len, rate, lookup.gen)
    }
}

struct ActiveStream {
    id: u64,
    _stream: Stream,
    info: StreamInfo,
    pending_bank: Arc<Mutex<Option<Option<Arc<SoundBank>>>>>,
    reclaim_rx: mpsc::Receiver<Arc<SoundBank>>,
}

fn current_epoch_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn run_audio_manager(
    cmd_rx: mpsc::Receiver<ManagerCmd>,
    error_tx: mpsc::Sender<ManagerCmd>,
    ring: Arc<TriggerRing>,
    lookup: Arc<RwLock<Option<Arc<KeyLookup>>>>,
    last_trigger_ms: Arc<AtomicU64>,
    stream_suspended: Arc<std::sync::atomic::AtomicBool>,
) {
    let mut active_stream: Option<ActiveStream> = None;
    let mut active_source: Option<ActiveSource> = None;
    let mut bank_gen: u64 = 0;
    let mut next_stream_id: u64 = 0;
    let mut retry_delay = RETRY_INITIAL_DELAY;

    loop {
        // When a stream is running, poll periodically to reclaim dropped banks, follow
        // default audio output device / sample-rate switches, and auto-suspend after idle.
        // When a sound is active but stream recovery failed transiently, retry with backoff.
        let msg = if active_stream.is_some() {
            match cmd_rx.recv_timeout(DEVICE_POLL_INTERVAL) {
                Ok(cmd) => Some(cmd),
                Err(mpsc::RecvTimeoutError::Timeout) => {
                    let idle_ms = current_epoch_ms()
                        .saturating_sub(last_trigger_ms.load(Ordering::Relaxed));
                    if idle_ms >= IDLE_SUSPEND_DURATION.as_millis() as u64 {
                        // Release the OS audio stream & Bluetooth profile while idle.
                        active_stream = None;
                        stream_suspended.store(true, Ordering::Release);
                    } else if let Some(stream) = &active_stream {
                        while stream.reclaim_rx.try_recv().is_ok() {}
                        if default_device_changed(&stream.info.device_name, stream.info.sample_rate) {
                            if let Some(source) = active_source.clone() {
                                if rebuild_and_install(
                                    &mut active_stream,
                                    &source,
                                    &mut bank_gen,
                                    &mut next_stream_id,
                                    &ring,
                                    &lookup,
                                    &error_tx,
                                )
                                .is_ok()
                                {
                                    retry_delay = RETRY_INITIAL_DELAY;
                                }
                            }
                        }
                    }
                    None
                }
                Err(mpsc::RecvTimeoutError::Disconnected) => break,
            }
        } else if active_source.is_some() && !stream_suspended.load(Ordering::Acquire) {
            match cmd_rx.recv_timeout(retry_delay) {
                Ok(cmd) => Some(cmd),
                Err(mpsc::RecvTimeoutError::Timeout) => {
                    if let Some(source) = active_source.clone() {
                        if rebuild_and_install(
                            &mut active_stream,
                            &source,
                            &mut bank_gen,
                            &mut next_stream_id,
                            &ring,
                            &lookup,
                            &error_tx,
                        )
                        .is_ok()
                        {
                            retry_delay = RETRY_INITIAL_DELAY;
                        } else {
                            retry_delay = (retry_delay * 2).min(RETRY_MAX_DELAY);
                        }
                    }
                    None
                }
                Err(mpsc::RecvTimeoutError::Disconnected) => break,
            }
        } else {
            match cmd_rx.recv() {
                Ok(cmd) => Some(cmd),
                Err(_) => break,
            }
        };

        let Some(cmd) = msg else {
            continue;
        };

        match cmd {
            ManagerCmd::LoadPack {
                pack_id,
                resource_dir,
                reply,
            } => {
                let res = load_pack_source(&pack_id, resource_dir.as_deref()).and_then(|source| {
                    let info = ensure_stream_and_install(
                        &mut active_stream,
                        &source,
                        &mut bank_gen,
                        &mut next_stream_id,
                        &ring,
                        &lookup,
                        &error_tx,
                    )?;
                    active_source = Some(source);
                    last_trigger_ms.store(current_epoch_ms(), Ordering::Relaxed);
                    stream_suspended.store(false, Ordering::Release);
                    retry_delay = RETRY_INITIAL_DELAY;
                    Ok(info)
                });
                let _ = reply.send(res.map_err(|e| e.to_string()));
            }
            ManagerCmd::LoadCustom {
                samples,
                sample_rate,
                reply,
            } => {
                let source = ActiveSource::Custom {
                    samples,
                    sample_rate,
                };
                let res = ensure_stream_and_install(
                    &mut active_stream,
                    &source,
                    &mut bank_gen,
                    &mut next_stream_id,
                    &ring,
                    &lookup,
                    &error_tx,
                );
                if res.is_ok() {
                    active_source = Some(source);
                    last_trigger_ms.store(current_epoch_ms(), Ordering::Relaxed);
                    stream_suspended.store(false, Ordering::Release);
                    retry_delay = RETRY_INITIAL_DELAY;
                }
                let _ = reply.send(res.map_err(|e| e.to_string()));
            }
            ManagerCmd::Stop { reply } => {
                if let Ok(mut guard) = lookup.write() {
                    *guard = None;
                }
                active_source = None;
                active_stream = None;
                stream_suspended.store(false, Ordering::Release);
                ring.clear();
                retry_delay = RETRY_INITIAL_DELAY;
                let _ = reply.send(());
            }
            ManagerCmd::Wake(pending_code) => {
                if active_stream.is_none() {
                    if let Some(source) = active_source.clone() {
                        stream_suspended.store(false, Ordering::Release);
                        last_trigger_ms.store(current_epoch_ms(), Ordering::Relaxed);
                        if ensure_stream_and_install(
                            &mut active_stream,
                            &source,
                            &mut bank_gen,
                            &mut next_stream_id,
                            &ring,
                            &lookup,
                            &error_tx,
                        )
                        .is_ok()
                        {
                            retry_delay = RETRY_INITIAL_DELAY;
                        }
                    }
                }
                if let Some(code) = pending_code {
                    if let Ok(guard) = lookup.read() {
                        if let Some(tbl) = guard.as_ref() {
                            let (slice, rate) = if let Some(keys) = &tbl.keys {
                                let range = keys.get(&code).copied().unwrap_or(tbl.fallback);
                                (range, 1.0_f32)
                            } else {
                                let range = SliceRange {
                                    start: 0,
                                    len: tbl.total_frames,
                                };
                                (range, compute_custom_pitch_rate(&code))
                            };
                            ring.push(slice.start, slice.len, rate, tbl.gen);
                        }
                    }
                }
            }
            ManagerCmd::StreamError(stream_id) => {
                // Ignore stale errors emitted by a stream we already tore down and replaced.
                if active_stream.as_ref().map(|s| s.id) != Some(stream_id) {
                    continue;
                }
                if let Some(source) = active_source.clone() {
                    let _ = rebuild_and_install(
                        &mut active_stream,
                        &source,
                        &mut bank_gen,
                        &mut next_stream_id,
                        &ring,
                        &lookup,
                        &error_tx,
                    );
                    retry_delay = RETRY_INITIAL_DELAY;
                } else {
                    if let Ok(mut guard) = lookup.write() {
                        *guard = None;
                    }
                    active_stream = None;
                    ring.clear();
                }
            }
            ManagerCmd::Shutdown => {
                if let Ok(mut guard) = lookup.write() {
                    *guard = None;
                }
                drop(active_stream);
                ring.clear();
                break;
            }
        }
    }
}

fn default_device_changed(current_name: &str, current_rate: u32) -> bool {
    let host = cpal::default_host();
    let Some(dev) = host.default_output_device() else {
        return false;
    };
    if let Ok(name) = dev.name() {
        if name != current_name {
            return true;
        }
    }
    if let Ok(cfg) = dev.default_output_config() {
        if cfg.sample_rate().0 != current_rate {
            return true;
        }
    }
    false
}

fn ensure_stream_and_install(
    active_stream: &mut Option<ActiveStream>,
    source: &ActiveSource,
    bank_gen: &mut u64,
    next_stream_id: &mut u64,
    ring: &Arc<TriggerRing>,
    lookup: &Arc<RwLock<Option<Arc<KeyLookup>>>>,
    error_tx: &mpsc::Sender<ManagerCmd>,
) -> Result<StreamInfo> {
    let need_rebuild = match active_stream {
        Some(stream) => default_device_changed(&stream.info.device_name, stream.info.sample_rate),
        None => true,
    };
    if need_rebuild {
        return rebuild_and_install(
            active_stream,
            source,
            bank_gen,
            next_stream_id,
            ring,
            lookup,
            error_tx,
        );
    }

    let stream = active_stream.as_ref().expect("stream checked above");
    while stream.reclaim_rx.try_recv().is_ok() {}
    install_source_into_stream(stream, source, bank_gen, lookup);
    Ok(stream.info.clone())
}

fn rebuild_and_install(
    active_stream: &mut Option<ActiveStream>,
    source: &ActiveSource,
    bank_gen: &mut u64,
    next_stream_id: &mut u64,
    ring: &Arc<TriggerRing>,
    lookup: &Arc<RwLock<Option<Arc<KeyLookup>>>>,
    error_tx: &mpsc::Sender<ManagerCmd>,
) -> Result<StreamInfo> {
    // Disarm triggers and drop the old stream cleanly before opening the new one.
    if let Ok(mut guard) = lookup.write() {
        *guard = None;
    }
    *active_stream = None;
    ring.clear();

    *bank_gen = bank_gen.wrapping_add(1).max(1);
    let gen = *bank_gen;
    *next_stream_id = next_stream_id.wrapping_add(1);
    let stream_id = *next_stream_id;

    let (new_stream, key_lookup) =
        open_low_latency_stream(stream_id, source, gen, Arc::clone(ring), error_tx.clone())?;
    let info = new_stream.info.clone();
    *active_stream = Some(new_stream);
    // Expose lookup only after the stream is already running with `bank` pre-installed.
    if let Ok(mut guard) = lookup.write() {
        *guard = Some(key_lookup);
    }
    Ok(info)
}

fn install_source_into_stream(
    stream: &ActiveStream,
    source: &ActiveSource,
    bank_gen: &mut u64,
    lookup: &Arc<RwLock<Option<Arc<KeyLookup>>>>,
) {
    *bank_gen = bank_gen.wrapping_add(1).max(1);
    let gen = *bank_gen;
    let dst_rate = stream.info.sample_rate;

    let (bank, key_lookup) = build_bank_and_lookup(source, dst_rate, gen);

    if let Ok(mut pending) = stream.pending_bank.lock() {
        *pending = Some(Some(bank));
    }
    if let Ok(mut guard) = lookup.write() {
        *guard = Some(key_lookup);
    }
}

fn build_bank_and_lookup(
    source: &ActiveSource,
    dst_rate: u32,
    gen: u64,
) -> (Arc<SoundBank>, Arc<KeyLookup>) {
    match source {
        ActiveSource::Pack {
            samples,
            sample_rate,
            keys,
        } => {
            let resampled = resample_cubic(samples, *sample_rate, dst_rate);
            let total_frames = resampled.len() as u32;
            let mut mapped = HashMap::with_capacity(keys.len());
            for (code, [start_sec, dur_sec]) in keys {
                if !start_sec.is_finite() || !dur_sec.is_finite() || *dur_sec <= 0.0 {
                    continue;
                }
                let start = ((start_sec * dst_rate as f64).round().max(0.0) as u32).min(total_frames);
                let len = ((dur_sec * dst_rate as f64).round().max(1.0) as u32)
                    .min(total_frames.saturating_sub(start));
                if len > 0 {
                    mapped.insert(code.clone(), SliceRange { start, len });
                }
            }
            let fallback = mapped
                .get("KeyA")
                .copied()
                .or_else(|| mapped.values().next().copied())
                .unwrap_or(SliceRange {
                    start: 0,
                    len: total_frames,
                });
            let bank = Arc::new(SoundBank {
                gen,
                samples: resampled,
            });
            let key_lookup = Arc::new(KeyLookup {
                gen,
                total_frames,
                keys: Some(mapped),
                fallback,
            });
            (bank, key_lookup)
        }
        ActiveSource::Custom {
            samples,
            sample_rate,
        } => {
            let resampled = resample_cubic(samples, *sample_rate, dst_rate);
            let total_frames = resampled.len() as u32;
            let bank = Arc::new(SoundBank {
                gen,
                samples: resampled,
            });
            let key_lookup = Arc::new(KeyLookup {
                gen,
                total_frames,
                keys: None,
                fallback: SliceRange {
                    start: 0,
                    len: total_frames,
                },
            });
            (bank, key_lookup)
        }
    }
}

/// Target ~1.33 ms audio period scaled cleanly for 44.1/48 kHz, 88.2/96 kHz, and 176.4/192 kHz devices.
fn preferred_buffer_frames(sample_rate: u32) -> [u32; 2] {
    if sample_rate <= 48_000 {
        [64, 128]
    } else if sample_rate <= 96_000 {
        [128, 256]
    } else {
        [256, 512]
    }
}

struct StreamCallbackCtx {
    channels: usize,
    initial_bank: Arc<SoundBank>,
    ring: Arc<TriggerRing>,
    pending_bank: Arc<Mutex<Option<Option<Arc<SoundBank>>>>>,
    reclaim_tx: mpsc::SyncSender<Arc<SoundBank>>,
    stream_id: u64,
    error_tx: mpsc::Sender<ManagerCmd>,
}

fn build_stream_for_sample<T>(
    device: &cpal::Device,
    cfg: &StreamConfig,
    ctx: StreamCallbackCtx,
) -> std::result::Result<Stream, cpal::BuildStreamError>
where
    T: SizedSample + FromSample<f32>,
{
    let StreamCallbackCtx {
        channels,
        initial_bank,
        ring,
        pending_bank,
        reclaim_tx,
        stream_id,
        error_tx,
    } = ctx;
    let mut mixer = MixerState::new(Some(initial_bank));
    device.build_output_stream(
        cfg,
        move |data: &mut [T], _| {
            render_block(&mut mixer, &ring, &pending_bank, &reclaim_tx, channels, data);
        },
        move |err: cpal::StreamError| {
            eprintln!("Native audio stream error: {err}");
            let _ = error_tx.send(ManagerCmd::StreamError(stream_id));
        },
        None,
    )
}

fn open_low_latency_stream(
    stream_id: u64,
    source: &ActiveSource,
    gen: u64,
    ring: Arc<TriggerRing>,
    error_tx: mpsc::Sender<ManagerCmd>,
) -> Result<(ActiveStream, Arc<KeyLookup>)> {
    let host = cpal::default_host();
    let device = host
        .default_output_device()
        .ok_or_else(|| anyhow!("No audio output device available."))?;
    let device_name = device.name().unwrap_or_else(|_| "Default Output".to_string());
    let supported = device
        .default_output_config()
        .context("Failed to query default audio output config.")?;

    let sample_format = supported.sample_format();
    let base_config: StreamConfig = supported.clone().into();
    let sample_rate = base_config.sample_rate.0;
    let channels = base_config.channels as usize;

    // Resample and build the initial SoundBank before opening the stream so frame 0 is armed.
    let (initial_bank, key_lookup) = build_bank_and_lookup(source, sample_rate, gen);

    // Build candidate buffer sizes:
    // - On devices with a real hardware range (CoreAudio, ALSA, offloaded WASAPI), request ~1.33 ms,
    //   then ~2.67 ms, then Default.
    // - On Windows WASAPI software shared stack (`min == 0 && max == u32::MAX`), `BufferSize::Default`
    //   passes `hnsBufferDuration = 0`, which requests WASAPI's minimum glitch-free engine period.
    let mut candidates: Vec<(BufferSize, Option<u32>)> = Vec::new();
    match supported.buffer_size() {
        SupportedBufferSize::Range { min, max } if !(*min == 0 && *max == u32::MAX) => {
            for frames in preferred_buffer_frames(sample_rate) {
                let clamped = frames.clamp(*min, *max);
                if !candidates.iter().any(|(_, f)| *f == Some(clamped)) {
                    candidates.push((BufferSize::Fixed(clamped), Some(clamped)));
                }
            }
        }
        _ => {}
    }
    candidates.push((BufferSize::Default, None));

    let pending_bank: Arc<Mutex<Option<Option<Arc<SoundBank>>>>> = Arc::new(Mutex::new(None));
    let (reclaim_tx, reclaim_rx) = mpsc::sync_channel::<Arc<SoundBank>>(8);

    let mut last_err = None;
    for (buffer_size, chosen_frames) in candidates {
        let mut cfg = base_config.clone();
        cfg.buffer_size = buffer_size;

        let ctx = StreamCallbackCtx {
            channels,
            initial_bank: Arc::clone(&initial_bank),
            ring: Arc::clone(&ring),
            pending_bank: Arc::clone(&pending_bank),
            reclaim_tx: reclaim_tx.clone(),
            stream_id,
            error_tx: error_tx.clone(),
        };

        let built = match sample_format {
            SampleFormat::F32 => build_stream_for_sample::<f32>(&device, &cfg, ctx),
            SampleFormat::F64 => build_stream_for_sample::<f64>(&device, &cfg, ctx),
            SampleFormat::I16 => build_stream_for_sample::<i16>(&device, &cfg, ctx),
            SampleFormat::I32 => build_stream_for_sample::<i32>(&device, &cfg, ctx),
            SampleFormat::U16 => build_stream_for_sample::<u16>(&device, &cfg, ctx),
            SampleFormat::I8 => build_stream_for_sample::<i8>(&device, &cfg, ctx),
            SampleFormat::U8 => build_stream_for_sample::<u8>(&device, &cfg, ctx),
            SampleFormat::U32 => build_stream_for_sample::<u32>(&device, &cfg, ctx),
            SampleFormat::I64 => build_stream_for_sample::<i64>(&device, &cfg, ctx),
            SampleFormat::U64 => build_stream_for_sample::<u64>(&device, &cfg, ctx),
            other => return Err(anyhow!("Unsupported audio sample format: {other:?}")),
        };

        match built {
            Ok(stream) => {
                if let Err(err) = stream.play() {
                    last_err = Some(anyhow!("Failed to start audio stream: {err}"));
                    continue;
                }
                return Ok((
                    ActiveStream {
                        id: stream_id,
                        _stream: stream,
                        info: StreamInfo {
                            sample_rate,
                            buffer_frames: chosen_frames,
                            device_name,
                        },
                        pending_bank,
                        reclaim_rx,
                    },
                    key_lookup,
                ));
            }
            Err(err) => {
                last_err = Some(anyhow!("Failed to build audio stream: {err}"));
            }
        }
    }

    Err(last_err.unwrap_or_else(|| anyhow!("Failed to open audio output stream.")))
}

#[inline]
fn try_swap_pending_bank(
    mixer: &mut MixerState,
    pending_bank: &Mutex<Option<Option<Arc<SoundBank>>>>,
    reclaim_tx: &mpsc::SyncSender<Arc<SoundBank>>,
) -> bool {
    if let Ok(mut guard) = pending_bank.try_lock() {
        if let Some(next_bank) = guard.take() {
            let old = std::mem::replace(&mut mixer.bank, next_bank);
            mixer.reset_voices();
            if let Some(old_bank) = old {
                // Send old Arc back to manager thread so deallocation doesn't happen on RT thread.
                let _ = reclaim_tx.try_send(old_bank);
            }
            return true;
        }
    }
    false
}

#[inline]
fn render_block<T>(
    mixer: &mut MixerState,
    ring: &TriggerRing,
    pending_bank: &Mutex<Option<Option<Arc<SoundBank>>>>,
    reclaim_tx: &mpsc::SyncSender<Arc<SoundBank>>,
    channels: usize,
    output: &mut [T],
) where
    T: SizedSample + FromSample<f32>,
{
    try_swap_pending_bank(mixer, pending_bank, reclaim_tx);

    let mut current_gen = mixer.bank.as_ref().map(|b| b.gen);
    while let Some((start, len, rate, gen)) = ring.peek() {
        if current_gen == Some(gen) {
            ring.advance_read();
            mixer.spawn_voice(start, len, rate);
        } else if current_gen.is_some_and(|cg| gen < cg) {
            // Discard stale trigger from a previously replaced sound bank.
            ring.advance_read();
        } else {
            // Trigger belongs to a newly installed bank; re-check pending_bank before deferring.
            if try_swap_pending_bank(mixer, pending_bank, reclaim_tx) {
                current_gen = mixer.bank.as_ref().map(|b| b.gen);
                continue;
            }
            // Manager thread is mid-swap; leave trigger queued for the next callback (~1.3 ms).
            break;
        }
    }

    if !mixer.has_active_voices() {
        output.fill(T::EQUILIBRIUM);
        return;
    }

    let ch = channels.max(1);
    for frame in output.chunks_mut(ch) {
        let sample = T::from_sample(mixer.next_sample());
        for out in frame.iter_mut() {
            *out = sample;
        }
    }
}

fn is_valid_pack_id(pack_id: &str) -> bool {
    !pack_id.is_empty()
        && pack_id.len() <= 64
        && pack_id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

fn resolve_pack_paths(pack_id: &str, resource_dir: Option<&Path>) -> Option<(PathBuf, PathBuf)> {
    let mut dirs: Vec<PathBuf> = Vec::new();
    if let Some(res) = resource_dir {
        dirs.push(res.join("keyboard-sounds"));
    }
    // Dev mode fallback: CARGO_MANIFEST_DIR is `src-tauri`, assets live in `../public/keyboard-sounds`.
    let manifest_public = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("..")
        .join("public")
        .join("keyboard-sounds");
    dirs.push(manifest_public);
    dirs.push(PathBuf::from("public").join("keyboard-sounds"));

    for dir in dirs {
        let wav = dir.join(format!("{pack_id}.wav"));
        let json = dir.join(format!("{pack_id}.json"));
        if wav.is_file() && json.is_file() {
            return Some((wav, json));
        }
    }
    None
}

fn load_pack_source(pack_id: &str, resource_dir: Option<&Path>) -> Result<ActiveSource> {
    let (wav_path, json_path) = resolve_pack_paths(pack_id, resource_dir)
        .ok_or_else(|| anyhow!("Bundled sound pack '{pack_id}' could not be found."))?;

    let wav_bytes = fs::read(&wav_path)
        .with_context(|| format!("Failed to read sound pack WAV: {}", wav_path.display()))?;
    let json_text = fs::read_to_string(&json_path)
        .with_context(|| format!("Failed to read sound pack index: {}", json_path.display()))?;

    let (samples, sample_rate) = decode_wav_mono(&wav_bytes)?;
    let keys: HashMap<String, [f64; 2]> =
        serde_json::from_str(&json_text).context("Invalid sound pack JSON index.")?;

    Ok(ActiveSource::Pack {
        samples,
        sample_rate,
        keys,
    })
}

pub(crate) fn decode_wav_mono(bytes: &[u8]) -> Result<(Vec<f32>, u32)> {
    let mut reader = hound::WavReader::new(Cursor::new(bytes))
        .context("Failed to parse WAV header.")?;
    let spec = reader.spec();
    let channels = (spec.channels as usize).max(1);
    let interleaved: Vec<f32> = match spec.sample_format {
        hound::SampleFormat::Float => reader
            .samples::<f32>()
            .map(|s| s.map(|v| if v.is_finite() { v } else { 0.0 }))
            .collect::<std::result::Result<Vec<_>, _>>()
            .context("Failed to read float WAV samples.")?,
        hound::SampleFormat::Int => {
            let max_val = ((1_i64 << (spec.bits_per_sample.saturating_sub(1))) as f32).max(1.0);
            reader
                .samples::<i32>()
                .map(|s| s.map(|v| v as f32 / max_val))
                .collect::<std::result::Result<Vec<_>, _>>()
                .context("Failed to read PCM WAV samples.")?
        }
    };

    if channels == 1 {
        return Ok((interleaved, spec.sample_rate));
    }

    let frames = interleaved.len() / channels;
    let mut mono = Vec::with_capacity(frames);
    let inv = 1.0 / channels as f32;
    for chunk in interleaved.chunks_exact(channels) {
        let sum: f32 = chunk.iter().copied().sum();
        mono.push(sum * inv);
    }
    Ok((mono, spec.sample_rate))
}

pub(crate) fn resample_cubic(samples: &[f32], src_rate: u32, dst_rate: u32) -> Vec<f32> {
    if samples.is_empty() || src_rate == 0 || dst_rate == 0 || src_rate == dst_rate {
        return samples
            .iter()
            .map(|&s| if s.is_finite() { s.clamp(-1.0, 1.0) } else { 0.0 })
            .collect();
    }
    let ratio = src_rate as f64 / dst_rate as f64;
    let out_len = ((samples.len() as f64) * (dst_rate as f64) / (src_rate as f64))
        .round()
        .max(1.0) as usize;
    let mut out = Vec::with_capacity(out_len);
    let last = samples.len() - 1;
    let sample_at = |i: usize| -> f32 {
        let v = samples[i.min(last)];
        if v.is_finite() {
            v
        } else {
            0.0
        }
    };
    for i in 0..out_len {
        let pos = i as f64 * ratio;
        let idx = (pos as usize).min(last);
        let t = (pos - idx as f64) as f32;
        let y0 = sample_at(idx.saturating_sub(1));
        let y1 = sample_at(idx);
        let y2 = sample_at(idx + 1);
        let y3 = sample_at(idx + 2);
        let t2 = t * t;
        let t3 = t2 * t;
        let val = 0.5
            * ((2.0 * y1)
                + (-y0 + y2) * t
                + (2.0 * y0 - 5.0 * y1 + 4.0 * y2 - y3) * t2
                + (-y0 + 3.0 * y1 - 3.0 * y2 + y3) * t3);
        out.push(val.clamp(-1.0, 1.0));
    }
    out
}

/// Deterministic per-key pitch variation matching the Web Audio custom-sound fallback.
pub(crate) fn compute_custom_pitch_rate(code: &str) -> f32 {
    let mut hash: u32 = 0;
    for unit in code.encode_utf16() {
        hash = hash.wrapping_mul(31).wrapping_add(unit as u32);
    }
    let wide = matches!(code, "Space" | "Enter" | "Backspace");
    let base = if wide { 0.94_f32 } else { 1.0_f32 };
    base * (0.977 + (hash % 47) as f32 / 1000.0)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Instant;

    #[test]
    fn custom_pitch_rate_matches_js_formula() {
        let rate_a = compute_custom_pitch_rate("KeyA");
        // JS: "KeyA" -> (((75*31+101)*31+121)*31+65) = 2335202; 2335202 % 47 = 7 -> 0.984
        assert!((rate_a - 0.984).abs() < 1e-6, "got {rate_a}");
        let rate_space = compute_custom_pitch_rate("Space");
        assert!(rate_space < 0.97, "wide key should be pitched down: {rate_space}");
    }

    #[test]
    fn resample_cubic_preserves_duration_endpoints_and_sanitizes_non_finite() {
        let src: Vec<f32> = (0..441).map(|i| i as f32 / 440.0).collect();
        let dst = resample_cubic(&src, 44100, 48000);
        assert_eq!(dst.len(), 480);
        assert!((dst[0] - 0.0).abs() < 1e-5);
        assert!((dst[dst.len() - 1] - 1.0).abs() < 0.01);

        let dirty = vec![0.0, f32::NAN, f32::INFINITY, -f32::INFINITY, 0.5];
        let clean = resample_cubic(&dirty, 48000, 48000);
        assert!(clean.iter().all(|v| v.is_finite()));
        assert_eq!(clean, vec![0.0, 0.0, 0.0, 0.0, 0.5]);
    }

    #[test]
    fn trigger_ring_is_fifo_and_non_blocking_when_full() {
        let ring = TriggerRing::new();
        for i in 0..RING_SIZE as u32 {
            assert!(ring.push(i, 100, 1.0, 1));
        }
        assert!(!ring.push(999, 100, 1.0, 1));
        for i in 0..RING_SIZE as u32 {
            let (s, l, r, g) = ring.pop().expect("expected queued trigger");
            assert_eq!((s, l, g), (i, 100, 1));
            assert!((r - 1.0).abs() < 1e-6);
        }
        assert!(ring.pop().is_none());
    }

    #[test]
    fn mixer_renders_polyphonic_voices_clamps_and_fades_step_starts() {
        // Slice starting at 0.002 (below threshold) has zero start attenuation.
        let mut quiet_start = MixerState::new(Some(Arc::new(SoundBank {
            gen: 1,
            samples: vec![0.002; 64],
        })));
        quiet_start.spawn_voice(0, 64, 1.0);
        assert!((quiet_start.next_sample() - 0.002).abs() < 1e-6);

        // Slice starting at 0.8 (above threshold) gets a 6-sample anti-click fade-in, then clamps at 1.0.
        let mut mixer = MixerState::new(Some(Arc::new(SoundBank {
            gen: 1,
            samples: vec![0.8; 64],
        })));
        mixer.spawn_voice(0, 64, 1.0);
        mixer.spawn_voice(0, 64, 1.0);
        assert!(mixer.next_sample().abs() < 1e-6, "sample 0 of step-start should ramp from 0");
        for _ in 1..START_FADE_SAMPLES {
            let _ = mixer.next_sample();
        }
        // After 6-sample fade-in: 0.8 + 0.8 = 1.6 -> soft-limited above 0.85, strictly <= 1.0
        let peak = mixer.next_sample();
        assert!(peak > 0.95 && peak <= 1.0, "expected soft-limited peak in (0.95, 1.0], got {peak}");
    }

    #[test]
    fn render_block_defers_future_gen_and_discards_stale_gen() {
        let bank1 = Arc::new(SoundBank {
            gen: 1,
            samples: vec![0.002; 32],
        });
        let bank2 = Arc::new(SoundBank {
            gen: 2,
            samples: vec![0.0015; 32],
        });
        let mut mixer = MixerState::new(Some(bank1));
        let ring = TriggerRing::new();
        let pending: Mutex<Option<Option<Arc<SoundBank>>>> = Mutex::new(None);
        let (reclaim_tx, reclaim_rx) = mpsc::sync_channel(4);

        // Queue a trigger for gen=2 while pending_bank is still empty (simulating mid-swap contention).
        assert!(ring.push(0, 32, 1.0, 2));
        let mut out = [99.0_f32; 8];
        render_block(&mut mixer, &ring, &pending, &reclaim_tx, 2, &mut out);
        // Idle fast-path fills exact equilibrium (0.0) and preserves the gen=2 trigger in ring.
        assert!(out.iter().all(|&s| s == 0.0));
        assert!(ring.peek().is_some(), "future-gen trigger must not be dropped");

        // Now install bank2 into pending_bank; next render_block swaps bank2 and plays the queued trigger!
        *pending.lock().unwrap() = Some(Some(bank2));
        render_block(&mut mixer, &ring, &pending, &reclaim_tx, 2, &mut out);
        assert!((out[0] - 0.0015).abs() < 1e-6);
        assert!((out[1] - 0.0015).abs() < 1e-6);
        assert!(reclaim_rx.try_recv().is_ok(), "old bank should be sent to reclaim channel");

        // Stale trigger from gen=1 is discarded cleanly without spawning.
        assert!(ring.push(0, 32, 1.0, 1));
        let mut mixer2 = MixerState::new(Some(Arc::new(SoundBank {
            gen: 2,
            samples: vec![0.0015; 32],
        })));
        render_block(&mut mixer2, &ring, &pending, &reclaim_tx, 2, &mut out);
        assert!(out.iter().all(|&s| s == 0.0));
        assert!(ring.peek().is_none(), "stale trigger must be discarded");
    }

    #[test]
    fn bundled_packs_decode_and_have_fast_onset() {
        for pack in ["mchose-k99", "topre-purple-hybrid-pbt", "wallhack-k-001"] {
            let source = load_pack_source(pack, None)
                .unwrap_or_else(|e| panic!("failed to load bundled pack {pack}: {e}"));
            let ActiveSource::Pack {
                samples,
                sample_rate,
                keys,
            } = source
            else {
                unreachable!()
            };
            assert_eq!(sample_rate, 44100);
            assert!(keys.contains_key("KeyA"));
            assert!(keys.contains_key("Space"));

            // Verify every slice reaches 10% of its peak within 2.0 ms.
            for (code, [start_sec, dur_sec]) in &keys {
                let i0 = (*start_sec * sample_rate as f64).round() as usize;
                let i1 = ((*start_sec + *dur_sec) * sample_rate as f64)
                    .round()
                    .min(samples.len() as f64) as usize;
                let seg = &samples[i0..i1];
                let peak = seg.iter().fold(0.0_f32, |m, &x| m.max(x.abs()));
                assert!(peak > 0.01, "{pack}:{code} is unexpectedly silent");
                let first_10 = seg
                    .iter()
                    .position(|&x| x.abs() >= peak * 0.10)
                    .unwrap_or(seg.len());
                let onset_ms = first_10 as f64 / sample_rate as f64 * 1000.0;
                assert!(
                    onset_ms <= 2.0,
                    "{pack}:{code} onset latency {onset_ms:.2}ms exceeds 2.0ms budget"
                );
            }
        }
    }

    #[test]
    fn play_path_overhead_is_sub_millisecond() {
        let engine = NativeAudioEngine::new();
        let source = load_pack_source("mchose-k99", None).expect("load mchose-k99");
        let (_, lookup) = build_bank_and_lookup(&source, 48000, 1);
        *engine.inner.lookup.write().unwrap() = Some(lookup);

        let t0 = Instant::now();
        for _ in 0..32 {
            assert!(engine.play("KeyA"));
        }
        let elapsed_us = t0.elapsed().as_micros();
        assert!(
            elapsed_us < 1000,
            "32 lock-free play() calls took {elapsed_us}us (expected <1000us)"
        );
        engine.inner.ring.clear();
    }

    #[test]
    fn native_stream_opens_with_low_latency_buffer_when_device_exists() {
        let engine = NativeAudioEngine::new();
        // Use silent samples so the test exercises real hardware output without making noise.
        let rx = engine
            .enqueue_load_custom(vec![0.0_f32; 256], 48000)
            .expect("enqueue_load_custom");
        if let Ok(Ok(info)) = rx.recv() {
            assert!(info.sample_rate > 0);
            if let Some(frames) = info.buffer_frames {
                let max_expected = preferred_buffer_frames(info.sample_rate)[1];
                assert!(
                    frames <= max_expected,
                    "expected low-latency buffer <={max_expected} frames at {}Hz, got {frames}",
                    info.sample_rate
                );
            }
            assert!(engine.play("KeyA"));
            if let Some(stop_rx) = engine.enqueue_stop() {
                let _ = stop_rx.recv_timeout(Duration::from_secs(2));
            }
        }
    }
}
