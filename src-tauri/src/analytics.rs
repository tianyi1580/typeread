use std::cmp::Ordering;
use std::collections::{HashMap, HashSet, VecDeque};

use crate::models::{
    ConfusionPair, DeepAnalytics, KeyAccuracy, KeystrokeEvent, SessionContext, TransitionGroups, TransitionStat,
    TypingSessionInput, WpmSample,
};

/// State accumulator for real-time typing analytics.
#[derive(Clone)]
pub struct LiveSessionAnalytics {
    typing_timestamps: Vec<i64>,
    correct_char_samples: Vec<(i64, String)>,
    credited_positions: HashSet<(i64, i64)>,
    confusions: HashMap<(String, String), i64>,
    transitions: HashMap<String, TransitionAccumulator>,
    last_correct_char: Option<(String, i64, Option<(i64, i64)>)>,
    total_events: usize,
    seen_accuracy_indices: HashSet<(i64, i64)>,
    accuracy_samples: Vec<(i64, bool)>,
    key_stats: HashMap<String, KeyStats>,
}


#[derive(Clone, Default)]
struct KeyStats {
    correct: i64,
    missed: i64,
}


#[derive(Clone)]
pub struct FinalizedAnalytics {
    pub deep_analytics: DeepAnalytics,
    pub transition_stats: Vec<TransitionStat>,
    pub endurance_segments: i64,
}

#[derive(Clone, Default)]
struct TransitionAccumulator {
    count: i64,
    mean: f64,
    m2: f64,
    error_count: i64,
}

impl TransitionAccumulator {
    fn total_attempts(&self) -> i64 {
        self.count + self.error_count
    }

    fn record_sample(&mut self, delta_ms: f64) {
        self.count += 1;
        let delta = delta_ms - self.mean;
        self.mean += delta / self.count as f64;
        let delta2 = delta_ms - self.mean;
        self.m2 += delta * delta2;
    }

    fn record_error(&mut self) {
        self.error_count += 1;
    }

    fn to_stat(&self, combo: String) -> TransitionStat {
        let variance = if self.count > 1 {
            self.m2 / (self.count as f64 - 1.0)
        } else {
            0.0
        };

        TransitionStat {
            combo,
            samples: self.count,
            average_ms: self.mean,
            deviation_ms: variance.max(0.0).sqrt(),
            error_rate: if self.total_attempts() <= 0 {
                0.0
            } else {
                self.error_count as f64 / self.total_attempts() as f64
            },
            error_count: Some(self.error_count),
        }
    }
}

impl LiveSessionAnalytics {
    pub fn new(_context: SessionContext) -> Self {
        Self {
            typing_timestamps: Vec::new(),
            correct_char_samples: Vec::new(),
            credited_positions: HashSet::new(),
            confusions: HashMap::new(),
            transitions: HashMap::new(),
            last_correct_char: None,
            total_events: 0,
            seen_accuracy_indices: HashSet::new(),
            accuracy_samples: Vec::new(),
            key_stats: HashMap::new(),
        }
    }

    pub fn push_events(&mut self, events: &[KeystrokeEvent]) -> usize {
        for event in events {
            self.apply_event(event);
        }
        self.total_events
    }

    pub fn finalize(self, session: &TypingSessionInput) -> FinalizedAnalytics {
        let intervals = build_intervals(&self.typing_timestamps);
        let (filtered_intervals, _inactive_ms) = filter_inactive_intervals(&intervals);
        let active_typing_seconds = if self.typing_timestamps.is_empty() {
            0
        } else if filtered_intervals.is_empty() {
            1
        } else {
            let lead_in = median(&filtered_intervals).clamp(120.0, 500.0);
            let active_ms_from_keys = filtered_intervals.iter().sum::<f64>() + lead_in;
            ((active_ms_from_keys / 1000.0).round() as i64).clamp(1, session.duration_seconds.max(1))
        };
        let cadence_cv = coefficient_of_variation(&filtered_intervals);
        let rhythm_score = if filtered_intervals.len() < 2 {
            0.0
        } else {
            rhythm_score_from_cv(cadence_cv)
        };

        let focus_score = if self.typing_timestamps.is_empty() {
            0.0
        } else if filtered_intervals.is_empty() {
            100.0
        } else {
            let lead_in = median(&filtered_intervals).clamp(120.0, 500.0);
            let active_ms_from_keys = filtered_intervals.iter().sum::<f64>() + lead_in;
            let sub_10s_total_ms = intervals
                .iter()
                .copied()
                .filter(|&dt| dt < 10_000.0)
                .sum::<f64>()
                + lead_in;
            if sub_10s_total_ms <= f64::EPSILON {
                100.0
            } else {
                (active_ms_from_keys * 100.0 / sub_10s_total_ms).clamp(0.0, 100.0)
            }
        };

        let endurance_segments = continuous_endurance_segments(&intervals);
        let wpm_points = rolling_wpm_points(&self.correct_char_samples, 10_000);
        let accuracy_points = compute_rolling_accuracy(&self.accuracy_samples, 10_000);

        let transition_stats = self
            .transitions
            .iter()
            .map(|(combo, stats)| stats.to_stat(combo.clone()))
            .collect::<Vec<_>>();

        FinalizedAnalytics {
            deep_analytics: DeepAnalytics {
                macro_wpm: downsample_wpm_points(&wpm_points, 500),
                macro_accuracy: downsample_wpm_points(&accuracy_points, 500),
                recent_wpm: Vec::new(),
                confusion_pairs: summarize_confusions(&self.confusions),
                transitions: group_transition_stats(&transition_stats),
                rhythm_score,
                cadence_cv,
                focus_score,
                active_typing_seconds,
                key_accuracies: self
                    .key_stats
                    .iter()
                    .map(|(key, stats)| KeyAccuracy {
                        key: key.clone(),
                        correct: stats.correct,
                        total: stats.correct + stats.missed,
                    })
                    .collect(),
            },
            transition_stats,
            endurance_segments,
        }
    }

    fn apply_event(&mut self, event: &KeystrokeEvent) {
        self.total_events += 1;
        self.typing_timestamps.push(event.at);

        let expected = normalized_single_char(event.expected.as_deref());
        let typed = event.char.as_deref().filter(|value| value.chars().count() == 1);
        let is_typed_event = matches!(event.r#type.as_str(), "char" | "space" | "enter");
        let is_correct = event.is_correct.unwrap_or_else(|| {
            event.char == event.expected
                || (event.expected.as_deref() == Some("\n") && event.char.as_deref() == Some(" "))
        });

        if is_typed_event {
            if let Some(cursor_index) = event.cursor_index {
                let key = (event.chapter_index.unwrap_or(0), cursor_index);
                if self.seen_accuracy_indices.insert(key) {
                    self.accuracy_samples.push((event.at, is_correct));
                }
            } else {
                self.accuracy_samples.push((event.at, is_correct));
            }
        }

        if !is_typed_event {
            if matches!(event.r#type.as_str(), "backspace" | "meta") {
                if let Some(cursor_index) = event.cursor_index {
                    let chapter = event.chapter_index.unwrap_or(0);
                    self.credited_positions
                        .retain(|&(ch, idx)| !(ch == chapter && idx >= cursor_index));
                }
                self.last_correct_char = None;
            }
            return;
        }

        let Some(expected_char) = expected else {
            return;
        };

        if typed.is_none() {
            return;
        }

        let stats = self.key_stats.entry(expected_char.clone()).or_default();
        if is_correct {
            stats.correct += 1;
        } else {
            stats.missed += 1;
        }


        if is_correct {
            let current_pos = event
                .cursor_index
                .map(|cursor_index| (event.chapter_index.unwrap_or(0), cursor_index));
            let is_new_credit = match current_pos {
                Some(pos) => self.credited_positions.insert(pos),
                None => true,
            };
            if is_new_credit {
                self.correct_char_samples
                    .push((event.at, expected_char.clone()));
            }
            if let Some((previous_char, previous_at, previous_pos)) = &self.last_correct_char {
                let contiguous = match (previous_pos, current_pos) {
                    (Some((prev_ch, prev_idx)), Some((cur_ch, cur_idx))) => {
                        *prev_ch == cur_ch && cur_idx == *prev_idx + 1
                    }
                    _ => true,
                };
                if contiguous && is_transition_candidate(previous_char, &expected_char) {
                    let delta_ms = (event.at - *previous_at) as f64;
                    if delta_ms.is_sign_positive() && delta_ms <= 5_000.0 {
                        self.transitions
                            .entry(format!("{previous_char}{expected_char}"))
                            .or_default()
                            .record_sample(delta_ms);
                    }
                }
            }
            self.last_correct_char = Some((expected_char, event.at, current_pos));
            return;
        }

        if let Some(typed_char) = typed {
            if Some(typed_char) != event.expected.as_deref() {
                *self
                    .confusions
                    .entry((expected_char.clone(), typed_char.to_string()))
                    .or_default() += 1;
            }
        }

        if let Some((previous_char, _, previous_pos)) = &self.last_correct_char {
            let current_pos = event
                .cursor_index
                .map(|cursor_index| (event.chapter_index.unwrap_or(0), cursor_index));
            let contiguous = match (previous_pos, current_pos) {
                (Some((prev_ch, prev_idx)), Some((cur_ch, cur_idx))) => {
                    *prev_ch == cur_ch && cur_idx == *prev_idx + 1
                }
                _ => true,
            };
            if contiguous && is_transition_candidate(previous_char, &expected_char) {
                self.transitions
                    .entry(format!("{previous_char}{expected_char}"))
                    .or_default()
                    .record_error();
            }
        }

        self.last_correct_char = None;
    }
}

pub fn group_transition_stats(stats: &[TransitionStat]) -> TransitionGroups {
    let mut ranked = stats.to_vec();
    ranked.retain(|item| !is_buggy_transition(&item.combo));
    ranked.sort_by(|left, right| left.combo.cmp(&right.combo));

    let mut fastest = ranked
        .iter()
        .filter(|item| item.samples >= 3)
        .cloned()
        .collect::<Vec<_>>();
    fastest.sort_by(|left, right| {
        left.average_ms
            .partial_cmp(&right.average_ms)
            .unwrap_or(Ordering::Equal)
            .then_with(|| right.samples.cmp(&left.samples))
    });
    fastest.truncate(12);

    let mut slowest = ranked
        .iter()
        .filter(|item| item.samples >= 3)
        .cloned()
        .collect::<Vec<_>>();
    slowest.sort_by(|left, right| {
        right
            .average_ms
            .partial_cmp(&left.average_ms)
            .unwrap_or(Ordering::Equal)
            .then_with(|| right.samples.cmp(&left.samples))
    });
    slowest.truncate(12);

    let mut error_prone = ranked
        .iter()
        .filter(|item| {
            let errors = item.error_count.unwrap_or_else(|| {
                if item.error_rate >= 1.0 - f64::EPSILON {
                    1
                } else if item.error_rate <= 0.0 || item.samples == 0 {
                    0
                } else {
                    ((item.samples as f64 * item.error_rate) / (1.0 - item.error_rate)).round()
                        as i64
                }
            });
            let total_attempts = item.samples + errors;
            total_attempts >= 2 && errors > 0
        })
        .cloned()
        .collect::<Vec<_>>();
    error_prone.sort_by(|left, right| {
        right
            .error_rate
            .partial_cmp(&left.error_rate)
            .unwrap_or(Ordering::Equal)
            .then_with(|| {
                let right_err = right.error_count.unwrap_or(0);
                let left_err = left.error_count.unwrap_or(0);
                right_err.cmp(&left_err)
            })
            .then_with(|| right.samples.cmp(&left.samples))
    });
    error_prone.truncate(12);

    TransitionGroups {
        fastest,
        slowest,
        error_prone,
    }
}

fn summarize_confusions(confusions: &HashMap<(String, String), i64>) -> Vec<ConfusionPair> {
    let mut pairs = confusions
        .iter()
        .map(|((expected, typed), count)| ConfusionPair {
            expected: expected.clone(),
            typed: typed.clone(),
            count: *count,
        })
        .collect::<Vec<_>>();
    pairs.sort_by(|left, right| {
        right
            .count
            .cmp(&left.count)
            .then_with(|| left.expected.cmp(&right.expected))
    });

    pairs
}

fn build_intervals(timestamps: &[i64]) -> Vec<f64> {
    timestamps
        .windows(2)
        .filter_map(|pair| {
            let delta = pair[1] - pair[0];
            if delta > 0 {
                Some(delta as f64)
            } else {
                None
            }
        })
        .collect()
}

fn filter_inactive_intervals(intervals: &[f64]) -> (Vec<f64>, i64) {
    if intervals.is_empty() {
        return (Vec::new(), 0);
    }

    let median_value = median(intervals);
    let deviations = intervals
        .iter()
        .map(|value| (value - median_value).abs())
        .collect::<Vec<_>>();
    let mad = median(&deviations);
    let cutoff = (median_value + mad.max(60.0) * 6.0).max(1_500.0);

    let mut kept = Vec::with_capacity(intervals.len());
    let mut inactive_ms = 0_i64;
    for interval in intervals {
        if *interval > cutoff {
            inactive_ms += *interval as i64;
        } else {
            kept.push(*interval);
        }
    }

    (kept, inactive_ms)
}

fn continuous_endurance_segments(intervals: &[f64]) -> i64 {
    let mut current_chain_ms = 0.0_f64;
    let mut segments = 0_i64;

    for interval in intervals {
        if *interval > 60_000.0 {
            segments += (current_chain_ms / 900_000.0_f64).floor() as i64;
            current_chain_ms = 0.0_f64;
            continue;
        }

        current_chain_ms += *interval;
    }

    segments + (current_chain_ms / 900_000.0_f64).floor() as i64
}

fn coefficient_of_variation(values: &[f64]) -> f64 {
    if values.len() < 2 {
        return 0.0;
    }

    let mean = values.iter().sum::<f64>() / values.len() as f64;
    if mean <= f64::EPSILON {
        return 0.0;
    }

    let variance = values
        .iter()
        .map(|value| {
            let delta = value - mean;
            delta * delta
        })
        .sum::<f64>()
        / (values.len() as f64 - 1.0);

    variance.max(0.0).sqrt() / mean
}

fn rhythm_score_from_cv(cv: f64) -> f64 {
    (100.0 / (1.0 + cv)).clamp(0.0, 100.0)
}

fn rolling_wpm_points(correct_samples: &[(i64, String)], window_ms: i64) -> Vec<WpmSample> {
    let mut queue = VecDeque::<i64>::new();
    let mut points = Vec::with_capacity(correct_samples.len());

    for (timestamp, _) in correct_samples {
        queue.push_back(*timestamp);
        while let Some(front) = queue.front() {
            if *timestamp - *front > window_ms {
                queue.pop_front();
            } else {
                break;
            }
        }

        let span_ms = queue
            .front()
            .map(|front| (*timestamp - *front).max(1_000))
            .unwrap_or(1_000) as f64;
        let minutes = span_ms / 60_000.0;
        let wpm = (queue.len() as f64 / 5.0 / minutes).min(350.0);
        points.push(WpmSample {
            at: *timestamp,
            value: wpm,
        });
    }

    points
}

fn compute_rolling_accuracy(samples: &[(i64, bool)], window_ms: i64) -> Vec<WpmSample> {
    if samples.is_empty() {
        return Vec::new();
    }

    let mut points = Vec::with_capacity(samples.len());
    let mut correct_count = 0;
    let mut total_count = 0;
    let mut queue = VecDeque::<(i64, bool)>::new();

    for (at, is_correct) in samples {
        queue.push_back((*at, *is_correct));
        total_count += 1;
        if *is_correct {
            correct_count += 1;
        }

        while let Some((front_at, front_correct)) = queue.front() {
            if *at - *front_at > window_ms {
                total_count -= 1;
                if *front_correct {
                    correct_count -= 1;
                }
                queue.pop_front();
            } else {
                break;
            }
        }

        let accuracy = if total_count == 0 {
            100.0
        } else {
            (correct_count as f64 * 100.0) / total_count as f64
        };

        points.push(WpmSample {
            at: *at,
            value: accuracy,
        });
    }

    points
}

fn downsample_wpm_points(points: &[WpmSample], max_points: usize) -> Vec<WpmSample> {
    if points.len() <= max_points {
        return points.to_vec();
    }

    let reduced = rdp(points, 0.8);
    if reduced.len() <= max_points {
        return reduced;
    }

    if max_points <= 1 {
        return reduced.into_iter().take(max_points).collect();
    }
    let last_idx = reduced.len() - 1;
    (0..max_points)
        .map(|i| {
            let idx = (i * last_idx) / (max_points - 1);
            reduced[idx].clone()
        })
        .collect()
}

fn rdp(points: &[WpmSample], epsilon: f64) -> Vec<WpmSample> {
    if points.len() < 3 {
        return points.to_vec();
    }
    let mut kept = vec![false; points.len()];
    kept[0] = true;
    kept[points.len() - 1] = true;
    rdp_helper(points, 0, points.len() - 1, epsilon, &mut kept);
    
    points
        .iter()
        .enumerate()
        .filter(|(i, _)| kept[*i])
        .map(|(_, p)| p.clone())
        .collect()
}

fn rdp_helper(points: &[WpmSample], start: usize, end: usize, epsilon: f64, kept: &mut [bool]) {
    if end - start < 2 {
        return;
    }
    let mut max_distance = 0.0;
    let mut max_index = start;
    
    for i in (start + 1)..end {
        let distance = perpendicular_distance(&points[i], &points[start], &points[end]);
        if distance > max_distance {
            max_distance = distance;
            max_index = i;
        }
    }
    
    if max_distance > epsilon {
        kept[max_index] = true;
        rdp_helper(points, start, max_index, epsilon, kept);
        rdp_helper(points, max_index, end, epsilon, kept);
    }
}

fn perpendicular_distance(point: &WpmSample, line_start: &WpmSample, line_end: &WpmSample) -> f64 {
    let x0 = point.at as f64;
    let y0 = point.value;
    let x1 = line_start.at as f64;
    let y1 = line_start.value;
    let x2 = line_end.at as f64;
    let y2 = line_end.value;

    let numerator = ((y2 - y1) * x0 - (x2 - x1) * y0 + x2 * y1 - y2 * x1).abs();
    let denominator = ((y2 - y1).powi(2) + (x2 - x1).powi(2)).sqrt();
    if denominator <= f64::EPSILON {
        0.0
    } else {
        numerator / denominator
    }
}

fn median(values: &[f64]) -> f64 {
    if values.is_empty() {
        return 0.0;
    }

    let mut sorted = values.to_vec();
    sorted.sort_by(|left, right| left.partial_cmp(right).unwrap_or(Ordering::Equal));
    let middle = sorted.len() / 2;
    if sorted.len().is_multiple_of(2) {
        (sorted[middle - 1] + sorted[middle]) / 2.0
    } else {
        sorted[middle]
    }
}

fn normalized_single_char(value: Option<&str>) -> Option<String> {
    let val = value?;
    if val == " " {
        return Some(" ".to_string());
    }
    if val == "\n" || val == "\t" {
        return Some(val.to_string());
    }

    let raw = val.trim();
    if raw.is_empty() {
        return None;
    }

    let mut chars = raw.chars();
    let first = chars.next()?;
    if chars.next().is_some() {
        return None;
    }

    Some(first.to_lowercase().to_string())
}

fn is_transition_candidate(left: &str, right: &str) -> bool {
    let is_simple = |value: &str| {
        value.chars().count() == 1
            && value
                .chars()
                .next()
                .map(|ch| !ch.is_control())
                .unwrap_or(false)
    };

    is_simple(left) && is_simple(right)
}

fn is_buggy_transition(combo: &str) -> bool {
    let chars: Vec<char> = combo.chars().collect();
    if chars.len() != 2 {
        return false;
    }
    let c1 = chars[0];
    let c2 = chars[1];

    // BUGGY: Period/Comma/Excl/Quest/Colon/Semicolon followed by a letter (missing space)
    // We exclude ' and " because they are often followed by letters in contractions/quotes
    matches!(c1, '.' | ',' | '!' | '?' | ':' | ';') && c2.is_ascii_alphabetic()
}

#[cfg(test)]
mod tests {
    use super::{LiveSessionAnalytics, TransitionAccumulator};
    use crate::models::{
        KeyboardLayoutDefinition, KeystrokeEvent, SessionContext, TypingSessionInput,
    };

    #[test]
    fn heatmap_counts_retries_and_preserves_case_only_substitutions() {
        let mut analytics = LiveSessionAnalytics::new(sample_context());
        let mut missed_shift = typed_event(100, "char", "a", "A", false, 0);
        missed_shift.is_correct = None;
        analytics.push_events(&[
            missed_shift,
            typed_event(200, "backspace", "a", "A", false, 0),
            typed_event(300, "char", "A", "A", true, 0),
            typed_event(400, "char", "a", "a", true, 1),
            typed_event(500, "char", "1", "!", false, 2),
        ]);
        let data = analytics.finalize(&sample_session(1, 50.0)).deep_analytics;
        let letter = data.key_accuracies.iter().find(|row| row.key == "a").unwrap();
        assert_eq!((letter.correct, letter.total), (2, 3));
        assert!(data.confusion_pairs.iter().any(|row| row.expected == "a" && row.typed == "a" && row.count == 1));
        assert!(data.key_accuracies.iter().any(|row| row.key == "!" && row.correct == 0 && row.total == 1));
    }

    #[test]
    fn rolling_accuracy_tracks_first_attempts_only() {
        let mut analytics = LiveSessionAnalytics::new(sample_context());
        analytics.push_events(&[
            typed_event(1_000, "char", "x", "a", false, 0),
            KeystrokeEvent {
                at: 1_200,
                r#type: "backspace".to_string(),
                char: None,
                expected: Some("a".to_string()),
                is_correct: None,
                layout: None,
                chapter_index: None,
                cursor_index: Some(0),
                skipped_word: None,
                correct_chars: None,
                typed_chars: None,
                errors: None,
            },
            typed_event(1_400, "char", "a", "a", true, 0),
            typed_event(1_600, "char", "b", "b", true, 1),
        ]);

        let finalized = analytics.finalize(&sample_session(2, 50.0));
        let accuracy_points = finalized.deep_analytics.macro_accuracy;

        assert_eq!(accuracy_points.len(), 2);
        assert_eq!(accuracy_points.last().map(|point| point.value), Some(50.0));
    }

    #[test]
    fn transition_error_rate_uses_total_attempts() {
        let stat = TransitionAccumulator {
            count: 1,
            mean: 120.0,
            m2: 0.0,
            error_count: 1,
        }
        .to_stat("ab".to_string());

        assert!((stat.error_rate - 0.5).abs() < f64::EPSILON);
    }

    #[test]
    fn rolling_wpm_and_accuracy_handle_windows_and_cross_chapter_indices() {
        let mut analytics = LiveSessionAnalytics::new(sample_context());
        // Chapter 0 cursor 0 (wrong), Chapter 1 cursor 0 (correct) should NOT be deduplicated together
        analytics.push_events(&[
            KeystrokeEvent {
                at: 1_000,
                r#type: "char".to_string(),
                char: Some("x".to_string()),
                expected: Some("a".to_string()),
                is_correct: Some(false),
                layout: None,
                chapter_index: Some(0),
                cursor_index: Some(0),
                skipped_word: None,
                correct_chars: None,
                typed_chars: None,
                errors: None,
            },
            KeystrokeEvent {
                at: 1_500,
                r#type: "char".to_string(),
                char: Some("a".to_string()),
                expected: Some("a".to_string()),
                is_correct: Some(true),
                layout: None,
                chapter_index: Some(1),
                cursor_index: Some(0),
                skipped_word: None,
                correct_chars: None,
                typed_chars: None,
                errors: None,
            },
            KeystrokeEvent {
                at: 12_000,
                r#type: "char".to_string(),
                char: Some("b".to_string()),
                expected: Some("b".to_string()),
                is_correct: Some(true),
                layout: None,
                chapter_index: Some(1),
                cursor_index: Some(1),
                skipped_word: None,
                correct_chars: None,
                typed_chars: None,
                errors: None,
            },
        ]);

        let finalized = analytics.finalize(&sample_session(12, 66.7));
        let acc = finalized.deep_analytics.macro_accuracy;
        assert_eq!(acc.len(), 3);
        assert_eq!(acc[0].value, 0.0);
        assert_eq!(acc[1].value, 50.0);
        // At t=12_000, both t=1_000 and t=1_500 fall outside the 10_000ms window -> 100.0
        assert_eq!(acc[2].value, 100.0);
        assert_eq!(finalized.deep_analytics.confusion_pairs.len(), 1);
        assert_eq!(finalized.deep_analytics.confusion_pairs[0].expected, "a");
        assert_eq!(finalized.deep_analytics.confusion_pairs[0].typed, "x");
    }

    #[test]
    fn group_transition_stats_filters_buggy_combos_and_keeps_contractions() {
        use super::group_transition_stats;
        use crate::models::TransitionStat;

        let stats = vec![
            TransitionStat {
                combo: ".a".to_string(),
                samples: 10,
                average_ms: 80.0,
                deviation_ms: 5.0,
                error_rate: 0.0,
                error_count: None,
            },
            TransitionStat {
                combo: "'t".to_string(),
                samples: 10,
                average_ms: 110.0,
                deviation_ms: 5.0,
                error_rate: 0.25,
                error_count: None,
            },
            TransitionStat {
                combo: "th".to_string(),
                samples: 2,
                average_ms: 70.0,
                deviation_ms: 3.0,
                error_rate: 0.5,
                error_count: None,
            },
        ];

        let grouped = group_transition_stats(&stats);
        // ".a" filtered out as missing-space transition; "th" has < 3 samples so excluded from fastest/slowest
        assert_eq!(grouped.fastest.len(), 1);
        assert_eq!(grouped.fastest[0].combo, "'t");
        // "th" has >= 2 samples so included in error_prone
        assert_eq!(grouped.error_prone.len(), 2);
        assert_eq!(grouped.error_prone[0].combo, "th");
    }

    #[test]
    fn downsample_wpm_points_caps_large_sessions_at_max_points() {
        use super::downsample_wpm_points;
        use crate::models::WpmSample;

        let samples: Vec<WpmSample> = (0..1_200)
            .map(|i| WpmSample {
                at: i * 100,
                value: 60.0 + ((i % 17) as f64) * 2.5,
            })
            .collect();

        let reduced = downsample_wpm_points(&samples, 500);
        assert!(reduced.len() <= 500);
        assert!(!reduced.is_empty());
    }

    #[test]
    fn endurance_segments_count_continuous_fifteen_minute_chains() {
        use super::continuous_endurance_segments;

        // 50 intervals of 20s = 1000s (> 900s = 1 segment), then 70s break, then 50 intervals of 20s = 1000s -> 2 total
        let mut intervals = vec![20_000.0; 50];
        intervals.push(70_000.0);
        intervals.extend(vec![20_000.0; 50]);
        assert_eq!(continuous_endurance_segments(&intervals), 2);
    }

    #[test]
    fn normalized_single_char_lowercases_unicode_characters() {
        use super::normalized_single_char;

        assert_eq!(normalized_single_char(Some("É")), Some("é".to_string()));
        assert_eq!(normalized_single_char(Some("E")), Some("e".to_string()));
        assert_eq!(normalized_single_char(Some(" ")), Some(" ".to_string()));
        assert_eq!(normalized_single_char(Some("\n")), Some("\n".to_string()));
        assert_eq!(normalized_single_char(Some("ab")), None);
        assert_eq!(normalized_single_char(Some("   ")), None);
    }

    #[test]
    fn finalize_does_not_double_subtract_long_idle_pauses() {
        let mut live = LiveSessionAnalytics::new(sample_context());
        let mut events = Vec::new();
        // 30s typing (150 chars at 200ms), 120s idle pause, 30s typing -> session.duration_seconds = 60
        for i in 0..150_i64 {
            events.push(typed_event(i * 200, "char", "a", "a", true, i));
        }
        for i in 0..150_i64 {
            events.push(typed_event(150_000 + i * 200, "char", "a", "a", true, 150 + i));
        }
        live.push_events(&events);
        let finalized = live.finalize(&sample_session(60, 100.0));
        assert!(
            finalized.deep_analytics.active_typing_seconds >= 50,
            "expected active_typing_seconds >= 50, got {}",
            finalized.deep_analytics.active_typing_seconds
        );
        assert!(
            finalized.deep_analytics.focus_score >= 90.0,
            "expected focus_score >= 90, got {}",
            finalized.deep_analytics.focus_score
        );
    }

    #[test]
    fn group_transition_stats_retains_zero_sample_error_only_bigrams() {
        use super::group_transition_stats;
        use crate::models::TransitionStat;
        let stats = vec![TransitionStat {
            combo: "qz".to_string(),
            samples: 0,
            average_ms: 0.0,
            deviation_ms: 0.0,
            error_rate: 1.0,
            error_count: Some(3),
        }];
        let grouped = group_transition_stats(&stats);
        assert_eq!(grouped.error_prone.len(), 1);
        assert_eq!(grouped.error_prone[0].combo, "qz");
        assert_eq!(grouped.error_prone[0].error_count, Some(3));
    }

    fn typed_event(
        at: i64,
        event_type: &str,
        typed: &str,
        expected: &str,
        is_correct: bool,
        cursor_index: i64,
    ) -> KeystrokeEvent {
        KeystrokeEvent {
            at,
            r#type: event_type.to_string(),
            char: Some(typed.to_string()),
            expected: Some(expected.to_string()),
            is_correct: Some(is_correct),
            layout: None,
            chapter_index: None,
            cursor_index: Some(cursor_index),
            skipped_word: None,
            correct_chars: None,
            typed_chars: None,
            errors: None,
        }
    }

    fn sample_context() -> SessionContext {
        SessionContext {
            book_id: None,
            source: "book".to_string(),
            source_label: "Fixture".to_string(),
            keyboard_layout: KeyboardLayoutDefinition {
                id: "qwerty-us".to_string(),
                name: "QWERTY (US)".to_string(),
                rows: vec![
                    "1234567890-=".to_string(),
                    "qwertyuiop[]\\".to_string(),
                    "asdfghjkl;'".to_string(),
                    "zxcvbnm,./".to_string(),
                ],
            },
        }
    }

    fn sample_session(duration_seconds: i64, accuracy: f64) -> TypingSessionInput {
        TypingSessionInput {
            book_id: None,
            source: "book".to_string(),
            source_label: "Fixture".to_string(),
            start_time: "2026-01-01T00:00:00Z".to_string(),
            end_time: "2026-01-01T00:00:02Z".to_string(),
            words_typed: 0,
            chars_typed: 0,
            errors: 0,
            wpm: 0.0,
            accuracy,
            duration_seconds,
        }
    }
}
