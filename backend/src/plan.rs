//! Rekomendasi menu latihan berbasis data lari pengguna.
use serde_json::{json, Value};

#[derive(Debug, Default, Clone)]
pub struct Stats {
    pub runs_7d: usize,
    pub km_7d: f64,
    pub runs_28d: usize,
    pub km_28d: f64,
    pub longest_km: f64,
    pub trail_km_28d: f64,
    pub avg_pace_28d: f64,
    pub avg_hr_28d: f64,
    pub total_gain_28d: f64,
    pub trail_gain_28d: f64,
    pub vert_sessions: usize,
    pub weeks: Vec<(String, f64)>,
}

fn fmt_pace(sec: f64) -> String {
    if sec <= 0.0 {
        return "–".to_string();
    }
    let m = (sec / 60.0).floor() as i64;
    let s = (sec % 60.0).round() as i64;
    format!("{m}:{s:02}")
}

fn mmss(sec: f64) -> String {
    let m = (sec / 60.0).floor() as i64;
    let s = (sec % 60.0).round() as i64;
    format!("{m} menit {s:02} detik")
}

fn session(
    day: &str,
    title: &str,
    kind: &str,
    purpose: impl Into<String>,
    structure: impl Into<String>,
    target: impl Into<String>,
) -> Value {
    json!({
        "day": day,
        "title": title,
        "type": kind,
        "purpose": purpose.into(),
        "structure": structure.into(),
        "target": target.into(),
    })
}

pub fn recommend(goal: &str, s: &Stats, fitness: &Value, recovery: &Value) -> Value {
    let vo2max = fitness.get("vo2max").and_then(|v| v.as_f64()).unwrap_or(0.0);
    let threshold = fitness
        .get("threshold_pace_sec")
        .and_then(|v| v.as_f64())
        .filter(|v| *v > 0.0)
        .unwrap_or(if s.avg_pace_28d > 0.0 { s.avg_pace_28d * 0.92 } else { 420.0 });
    let p5k = fitness
        .get("predict_5k_sec")
        .and_then(|v| v.as_f64())
        .map(|v| v / 5.0)
        .filter(|v| *v > 0.0)
        .unwrap_or(threshold * 0.93);
    let easy = (threshold * 1.28).max(p5k * 1.45);
    let s_longest = s.longest_km;
    let recovery_pct = recovery
        .get("recovery_pct")
        .and_then(|v| v.as_f64())
        .unwrap_or(100.0);

    let weekly_avg = if s.weeks.is_empty() {
        s.km_28d / 4.0
    } else {
        s.weeks.iter().map(|(_, km)| *km).sum::<f64>() / s.weeks.len() as f64
    };
    // Bandingkan 7 hari terakhir dengan rata-rata 21 hari sebelumnya (lebih stabil
    // daripada membandingkan dua bucket minggu yang bisa kosong/parsial).
    let prev21 = (s.km_28d - s.km_7d) / 3.0;
    let ramp = if prev21 > 0.5 {
        (s.km_7d - prev21) / prev21 * 100.0
    } else {
        0.0
    };

    // Analisis singkat dengan angka nyata pengguna
    let mut notes: Vec<String> = Vec::new();
    notes.push(format!(
        "7 hari terakhir: {} sesi / {:.1} km. 28 hari: {} sesi / {:.1} km (rata-rata {:.1} km/minggu).",
        s.runs_7d, s.km_7d, s.runs_28d, s.km_28d, weekly_avg
    ));
    if s.longest_km > 0.0 {
        notes.push(format!("Lari terpanjang 28 hari terakhir: {:.1} km.", s.longest_km));
    }
    if s.trail_km_28d > 0.0 {
        notes.push(format!(
            "Porsi trail: {:.1} km ({:.0}% dari volume 28 hari).",
            s.trail_km_28d,
            s.trail_km_28d / s.km_28d.max(0.1) * 100.0
        ));
    } else {
        notes.push("Belum ada sesi trail pada 28 hari terakhir, latihan trail akan dimulai dari dasar.".to_string());
    }
    if ramp.abs() >= 25.0 {
        notes.push(format!(
            "Volume mingguan berubah {:+.0}% dibanding minggu sebelumnya (ideal < 10%).",
            ramp
        ));
    }
    if recovery_pct < 70.0 {
        notes.push(format!(
            "Recovery COROS {:.0}%, kurangi intensitas 1-2 hari ini, utamakan easy run.",
            recovery_pct
        ));
    }

    let sessions: Vec<Value> = match goal {
        "vo2max" => vec![
            session(
                "Selasa",
                "Interval VO2max 4×3 menit",
                "kualitas",
                "Menaikkan VO2max & kapasitas paru; durasi tiap rep 3-5 menit adalah jendela terbaik.",
                format!(
                    "Warm-up 15 menit easy ({}), lalu 4×(3 menit @ {} + 2 menit jog), cool-down 10 menit.",
                    fmt_pace(easy),
                    fmt_pace(p5k)
                ),
                format!("Rep di pace {} (≈95-100% vVO2max), HR zona 5", fmt_pace(p5k)),
            ),
            session(
                "Kamis",
                "Threshold cruise 3×8 menit",
                "kualitas",
                "Menaikkan ambang laktat supaya pace lari terasa lebih ringan.",
                format!(
                    "Warm-up 10 menit, 3×(8 menit @ {} + 2 menit jog), cool-down 10 menit.",
                    fmt_pace(threshold)
                ),
                format!("Pace {} (ambang), HR zona 4, napas masih bisa 1 kalimat pendek", fmt_pace(threshold)),
            ),
            session(
                "Sabtu",
                "Long run aerobik progresif",
                "endurance",
                "Membangun basis aerobik + efisiensi bahan bakar.",
                format!(
                    "{} easy, 10 menit terakhir naik ke pace {}.",
                    mmss((s.longest_km.max(8.0) * 0.85 * easy).min(7200.0)),
                    fmt_pace(easy * 0.92)
                ),
                format!("Zona 2 ({}), HR di bawah {} bpm", fmt_pace(easy), (s.avg_hr_28d + 5.0).round()),
            ),
            session(
                "Minggu",
                "Easy shakeout 30-40 menit",
                "mudah",
                "Pemulihan aktif, bukan latihan.",
                format!("30-40 menit @ {} tanpa lihat pace terlalu sering.", fmt_pace(easy * 1.05)),
                "Zona 1-2, HR rendah".to_string(),
            ),
        ],
        "trail" => {
            // Kalau data elevasi sudah tersedia, pakai angka nyata; kalau belum, 45 m/km.
            let real_weekly_vert = if s.vert_sessions >= 3 {
                s.total_gain_28d / 4.0 * 1.12
            } else {
                weekly_avg * 45.0
            };
            let vert_target = real_weekly_vert.round();
            vec![
                session(
                    "Selasa",
                    "Hill repeats 8×90 detik",
                    "kekuatan",
                    "Melatih tanjakan (grade 6-10%) & kekuatan tungkai untuk trail.",
                    "Warm-up 15 menit, 8×(90 detik naik + jog turun), cool-down 10 menit. Total elevasi ±400-600 m.".to_string(),
                    "Effort RPE 8 di tanjakan, HR zona 4-5".to_string(),
                ),
                session(
                    "Kamis",
                    "Aerobic base 60 menit",
                    "endurance",
                    "Menambah kapasitas aerobik tanpa mengorbankan recovery untuk long run.",
                    format!("60 menit @ {} di jalan datar/rolling.", fmt_pace(easy)),
                    "Zona 2, HR stabil".to_string(),
                ),
                session(
                    "Sabtu",
                    "Long trail run (spesifik race)",
                    "endurance",
                    format!(
                        "Simulasi race: target elevasi ±{} m (≈45 m/km), permukaan campur.",
                        vert_target
                    ),
                    format!(
                        "Jarak {:.1}-{:.1} km, elevasi ±{} m. Power-hike tanjakan >12%, makan 60 g karbo/jam.",
                        (s.longest_km * 1.05).max(12.0),
                        (s.longest_km * 1.35).max(16.0),
                        vert_target
                    ),
                    format!("Pace trail {} (menyesuaikan medan), HR boleh naik ke zona 3", fmt_pace(easy * 1.1)),
                ),
                session(
                    "Minggu",
                    "Downhill technique + easy",
                    "teknik",
                    "Latihan turunan: langkah pendek, frekuensi tinggi, lutut lentur, hemat waktu tanpa cedera.",
                    format!("45 menit @ {}, 6×2 menit turunan grade >5%.", fmt_pace(easy)),
                    "RPE 6, jangan sprint".to_string(),
                ),
            ]
        }
        "threshold" => vec![
            session(
                "Selasa",
                "Tempo run 20 menit",
                "kualitas",
                "Menaikkan ambang laktat; fondasi untuk race 5K-21K.",
                format!("Warm-up 10 menit, 20 menit kontinu @ {}, cool-down 10 menit.", fmt_pace(threshold)),
                format!("Pace {}, HR zona 4", fmt_pace(threshold)),
            ),
            session(
                "Kamis",
                "Interval 5×1000 m",
                "kualitas",
                "Kecepatan spesifik 5K-10K.",
                format!("5×1000 m @ {} dengan jog 2 menit. Warm-up 15 menit.", fmt_pace(p5k * 0.98)),
                "Pace 5K, konsisten tiap rep".to_string(),
            ),
            session(
                "Sabtu",
                "Long run 90 menit",
                "endurance",
                "Daya tahan aerobik.",
                format!("90 menit @ {} (atau {:.1} km).", fmt_pace(easy), 90.0 * 60.0 / easy),
                "Zona 2".to_string(),
            ),
        ],
        _ => vec![
            session(
                "Senin",
                "Easy run 40 menit",
                "mudah",
                "Membangun dasar aerobik tanpa beban.",
                format!("40 menit @ {}, langkah rileks.", fmt_pace(easy)),
                "Zona 2, HR rendah".to_string(),
            ),
            session(
                "Rabu",
                "Easy + strides 6×20 detik",
                "mudah",
                "Menjaga neuromuskular tetap tajam.",
                format!("35 menit easy + 6×20 detik strides @ pace {}.", fmt_pace(p5k * 1.1)),
                "Strides cepat tapi relaks".to_string(),
            ),
            session(
                "Sabtu",
                "Long run aerobik",
                "endurance",
                "Basis aerobik: kunci untuk VO2max & trail.",
                format!("{:.1} km @ {} (naik bertahap 10% tiap minggu).", (s.longest_km * 1.1).max(8.0), fmt_pace(easy)),
                "Zona 2, HR stabil".to_string(),
            ),
        ],
    };

    // lampirkan struktur workout COROS ke tiap sesi
    let sessions: Vec<Value> = sessions
        .into_iter()
        .map(|mut s| {
            let day = s.get("day").and_then(|d| d.as_str()).unwrap_or("").to_string();
            let title = s.get("title").and_then(|d| d.as_str()).unwrap_or("").to_string();
            let purpose = s.get("purpose").and_then(|d| d.as_str()).unwrap_or("").to_string();
            let target = s.get("target").and_then(|d| d.as_str()).unwrap_or("").to_string();
            if let Some(mut w) = workout_for(goal, &day, p5k, threshold, easy, s_longest) {
                // nama & deskripsi course memakai judul sesi yang dibaca manusia
                w["courseName"] = json!(format!("{} ({})", title, day));
                w["courseDescription"] = json!(format!(
                    "{}. Hari: {}. Target: {}.",
                    purpose, day, target
                ));
                s["workout"] = w;
            }
            s
        })
        .collect();

    let focus = match goal {
        "vo2max" => "VO2max",
        "trail" => "Trail run / race prep",
        "threshold" => "Ambang laktat & kecepatan",
        _ => "Basis aerobik",
    };

    json!({
        "goal": goal,
        "focus": focus,
        "metrics": {
            "vo2max": vo2max,
            "threshold_pace_sec": threshold.round(),
            "predicted_5k_pace_sec": p5k.round(),
            "easy_pace_sec": easy.round(),
            "weekly_km_avg": (weekly_avg * 10.0).round() / 10.0,
            "ramp_pct": (ramp * 10.0).round() / 10.0,
            "recovery_pct": recovery_pct,
        },
        "assessment": notes,
        "sessions": sessions,
        "rules": [
            "80% volume di zona 2 (easy), 20% intensitas.",
            "Kenaikan volume maksimal 10% per minggu; setiap 4 minggu turunkan 30% (deload).",
            "Kalau recovery COROS < 60% atau HRV di bawah baseline, ganti sesi kualitas jadi easy.",
            "Sleep < 7 jam dua malam berturut-turut: batalkan interval, pindah ke minggu depan."
        ]
    })
}

// ---------- Konversi sesi jadi `course` COROS (MCP createScheduledWorkout) ----------

fn pace_range(p: f64) -> (i64, i64) {
    let c = p.round() as i64;
    ((c - 5).clamp(120, 1499), (c + 5).clamp(120, 1499))
}

fn sec_time(section_type: i64, seconds: i64, pace: Option<f64>) -> Value {
    let mut v = json!({
        "sectionType": section_type,
        "targetType": 2,
        "targetValue": seconds,
    });
    if let Some(p) = pace {
        let (a, b) = pace_range(p);
        v["intensityType"] = json!(2);
        v["intensityValueStart"] = json!(a);
        v["intensityValueEnd"] = json!(b);
    }
    v
}

fn sec_dist(section_type: i64, meters: i64, pace: Option<f64>) -> Value {
    let mut v = json!({
        "sectionType": section_type,
        "targetType": 1,
        "targetValue": meters,
    });
    if let Some(p) = pace {
        let (a, b) = pace_range(p);
        v["intensityType"] = json!(2);
        v["intensityValueStart"] = json!(a);
        v["intensityValueEnd"] = json!(b);
    }
    v
}

fn group(repeats: i64, work: Value, rest: Value) -> Value {
    json!({ "intervalGroup": true, "repeats": repeats, "sets": [work, rest] })
}

/// Bikin `course` COROS untuk sesi tertentu (None kalau sesi tidak dikenali).
fn workout_for(
    goal: &str,
    day: &str,
    p5k: f64,
    threshold: f64,
    easy: f64,
    longest: f64,
) -> Option<Value> {
    let trail = goal == "trail";
    let sport = if trail { 5 } else { 1 };
    let sections: Vec<Value> = match (goal, day) {
        ("vo2max", "Selasa") => vec![
            sec_time(1, 900, None),
            group(4, sec_time(2, 180, Some(p5k)), sec_time(3, 120, None)),
            sec_time(4, 600, None),
        ],
        ("vo2max", "Kamis") => vec![
            sec_time(1, 600, None),
            group(3, sec_time(2, 480, Some(threshold)), sec_time(3, 120, None)),
            sec_time(4, 600, None),
        ],
        ("vo2max", "Sabtu") => vec![sec_time(2, 3600, Some(easy))],
        ("vo2max", "Minggu") => vec![sec_time(2, 2100, Some(easy * 1.05))],
        ("trail", "Selasa") => vec![
            sec_time(1, 900, None),
            group(8, sec_time(2, 90, None), sec_time(3, 90, None)),
            sec_time(4, 600, None),
        ],
        ("trail", "Kamis") => vec![sec_time(2, 3600, Some(easy))],
        ("trail", "Sabtu") => vec![sec_dist(2, (longest * 1.05 * 1000.0).max(8000.0) as i64, Some(easy * 1.1))],
        ("trail", "Minggu") => vec![sec_time(2, 2700, Some(easy))],
        ("threshold", "Selasa") => vec![
            sec_time(1, 600, None),
            sec_time(2, 1200, Some(threshold)),
            sec_time(4, 600, None),
        ],
        ("threshold", "Kamis") => vec![
            sec_time(1, 900, None),
            group(5, sec_dist(2, 1000, Some(p5k * 0.98)), sec_time(3, 120, None)),
            sec_time(4, 600, None),
        ],
        ("threshold", "Sabtu") => vec![sec_time(2, 5400, Some(easy))],
        (_, "Senin") => vec![sec_time(2, 2400, Some(easy))],
        (_, "Rabu") => vec![sec_time(2, 2100, Some(easy))],
        (_, "Sabtu") => vec![sec_dist(2, (longest * 1.1 * 1000.0).max(8000.0) as i64, Some(easy))],
        _ => return None,
    };
    Some(json!({
        "courseName": format!("{} {}", if trail { "Trail" } else { "Run" }, day),
        "courseDescription": format!(
            "Sesi {} ({}) dari COROS Dash. Target: zona 2 easy {} /km, ambang {} /km, pace 5K {} /km.",
            day,
            goal,
            fmt_pace(easy),
            fmt_pace(threshold),
            fmt_pace(p5k)
        ),
        "sportType": sport,
        "sections": sections,
    }))
}
