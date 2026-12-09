//! Penyimpanan lokal aktivitas (JSON murni Rust, tanpa dependensi C).
use anyhow::{Context, Result};
use serde::{Deserialize, Serialize};
use std::path::PathBuf;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StoredActivity {
    pub label_id: String,
    pub sport_type: i64,
    pub date: String,
    pub sport: String,
    pub distance_km: f64,
    pub duration_sec: i64,
    pub pace_sec_per_km: f64,
    pub avg_hr: Option<i64>,
    pub calories: Option<i64>,
    #[serde(default)]
    pub gain_m: Option<i64>,
    #[serde(default)]
    pub loss_m: Option<i64>,
    /// true = sudah pernah dicek ke COROS (walau aktivitasnya tidak punya data elevasi)
    #[serde(default)]
    pub elev_checked: bool,
    /// asal data: "coros" atau "strava"
    #[serde(default = "default_source")]
    pub source: String,
    pub synced_at: String,
}

fn default_source() -> String {
    "coros".into()
}

pub struct Store {
    path: PathBuf,
    items: Vec<StoredActivity>,
}

impl Store {
    pub fn load(path: PathBuf) -> Self {
        let items = std::fs::read_to_string(&path)
            .ok()
            .and_then(|raw| serde_json::from_str::<Vec<StoredActivity>>(&raw).ok())
            .unwrap_or_default();
        Self { path, items }
    }

    fn persist(&self) -> Result<()> {
        if let Some(parent) = self.path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let tmp = self.path.with_extension("tmp");
        std::fs::write(&tmp, serde_json::to_vec_pretty(&self.items)?)
            .with_context(|| format!("gagal menulis {}", tmp.display()))?;
        std::fs::rename(&tmp, &self.path)?;
        Ok(())
    }

    /// Simpan/ubah banyak aktivitas sekaligus (dedupe berdasarkan source + label_id).
    pub fn upsert(&mut self, rows: Vec<StoredActivity>) -> Result<usize> {
        let mut changed = 0usize;
        for row in rows {
            match self
                .items
                .iter_mut()
                .find(|a| a.label_id == row.label_id && a.source == row.source)
            {
                Some(existing) => *existing = row,
                None => self.items.push(row),
            }
            changed += 1;
        }
        self.items.sort_by(|a, b| b.date.cmp(&a.date));
        self.persist()?;
        Ok(changed)
    }

    pub fn all(&self) -> Vec<StoredActivity> {
        self.items.clone()
    }

    /// Jumlah aktivitas per sumber data.
    pub fn counts(&self) -> (usize, usize) {
        let coros = self.items.iter().filter(|a| a.source == "coros").count();
        let strava = self.items.iter().filter(|a| a.source == "strava").count();
        (coros, strava)
    }

    /// Aktivitas menurut pilihan sumber: "coros", "strava", atau "both".
    /// Untuk "both", sesi yang sama di dua sumber digabung sekali (COROS diutamakan).
    pub fn view(&self, active: &str) -> Vec<StoredActivity> {
        let mut rows: Vec<StoredActivity> = match active {
            "strava" => self
                .items
                .iter()
                .filter(|a| a.source == "strava")
                .cloned()
                .collect(),
            "both" => self.items.clone(),
            _ => self
                .items
                .iter()
                .filter(|a| a.source == "coros")
                .cloned()
                .collect(),
        };
        if active == "both" {
            rows.sort_by(|a, b| {
                // COROS lebih dulu supaya versi COROS yang bertahan saat duplikat
                a.source
                    .cmp(&b.source)
                    .then_with(|| b.date.cmp(&a.date))
            });
            let mut seen: std::collections::HashSet<(String, i64)> =
                std::collections::HashSet::new();
            rows.retain(|a| {
                let key = (a.date.clone(), (a.distance_km * 10.0).round() as i64);
                seen.insert(key)
            });
        }
        rows.sort_by(|a, b| b.date.cmp(&a.date));
        rows
    }

    pub fn list(&self, limit: usize) -> Vec<StoredActivity> {
        self.items.iter().take(limit).cloned().collect()
    }

    pub fn len(&self) -> usize {
        self.items.len()
    }

    pub fn summary(&self, days: i64) -> Summary {
        Self::summary_of(&self.items, days)
    }

    pub fn summary_of(items: &[StoredActivity], days: i64) -> Summary {
        let cutoff = (chrono::Local::now() - chrono::Duration::days(days))
            .format("%Y-%m-%d")
            .to_string();
        let recent: Vec<&StoredActivity> = items
            .iter()
            .filter(|a| a.date.as_str() >= cutoff.as_str())
            .collect();

        let mut s = Summary::default();
        s.total_runs = recent.len() as i64;
        s.total_km = recent.iter().map(|a| a.distance_km).sum();
        s.total_seconds = recent.iter().map(|a| a.duration_sec).sum();
        let paces: Vec<f64> = recent
            .iter()
            .map(|a| a.pace_sec_per_km)
            .filter(|p| *p > 0.0)
            .collect();
        if !paces.is_empty() {
            s.avg_pace_sec = paces.iter().sum::<f64>() / paces.len() as f64;
        }
        let hrs: Vec<f64> = recent
            .iter()
            .filter_map(|a| a.avg_hr.map(|h| h as f64))
            .collect();
        if !hrs.is_empty() {
            s.avg_hr = hrs.iter().sum::<f64>() / hrs.len() as f64;
        }

        // Bucket per minggu ISO.
        use std::collections::BTreeMap;
        let mut buckets: BTreeMap<String, WeekBucket> = BTreeMap::new();
        for a in &recent {
            let key = week_key(&a.date);
            let entry = buckets.entry(key.clone()).or_insert(WeekBucket {
                week: key,
                runs: 0,
                km: 0.0,
                seconds: 0,
            });
            entry.runs += 1;
            entry.km += a.distance_km;
            entry.seconds += a.duration_sec;
        }
        s.weeks = buckets.into_values().collect();
        s
    }
}

fn week_key(date: &str) -> String {
    match chrono::NaiveDate::parse_from_str(date, "%Y-%m-%d") {
        Ok(d) => {
            use chrono::Datelike;
            format!("{}W{:02}", d.iso_week().year(), d.iso_week().week())
        }
        Err(_) => date.to_string(),
    }
}

#[derive(Debug, Serialize, Default)]
pub struct Summary {
    pub total_runs: i64,
    pub total_km: f64,
    pub total_seconds: i64,
    pub avg_pace_sec: f64,
    pub avg_hr: f64,
    pub weeks: Vec<WeekBucket>,
}

#[derive(Debug, Serialize)]
pub struct WeekBucket {
    pub week: String,
    pub runs: i64,
    pub km: f64,
    pub seconds: i64,
}

#[cfg(test)]
mod tests {
    use super::*;

    fn row(id: &str, source: &str, date: &str, km: f64) -> StoredActivity {
        StoredActivity {
            label_id: id.into(),
            sport_type: 100,
            date: date.into(),
            sport: "Outdoor Run".into(),
            distance_km: km,
            duration_sec: 1800,
            pace_sec_per_km: 500.0,
            avg_hr: Some(150),
            calories: None,
            gain_m: Some(10),
            loss_m: Some(10),
            elev_checked: true,
            source: source.into(),
            synced_at: "2026-12-09 10:00:00".into(),
        }
    }

    fn store_with(rows: Vec<StoredActivity>) -> Store {
        Store {
            path: std::path::PathBuf::from("/tmp/unused-store-test.json"),
            items: rows,
        }
    }

    #[test]
    fn filter_per_sumber() {
        let s = store_with(vec![
            row("1", "coros", "2026-12-08", 5.0),
            row("strava-9", "strava", "2026-12-07", 8.0),
            row("strava-10", "strava", "2026-12-09", 10.0),
        ]);
        assert_eq!(s.view("coros").len(), 1);
        assert_eq!(s.view("strava").len(), 2);
        assert_eq!(s.counts(), (1, 2));
    }

    #[test]
    fn both_menggabung_tanpa_dobel() {
        let s = store_with(vec![
            row("1", "coros", "2026-12-08", 5.0),
            row("strava-9", "strava", "2026-12-08", 5.0),
            row("strava-10", "strava", "2026-12-09", 10.0),
        ]);
        let both = s.view("both");
        assert_eq!(both.len(), 2, "sesi dobel harus jadi satu");
        let dup = both.iter().find(|a| a.date == "2026-12-08").unwrap();
        assert_eq!(dup.source, "coros", "COROS diutamakan");
    }

    #[test]
    fn upsert_tidak_menimpa_lintas_sumber() {
        let mut s = store_with(vec![row("1", "coros", "2026-12-08", 5.0)]);
        s.upsert(vec![row("1", "strava", "2026-12-08", 5.0)]).unwrap();
        assert_eq!(s.len(), 2, "id sama beda sumber = dua baris");
    }
}
