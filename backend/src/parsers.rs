//! Parser untuk keluaran teks tool MCP COROS (kesehatan, latihan, kebugaran).
use serde_json::{json, Value};

pub fn unescape(text: &str) -> String {
    let t = text.trim();
    if t.starts_with('"') && t.ends_with('"') && t.len() > 1 {
        if let Ok(s) = serde_json::from_str::<String>(t) {
            return s;
        }
    }
    text.to_string()
}

/// "7h 7min" / "53 min" / "1:02:03" / "42:01" -> detik
pub fn dur_sec(s: &str) -> i64 {
    let s = s.trim();
    if s.contains(':') {
        let parts: Vec<i64> = s
            .split(':')
            .filter_map(|p| p.trim().parse::<i64>().ok())
            .collect();
        return match parts.len() {
            3 => parts[0] * 3600 + parts[1] * 60 + parts[2],
            2 => parts[0] * 60 + parts[1],
            1 => parts[0],
            _ => 0,
        };
    }
    let mut total = 0i64;
    let lower = s.to_lowercase();
    let mut num = String::new();
    let mut word = String::new();
    for ch in lower.chars() {
        if ch.is_ascii_digit() {
            if !word.is_empty() {
                word.clear();
            }
            num.push(ch);
        } else if ch.is_alphabetic() {
            word.push(ch);
        } else if !num.is_empty() && !word.is_empty() {
            let v: i64 = num.parse().unwrap_or(0);
            total += match word.as_str() {
                "h" | "hr" | "hrs" | "hour" | "hours" => v * 3600,
                "m" | "min" | "mins" | "menit" => v * 60,
                "s" | "sec" | "secs" => v,
                _ => 0,
            };
            num.clear();
            word.clear();
        }
    }
    if !num.is_empty() && !word.is_empty() {
        let v: i64 = num.parse().unwrap_or(0);
        total += match word.as_str() {
            w if w.starts_with('h') => v * 3600,
            w if w.starts_with('m') => v * 60,
            w if w.starts_with('s') => v,
            _ => 0,
        };
    }
    total
}

pub fn num(s: &str) -> f64 {
    let digits: String = s
        .chars()
        .skip_while(|c| !c.is_ascii_digit() && *c != '-')
        .take_while(|c| c.is_ascii_digit() || *c == '.' || *c == ',' || *c == '-')
        .collect();
    digits.replace(',', "").parse().unwrap_or(0.0)
}

fn after<'a>(line: &'a str, key: &str) -> Option<&'a str> {
    line.split_once(key).map(|(_, v)| v.trim())
}

/// "8:23 /km" -> 503 detik
pub fn pace_sec(s: &str) -> f64 {
    let clean: String = s
        .trim()
        .chars()
        .take_while(|c| c.is_ascii_digit() || *c == ':')
        .collect();
    let parts: Vec<f64> = clean
        .split(':')
        .filter_map(|p| p.parse::<f64>().ok())
        .collect();
    match parts.len() {
        2 => parts[0] * 60.0 + parts[1],
        3 => parts[0] * 3600.0 + parts[1] * 60.0 + parts[2],
        _ => 0.0,
    }
}

// ---------- Fitness assessment ----------
pub fn fitness(text: &str) -> Value {
    let t = unescape(text);
    let mut out = json!({});
    for line in t.lines() {
        let line = line.trim();
        for (key, field) in [
            ("VO2max:", "vo2max"),
            ("Running Level:", "running_level"),
        ] {
            if let Some(v) = after(line, key) {
                out[field] = json!(num(v));
            }
        }
        if let Some(v) = after(line, "Threshold Pace:") {
            out["threshold_pace_sec"] = json!(pace_sec(v));
        }
        for (key, field) in [
            ("5 km Prediction:", "predict_5k_sec"),
            ("10 km Prediction:", "predict_10k_sec"),
            ("Half Marathon Prediction:", "predict_hm_sec"),
            ("Marathon Prediction:", "predict_marathon_sec"),
        ] {
            if let Some(v) = after(line, key) {
                out[field] = json!(dur_sec(v));
            }
        }
    }
    out
}

// ---------- Recovery ----------
pub fn recovery(text: &str) -> Value {
    let t = unescape(text);
    let mut out = json!({});
    for line in t.lines() {
        let line = line.trim();
        if line.starts_with("Recovery:") {
            if let Some(v) = after(line, "Recovery:") {
                out["recovery_pct"] = json!(num(v));
            }
        }
        if let Some(v) = after(line, "Level:") {
            out["level"] = json!(v);
        }
        if let Some(v) = after(line, "Estimated Full Recovery:") {
            out["full_recovery_sec"] = json!(dur_sec(v));
        }
    }
    out
}

// ---------- Training load ----------
pub fn training_load(text: &str) -> Vec<Value> {
    let t = unescape(text);
    let mut out: Vec<Value> = Vec::new();
    for line in t.lines() {
        let line = line.trim();
        if line.len() == 10 && line.as_bytes().get(4) == Some(&b'-') {
            out.push(json!({ "date": line }));
            continue;
        }
        let Some(cur) = out.last_mut() else { continue };
        if let Some(v) = after(line, "Comment:") {
            cur["comment"] = json!(v);
        } else if let Some(v) = after(line, "Short-Term Load:") {
            cur["short_load"] = json!(num(v));
        } else if let Some(v) = after(line, "Long-Term Load:") {
            cur["long_load"] = json!(num(v));
        } else if let Some(v) = after(line, "Load Ratio:") {
            cur["ratio"] = json!(num(v));
        }
    }
    out
}

// ---------- Daily health ----------
pub fn daily_health(text: &str) -> Value {
    let t = unescape(text);
    let mut rhr = Value::Null;
    let mut hrv_baseline = Value::Null;
    let mut days: Vec<Value> = Vec::new();

    for line in t.lines() {
        let trimmed = line.trim();
        if let Some(v) = after(trimmed, "Resting HR:") {
            rhr = json!(num(v));
        }
        if let Some(v) = after(trimmed, "HRV Baseline:") {
            hrv_baseline = json!(num(v));
        }
        if trimmed.starts_with("--- ") && trimmed.ends_with(" ---") {
            let raw = trimmed.trim_matches('-').trim();
            if raw.len() == 8 {
                let date = format!("{}-{}-{}", &raw[0..4], &raw[4..6], &raw[6..8]);
                days.push(json!({ "date": date }));
            }
            continue;
        }
        let Some(cur) = days.last_mut() else { continue };
        for seg in trimmed.split('|') {
            let seg = seg.trim();
            let Some((key, value)) = seg.split_once(':') else {
                continue;
            };
            let key = key.trim().to_ascii_lowercase();
            let value = value.trim();
            match key.as_str() {
                "steps" => cur["steps"] = json!(num(value)),
                "calories" => cur["calories"] = json!(num(value)),
                "exercise" => cur["exercise_sec"] = json!(dur_sec(value)),
                "stress" => cur["stress"] = json!(num(value)),
                "total" => cur["sleep_total_sec"] = json!(dur_sec(value)),
                "deep" => cur["deep_sec"] = json!(dur_sec(value)),
                "light" => cur["light_sec"] = json!(dur_sec(value)),
                "rem" => cur["rem_sec"] = json!(dur_sec(value)),
                "awake" => cur["awake_sec"] = json!(dur_sec(value)),
                "sleep hr" => {
                    if let Some(v) = after(value, "Avg") {
                        cur["sleep_hr_avg"] = json!(num(v));
                    }
                }
                _ => {}
            }
        }
    }
    json!({ "rhr": rhr, "hrv_baseline": hrv_baseline, "days": days })
}

// ---------- Sleep overview ----------
pub fn sleep_overview(text: &str) -> Vec<Value> {
    let t = unescape(text);
    let mut out: Vec<Value> = Vec::new();
    for line in t.lines() {
        let trimmed = line.trim();
        if trimmed.len() == 10 && trimmed.as_bytes().get(4) == Some(&b'-') {
            out.push(json!({ "date": trimmed }));
            continue;
        }
        let Some(cur) = out.last_mut() else { continue };
        if let Some(v) = after(trimmed, "Sleep Score:") {
            cur["score"] = json!(num(v));
        } else if let Some(v) = after(trimmed, "Daily Sleep:") {
            cur["total_sec"] = json!(dur_sec(v));
        } else if let Some(v) = after(trimmed, "Deep Sleep Ratio:") {
            cur["deep_pct"] = json!(num(v));
        } else if let Some(v) = after(trimmed, "Light Sleep Ratio:") {
            cur["light_pct"] = json!(num(v));
        } else if let Some(v) = after(trimmed, "REM Ratio:") {
            cur["rem_pct"] = json!(num(v));
        } else if let Some(v) = after(trimmed, "Awake Time:") {
            cur["awake_sec"] = json!(dur_sec(v));
        } else if let Some(v) = after(trimmed, "Naps Total (asleep):") {
            cur["naps_sec"] = json!(dur_sec(v));
        }
    }
    out
}

// ---------- HRV ----------
pub fn sleep_hrv(text: &str) -> Vec<Value> {
    let t = unescape(text);
    let mut out: Vec<Value> = Vec::new();
    for line in t.lines() {
        let trimmed = line.trim();
        if trimmed.len() == 11 && trimmed.ends_with(':') {
            let date = trimmed.trim_end_matches(':').to_string();
            if date.len() == 10 {
                out.push(json!({ "date": date }));
                continue;
            }
        }
        let Some(cur) = out.last_mut() else { continue };
        if let Some(v) = after(trimmed, "HRV Avg:") {
            cur["hrv"] = json!(num(v));
            if let Some((_, eval)) = v.rsplit_once('\u{2014}') {
                cur["assessment"] = json!(eval.trim());
            } else if let Some((_, eval)) = v.rsplit_once('-') {
                cur["assessment"] = json!(eval.trim());
            }
        } else if let Some(v) = after(trimmed, "Normal Range:") {
            let parts: Vec<f64> = v
                .split('-')
                .map(|p| num(p))
                .filter(|n| *n > 0.0)
                .collect();
            if parts.len() >= 2 {
                cur["normal_low"] = json!(parts[0]);
                cur["normal_high"] = json!(parts[1]);
            }
        } else if let Some(v) = after(trimmed, "Baseline:") {
            cur["baseline"] = json!(num(v));
        }
    }
    out
}

// ---------- Resting / average heart rate ----------
pub fn daily_hr(text: &str) -> Vec<Value> {
    let t = unescape(text);
    let mut out: Vec<Value> = Vec::new();
    for line in t.lines() {
        let trimmed = line.trim();
        let Some((date, rest)) = trimmed.split_once(':') else {
            continue;
        };
        let date = date.trim();
        if date.len() != 10 || date.as_bytes().get(4) != Some(&b'-') {
            continue;
        }
        if rest.to_lowercase().contains("no data") {
            continue;
        }
        out.push(json!({ "date": date, "bpm": num(rest) }));
    }
    out
}

// ---------- Detail aktivitas: elevasi ----------
/// "Elevation Gain / Loss: 120 m / 118 m" -> (Some(120), Some(118))
pub fn detail_extra(text: &str) -> (Option<i64>, Option<i64>) {
    let t = unescape(text);
    for line in t.lines() {
        let line = line.trim();
        if !line.to_lowercase().starts_with("elevation gain") {
            continue;
        }
        if let Some(v) = after(line, ":") {
            let nums: Vec<i64> = v
                .split('/')
                .map(|p| num(p).round() as i64)
                .collect();
            if nums.len() >= 2 {
                return (Some(nums[0]), Some(nums[1]));
            } else if nums.len() == 1 {
                return (Some(nums[0]), None);
            }
        }
    }
    (None, None)
}

// ---------- Stress ----------
pub fn stress(text: &str) -> Vec<Value> {
    let t = unescape(text);
    let mut out: Vec<Value> = Vec::new();
    for line in t.lines() {
        let trimmed = line.trim();
        let Some((date, rest)) = trimmed.split_once(':') else {
            continue;
        };
        let date = date.trim();
        if date.len() != 10 || date.as_bytes().get(4) != Some(&b'-') {
            continue;
        }
        if rest.to_lowercase().contains("no data") {
            continue;
        }
        out.push(json!({ "date": date, "stress": num(rest) }));
    }
    out
}
