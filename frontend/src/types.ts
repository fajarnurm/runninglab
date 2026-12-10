export type ProviderStatus = {
  connected: boolean;
  athlete?: string | null;
  athlete_id?: number | null;
  expires_at?: number;
};

export type AuthStatus = {
  connected: boolean;
  scope?: string;
  expires_at?: number;
  expired?: boolean;
  issuer?: string;
  user?: string | null;
  providers?: {
    coros?: ProviderStatus;
    strava?: ProviderStatus;
  };
};

export type TrackResp = {
  available: boolean;
  points?: [number, number, number, number][];
  reason?: string;
  distance_km?: number;
  gain_m?: number;
  source?: string;
  matched_from?: string;
};

export type Activity = {
  label_id: string | null;
  source?: string;
  sport_type: number;
  sport: string;
  date: string;
  distance_km: number;
  duration_sec: number;
  pace_sec_per_km: number;
  avg_hr: number | null;
  calories: number | null;
  gain_m?: number | null;
  loss_m?: number | null;
  synced_at?: string;
};

export type RunsResp = {
  kind: string;
  days: number;
  summary: {
    runs: number;
    km: number;
    total_seconds: number;
    avg_pace_sec: number;
    avg_hr: number;
    longest_km: number;
    total_gain_m: number;
    sessions_with_elevation: number;
  };
  weekly: { week: string; runs: number; km: number; seconds: number }[];
  rows: Activity[];
};

export type TrendBucket = {
  key: string;
  runs: number;
  km: number;
  seconds: number;
  avg_pace_sec: number;
  avg_hr: number;
  gain_m: number;
};

export type Wellness = {
  daily: {
    rhr: number | null;
    hrv_baseline: number | null;
    days: {
      date: string;
      steps?: number;
      calories?: number;
      exercise_sec?: number;
      stress?: number;
      sleep_total_sec?: number;
      deep_sec?: number;
      light_sec?: number;
      rem_sec?: number;
      awake_sec?: number;
      sleep_hr_avg?: number;
    }[];
  };
  sleep: {
    date: string;
    score?: number;
    total_sec?: number;
    deep_pct?: number;
    light_pct?: number;
    rem_pct?: number;
    awake_sec?: number;
  }[];
  hrv: {
    date: string;
    hrv?: number;
    assessment?: string;
    normal_low?: number;
    normal_high?: number;
    baseline?: number;
  }[];
  rhr: { date: string; bpm: number }[];
  fitness: {
    vo2max?: number;
    running_level?: number;
    threshold_pace_sec?: number;
    predict_5k_sec?: number;
    predict_10k_sec?: number;
    predict_hm_sec?: number;
    predict_marathon_sec?: number;
  };
  recovery: { recovery_pct?: number; level?: string; full_recovery_sec?: number };
  load: { date: string; comment?: string; short_load?: number; long_load?: number; ratio?: number }[];
  stress: { date: string; stress: number }[];
  errors: string[];
};

export type Session = {
  day: string;
  title: string;
  type: string;
  purpose: string;
  structure: string;
  target: string;
  workout?: any;
};

export type Recommendation = {
  goal: string;
  focus: string;
  metrics: {
    vo2max: number;
    threshold_pace_sec: number;
    predicted_5k_pace_sec: number;
    easy_pace_sec: number;
    weekly_km_avg: number;
    ramp_pct: number;
    recovery_pct: number;
  };
  assessment: string[];
  sessions: Session[];
  rules: string[];
};

export type RouteOut = {
  route: {
    points: number;
    distance_km: number;
    gain_m: number;
    loss_m: number;
    min_ele: number;
    max_ele: number;
    duration_sec: number;
    avg_pace_sec: number;
    profile: [number, number][];
    climbs: { start_km: number; end_km: number; gain_m: number; avg_grade_pct: number }[];
    splits: { km: number; gain_m: number; loss_m: number; grade_pct: number }[];
  };
  strategy: {
    base_pace_sec: number;
    estimated_total_sec: number;
    splits: {
      km: number;
      grade_pct: number;
      gain_m: number;
      pace_sec: number;
      cumulative_sec: number;
      note: string;
    }[];
    nutrition: {
      carbs_g_per_hour: number;
      fluid_ml_per_hour: number;
      sodium_mg_per_hour: number;
      note: string;
    };
    pacing_rules: string[];
  };
};

export type LeaderRow = {
  rank: number;
  athlete: string;
  distance_km: number;
  runs: number;
  longest_km: number;
  avg_pace_sec: number;
  elev_gain_m: number;
};

export type LeaderboardResp = {
  club: { id: string; name: string };
  period: { label: string; start: string; end: string };
  active_members: number;
  rows: LeaderRow[];
  me: string | null;
};

export type ClubMe = {
  club?: { id: string; name: string };
  joined: boolean;
  display_name: string | null;
  member_count?: number;
  members?: string[];
};
