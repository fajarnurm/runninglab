//! Parsing GPX + analisis rute + rekomendasi strategi race trail.
use serde_json::{json, Value};

#[derive(Debug, Clone)]
pub struct TrackPoint {
    pub lat: f64,
    pub lon: f64,
    pub ele: f64,
    pub time: Option<i64>,
}

fn attr_num(tag: &str, name: &str) -> Option<f64> {
    let key = format!("{name}=\"");
    let start = tag.find(&key)? + key.len();
    let rest = &tag[start..];
    let end = rest.find('"')?;
    rest[..end].parse().ok()
}

fn inner<'a>(block: &'a str, tag: &str) -> Option<&'a str> {
    let open = format!("<{tag}>");
    let close = format!("</{tag}>");
    let s = block.find(&open)? + open.len();
    let e = block[s..].find(&close)? + s;
    Some(block[s..e].trim())
}

fn parse_time(raw: &str) -> Option<i64> {
    for fmt in ["%Y-%m-%dT%H:%M:%SZ", "%Y-%m-%dT%H:%M:%S%.fZ"] {
        if let Ok(dt) = chrono::NaiveDateTime::parse_from_str(raw, fmt) {
            return Some(dt.and_utc().timestamp());
        }
    }
    if let Ok(dt) = chrono::DateTime::parse_from_rfc3339(raw) {
        return Some(dt.timestamp());
    }
    None
}

pub fn parse_gpx(xml: &str) -> Vec<TrackPoint> {
    let mut points = Vec::new();
    let mut rest = xml;
    while let Some(start) = rest.find("<trkpt") {
        let after = &rest[start..];
        let tag_end = after.find('>').map(|i| i + 1).unwrap_or(after.len());
        let tag = &after[..tag_end];
        let block_end = after.find("</trkpt>").unwrap_or(after.len());
        let block = &after[..block_end];
        if let (Some(lat), Some(lon)) = (attr_num(tag, "lat"), attr_num(tag, "lon")) {
            let ele = inner(block, "ele").and_then(|v| v.parse().ok()).unwrap_or(0.0);
            let time = inner(block, "time").and_then(parse_time);
            points.push(TrackPoint { lat, lon, ele, time });
        }
        rest = &after[tag_end.min(after.len())..];
        if rest.is_empty() {
            break;
        }
    }
    points
}

fn haversine(a: &TrackPoint, b: &TrackPoint) -> f64 {
    const R: f64 = 6371000.0;
    let (lat1, lat2) = (a.lat.to_radians(), b.lat.to_radians());
    let dlat = lat2 - lat1;
    let dlon = (b.lon - a.lon).to_radians();
    let h = (dlat / 2.0).sin().powi(2) + lat1.cos() * lat2.cos() * (dlon / 2.0).sin().powi(2);
    2.0 * R * h.sqrt().asin()
}

#[derive(Debug, Clone)]
pub struct Split {
    pub km: f64,
    pub distance_m: f64,
    pub gain_m: f64,
    pub loss_m: f64,
    pub grade_pct: f64,
    pub pace_sec: f64,
}

pub struct Analysis {
    pub distance_km: f64,
    pub gain_m: f64,
    pub loss_m: f64,
    pub min_ele: f64,
    pub max_ele: f64,
    pub duration_sec: i64,
    pub avg_pace_sec: f64,
    pub profile: Vec<(f64, f64)>,
    pub splits: Vec<Split>,
    pub climbs: Vec<(f64, f64, f64, f64)>, // start_km, end_km, gain_m, avg_grade
    pub points: usize,
}

pub fn analyse(points: &[TrackPoint]) -> Analysis {
    let mut distance = 0.0;
    let mut gain = 0.0;
    let mut loss = 0.0;
    let mut splits: Vec<Split> = Vec::new();
    let mut profile: Vec<(f64, f64)> = Vec::new();
    let mut seg_dist = 0.0;
    let mut seg_gain = 0.0;
    let mut seg_loss = 0.0;
    let mut next_km = 1.0;

    let (mut min_ele, mut max_ele) = (f64::MAX, f64::MIN);

    for w in points.windows(2) {
        let (a, b) = (&w[0], &w[1]);
        let d = haversine(a, b);
        if d > 200.0 {
            continue; // lompatan sinyal GPS
        }
        let d_ele = b.ele - a.ele;
        if d_ele.abs() > 0.5 {
            if d_ele > 0.0 {
                gain += d_ele;
                seg_gain += d_ele;
            } else {
                loss += -d_ele;
                seg_loss += -d_ele;
            }
        }
        distance += d;
        seg_dist += d;
        min_ele = min_ele.min(b.ele);
        max_ele = max_ele.max(b.ele);

        if distance / 1000.0 >= next_km {
            let grade = if seg_dist > 0.0 {
                (seg_gain - seg_loss) / seg_dist * 100.0
            } else {
                0.0
            };
            splits.push(Split {
                km: next_km,
                distance_m: seg_dist,
                gain_m: seg_gain,
                loss_m: seg_loss,
                grade_pct: grade,
                pace_sec: 0.0,
            });
            next_km += 1.0;
            seg_dist = 0.0;
            seg_gain = 0.0;
            seg_loss = 0.0;
        }
    }
    if seg_dist > 100.0 {
        let grade = (seg_gain - seg_loss) / seg_dist * 100.0;
        splits.push(Split {
            km: next_km,
            distance_m: seg_dist,
            gain_m: seg_gain,
            loss_m: seg_loss,
            grade_pct: grade,
            pace_sec: 0.0,
        });
    }

    // profil untuk grafik (maks ~240 titik)
    let step = (points.len() / 240).max(1);
    let mut acc = 0.0;
    for (i, p) in points.iter().enumerate() {
        if i > 0 {
            acc += haversine(&points[i - 1], p);
        }
        if i % step == 0 {
            profile.push(((acc / 1000.0 * 100.0).round() / 100.0, p.ele));
        }
    }

    // pendakian menerus >=600 m dengan grade rata-rata >= 3%
    let mut climbs = Vec::new();
    let mut run_start: Option<usize> = None;
    let mut i = 0;
    while i + 1 < points.len() {
        let d = haversine(&points[i], &points[i + 1]);
        let de = points[i + 1].ele - points[i].ele;
        let uphill = d > 0.0 && de / d > 0.03;
        if uphill && run_start.is_none() {
            run_start = Some(i);
        } else if !uphill {
            if let Some(s) = run_start.take() {
                let mut dist = 0.0;
                let mut g = 0.0;
                for w in points[s..=i].windows(2) {
                    dist += haversine(&w[0], &w[1]);
                    let de = w[1].ele - w[0].ele;
                    if de > 0.0 {
                        g += de;
                    }
                }
                if dist >= 600.0 && g > 0.0 {
                    let start_km = (s as f64 / points.len() as f64 * distance / 1000.0).round();
                    let end_km = (i as f64 / points.len() as f64 * distance / 1000.0).round();
                    climbs.push((start_km, end_km, g, g / dist * 100.0));
                }
            }
        }
        i += 1;
    }

    let duration_sec = match (
        points.first().and_then(|p| p.time),
        points.last().and_then(|p| p.time),
    ) {
        (Some(a), Some(b)) if b > a => b - a,
        _ => 0,
    };
    let distance_km = distance / 1000.0;
    let avg_pace_sec = if distance_km > 0.1 && duration_sec > 0 {
        duration_sec as f64 / distance_km
    } else {
        0.0
    };

    Analysis {
        distance_km,
        gain_m: gain,
        loss_m: loss,
        min_ele: if min_ele.is_finite() { min_ele } else { 0.0 },
        max_ele: if max_ele.is_finite() { max_ele } else { 0.0 },
        duration_sec,
        avg_pace_sec,
        profile,
        splits,
        climbs,
        points: points.len(),
    }
}

/// Strategi race: target waktu (detik) atau target pace (detik/km) -> pace per km menyesuaikan grade.
pub fn strategy(a: &Analysis, target_sec: Option<f64>, target_pace: Option<f64>) -> Value {
    let base_pace = match (target_sec, target_pace) {
        (_, Some(p)) if p > 0.0 => p,
        (Some(t), _) if t > 0.0 && a.distance_km > 0.0 => t / a.distance_km,
        _ => {
            if a.avg_pace_sec > 0.0 {
                a.avg_pace_sec * 1.05
            } else {
                420.0
            }
        }
    };

    // faktor grade: naik ~9% pace per +1% grade, turun ~5% lebih cepat per -1%
    let factor = |grade: f64| -> f64 {
        let g = grade.clamp(-25.0, 25.0);
        if g >= 0.0 {
            1.0 + 0.09 * g
        } else {
            (1.0 + 0.05 * g).max(0.72)
        }
    };

    let mut plan = Vec::new();
    let mut total = 0.0;
    for s in &a.splits {
        let km_frac = (s.distance_m / 1000.0).min(1.0);
        let pace = base_pace * factor(s.grade_pct);
        total += pace * km_frac;
        plan.push(json!({
            "km": s.km,
            "grade_pct": (s.grade_pct * 10.0).round() / 10.0,
            "gain_m": s.gain_m.round(),
            "pace_sec": pace.round(),
            "cumulative_sec": total.round(),
            "note": if s.grade_pct > 4.0 { "jalan cepat / power-hike" }
                    else if s.grade_pct > 1.5 { "tanjakan: turunkan effort, jaga HR" }
                    else if s.grade_pct < -3.0 { "turun curam: kendalikan, jangan sprint" }
                    else { "steady" }
        }));
    }

    let est_total: f64 = plan.len() as f64 * 0.0 + total;
    let carbs_per_hour = 60.0;
    let fluid_per_hour = 500.0;

    json!({
        "base_pace_sec": base_pace.round(),
        "estimated_total_sec": est_total.round(),
        "splits": plan,
        "nutrition": {
            "carbs_g_per_hour": carbs_per_hour,
            "fluid_ml_per_hour": fluid_per_hour,
            "sodium_mg_per_hour": 400,
            "note": "mulai makan/minum sejak 30-45 menit pertama, jangan tunggu haus"
        },
        "pacing_rules": [
            "6 km pertama: tahan diri, jangan lebih cepat dari target (simpan glikogen)",
            "tanjakan >4%: power-hike, HR boleh naik ke zona 4 tapi jangan sampai mentok",
            "turun: manfaatkan gravitasi, tapi jaga langkah pendek & frekuensi tinggi",
            "10 km terakhir: baru boleh dorong jika masih ada sisa tenaga"
        ]
    })
}
