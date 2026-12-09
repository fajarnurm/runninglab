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
    pub synced_at: String,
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

    /// Simpan/ubah banyak aktivitas sekaligus (dedupe berdasarkan label_id).
    pub fn upsert(&mut self, rows: Vec<StoredActivity>) -> Result<usize> {
        let mut changed = 0usize;
        for row in rows {
            match self.items.iter_mut().find(|a| a.label_id == row.label_id) {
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

    pub fn list(&self, limit: usize) -> Vec<StoredActivity> {
        self.items.iter().take(limit).cloned().collect()
    }

    pub fn len(&self) -> usize {
        self.items.len()
    }

    pub fn summary(&self, days: i64) -> Summary {
        let cutoff = (chrono::Local::now() - chrono::Duration::days(days))
            .format("%Y-%m-%d")
            .to_string();
        let recent: Vec<&StoredActivity> = self
            .items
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
