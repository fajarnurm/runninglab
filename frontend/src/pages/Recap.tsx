import { api } from "../api";
import type { Activity as CorosActivity } from "../types";
import { buildTrack } from "../recapSplits";
import { distance, type Point } from "../recap";
import { acceptsShareImport } from "../recapShare";
import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { activityCalendarDate, withGpxZone, type GpxZone, readRecapFile, totals, type RecapActivity, type Sport } from "../recap";
import { drawRecap, drawVideoCredit, prepareScene, recapDuration, recapDurationRange, recapPulseTime, DARK_BACKGROUND, type RecapBackgroundMode, type RecapDesign } from "../recapCanvas";
import { DEFAULT_PALETTE, PALETTE_PRESETS, type RecapPalette } from "../recapFlight";
import { canvasPng, downloadBlob, exportRecapVideo, pulsePng } from "../recapExport";
import { createOpenFreeMapRouteImage, type RecapMapStyle } from "../recapOpenFreeMap";
import "./recap.css";

function useLocalMedia(file: File | null) {
  const [media, setMedia] = useState<HTMLImageElement | HTMLVideoElement | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    setMedia(null); setError("");
    if (!file) return;
    const url = URL.createObjectURL(file);
    const isVideo = file.type.startsWith("video/");
    const element = isVideo ? document.createElement("video") : new Image();
    const ready = () => setMedia(element);
    const fail = () => setError("This media cannot be read by this browser.");
    element.addEventListener(isVideo ? "loadeddata" : "load", ready);
    element.addEventListener("error", fail);
    if (element instanceof HTMLVideoElement) {
      element.muted = true; element.loop = true; element.playsInline = true; element.preload = "auto";
    }
    element.src = url;
    return () => {
      element.removeEventListener(isVideo ? "loadeddata" : "load", ready);
      element.removeEventListener("error", fail);
      if (element instanceof HTMLVideoElement) { element.pause(); element.removeAttribute("src"); element.load(); }
      URL.revokeObjectURL(url);
    };
  }, [file]);
  return { media, error };
}
function fileKey(file: File) {
  return `${file.name}:${file.size}:${file.lastModified}`;
}

type OutputMode = "recap" | "share";

export default function RecapPage() {
  const [mode, setMode] = useState<OutputMode | null>(null);
  const [choice, setChoice] = useState<OutputMode>("recap");
  const [wizardStep, setWizardStep] = useState(0);
  const [wizardDirection, setWizardDirection] = useState<"forward" | "back">("forward");
  const [gpxZone, setGpxZone] = useState<GpxZone>("WIB");
  const [activities, setActivities] = useState<{ key: string; data: RecapActivity }[]>([]);
  const [name, setName] = useState("");
  const [label, setLabel] = useState("Running Journey");
  const [shareTitle, setShareTitle] = useState("DAILY ACTIVITY");
  const [footer, setFooter] = useState("Every Activity Counts");
  const [year, setYear] = useState(String(new Date().getFullYear()));
  const [profileFile, setProfileFile] = useState<File | null>(null);
  const [backgroundFile, setBackgroundFile] = useState<File | null>(null);
  const [backgroundZoom, setBackgroundZoom] = useState(1);
  const [backgroundPan, setBackgroundPan] = useState<Point>([0, 0]);
  const [backgroundMode, setBackgroundMode] = useState<RecapBackgroundMode>("light");
  const [mapImage, setMapImage] = useState<HTMLImageElement | null>(null);
  const [mapRoute, setMapRoute] = useState<Point[][] | null>(null);
  const [mapGradient, setMapGradient] = useState(false);
  const [mapStyle, setMapStyle] = useState<RecapMapStyle>("light");
  const [mapForKey, setMapForKey] = useState("");
  const [mapBusy, setMapBusy] = useState(false);
  const [mapError, setMapError] = useState("");
  const mapDispose = useRef<(() => void) | null>(null);
  const mapAbort = useRef<AbortController | null>(null);
  const backgroundDrag = useRef<{ pointerId: number; x: number; y: number; panX: number; panY: number } | null>(null);
  const lightColors = useRef({ paper: DEFAULT_PALETTE.paper, apricot: DEFAULT_PALETTE.apricot, other: DEFAULT_PALETTE.other });
  const [audioFile, setAudioFile] = useState<File | null>(null);
  const [sound, setSound] = useState(false);
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [importing, setImporting] = useState(false);
  const [corosBusy, setCorosBusy] = useState(false);
  const [corosConnected, setCorosConnected] = useState(false);
  const [corosRows, setCorosRows] = useState<CorosActivity[]>([]);
  const [corosRouteNote, setCorosRouteNote] = useState("");
  const [progress, setProgress] = useState<number | null>(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [formVersion, setFormVersion] = useState(0);
  const [template, setTemplate] = useState<"circle" | "flight" | "routeflight">("circle");
  const [palette, setPalette] = useState<RecapPalette>({ ...DEFAULT_PALETTE });
  const [preset, setPreset] = useState("Classic sport");
  const [durationSeconds, setDurationSeconds] = useState<number | null>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const abort = useRef<AbortController | null>(null);
  const currentKeys = useRef(new Set<string>());
  const profile = useLocalMedia(profileFile);
  const background = useLocalMedia(backgroundFile);
  const selected = useMemo(() => activities.map((a) => withGpxZone(a.data, gpxZone)).filter((a) =>
    mode === "share" || !activityCalendarDate(a) || !/^\d{4}$/.test(year) || activityCalendarDate(a)?.slice(0, 4) === year), [activities, year, mode, gpxZone]);
  const mapActivityKey = activities[0]?.key;
  const mapRequestKey = mapActivityKey ? `${mapActivityKey}:${mapStyle}` : "";
  const shareRace = mode === "share" ? activities[0]?.data.race : undefined;
  const effectiveShareTitle = shareRace ? shareRace.name : shareTitle;
  const scene = useMemo(() => prepareScene(selected), [selected]);
  const summary = useMemo(() => totals(scene.activities), [scene]);
  const design: RecapDesign = useMemo(() => ({
    name, label, footer, year, template, palette, kind: mode ?? "recap", shareTitle: effectiveShareTitle.trim() || (shareRace ? "RACE" : "DAILY ACTIVITY"), durationSeconds: durationSeconds ?? undefined,
    profile: profile.media instanceof HTMLImageElement ? profile.media : null,
    background: backgroundMode === "media" ? background.media : backgroundMode === "map" && mapForKey === mapRequestKey ? mapImage : null, backgroundMode,
    mapRoute: backgroundMode === "map" && mapForKey === mapRequestKey ? mapRoute : null,
    mapGradient,
    mapStyle,
    backgroundZoom,
    backgroundPan,
  }), [name, label, footer, year, template, palette, durationSeconds, profile.media, background.media, backgroundMode, mapImage, mapRoute, mapGradient, mapStyle, backgroundZoom, backgroundPan, mapForKey, mapRequestKey, mode, effectiveShareTitle, shareRace]);
  const duration = recapDuration(scene, design);
  const durationRange = recapDurationRange(scene, template);
  const pulseTime = recapPulseTime(scene, design);
  const wizardSteps = ["Upload activities", "Design", "Background", "Sound", "Preview & export"];

  function goToWizardStep(next: number) {
    setWizardDirection(next >= wizardStep ? "forward" : "back");
    setWizardStep(Math.max(0, Math.min(wizardSteps.length - 1, next)));
    setError("");
    setMessage("");
  }

  useEffect(() => {
    let active = true;
    void api.authStatus().then(status => {
      if (active) setCorosConnected(!!status.providers?.coros?.connected);
    }).catch(() => { if (active) setCorosConnected(false); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (backgroundMode !== "map" || mode !== "share" || template !== "circle" || !mapActivityKey) {
      mapAbort.current?.abort();
      return;
    }
    if (mapForKey === mapRequestKey && mapImage && mapRoute) return;
    void generateRouteMap();
    return () => mapAbort.current?.abort();
  }, [backgroundMode, mode, template, mapRequestKey, mapForKey, mapImage, mapRoute]);

  useEffect(() => { setTime((t) => Math.min(t, duration)); }, [duration]);

  useEffect(() => {
    const ctx = canvas.current?.getContext("2d");
    if (!ctx) return;
    const paint = () => {
      drawRecap(ctx, scene, design, time);
      drawVideoCredit(ctx, scene, design);
    };
    const video = design.background instanceof HTMLVideoElement ? design.background : null;
    if (video && Number.isFinite(video.duration) && video.duration > 0) {
      if (playing) {
        void video.play().catch(() => undefined);
        paint();
      } else {
        video.pause();
        const target = Math.min(time % video.duration, Math.max(0, video.duration - 0.001));
        video.addEventListener("seeked", paint);
        if (Math.abs(video.currentTime - target) > 0.001) video.currentTime = target;
        else paint();
        return () => video.removeEventListener("seeked", paint);
      }
    } else paint();
  }, [scene, design, time, playing]);

  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    let last: number | null = null;
    const tick = (now: number) => {
      if (last !== null) {
        const delta = (now - last) / 1000;
        setTime((t) => {
          const next = Math.min(duration, t + delta);
          if (next >= duration) setPlaying(false);
          return next;
        });
      }
      last = now;
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, duration]);

  useEffect(() => () => abort.current?.abort(), []);
  useEffect(() => () => { mapAbort.current?.abort(); mapDispose.current?.(); }, []);

  async function loadCorosActivities() {
    setError(""); setMessage(""); setCorosBusy(true);
    try {
      const status = await api.authStatus();
      if (!status.providers?.coros?.connected) throw new Error("Connect your COROS account from Connections first.");
      setMessage("Syncing COROS activities…");
      await api.sync(730);
      const result = await api.recapCorosActivities();
      setCorosRows(result.rows);
      setMessage(result.rows.length ? result.rows.length + " COROS activities ready to select." : "No COROS activities found. Sync from Connections first.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load COROS activities.");
    } finally { setCorosBusy(false); }
  }

  async function selectCorosActivity(labelId: string) {
    const row = corosRows.find(a => a.label_id === labelId);
    if (!row || activities.length) return;
    setError(""); setMessage(""); setCorosRouteNote(""); setImporting(true);
    const sport: Sport = /run|jog/i.test(row.sport) ? "run" : /bike|cycl|ride/i.test(row.sport) ? "bike" : /swim/i.test(row.sport) ? "swim" : "other";
    const date = row.date ? new Date(row.date.includes("T") ? row.date : row.date.replace(" ", "T") + "Z") : null;
    let data: RecapActivity = {
      file: "COROS · " + row.sport, date, calendarDate: row.date?.slice(0, 10) ?? null,
      distanceM: Number.isFinite(row.distance_km) ? row.distance_km * 1000 : null,
      durationSec: Number.isFinite(row.duration_sec) ? row.duration_sec : null,
      gainM: row.gain_m ?? null, segments: [], sport,
    };
    try {
      const response = await api.track(labelId, "coros");
      if (response.available && response.points?.length) {
        const points = response.points.filter(p => p.every(Number.isFinite));
        const groups: typeof points[] = [];
        let current: typeof points = [];
        for (const p of points) {
          const previous = current.at(-1);
          if (previous && ((p[3] - previous[3] > 30) || distance([previous[0], previous[1]], [p[0], p[1]]) > 200)) {
            if (current.length > 1) groups.push(current);
            current = [];
          }
          current.push(p);
        }
        if (current.length > 1) groups.push(current);
        const segments: Point[][] = groups.map(group => group.map(p => [p[0], p[1]]));
        const startMs = date?.getTime() ?? 0;
        const track = buildTrack(groups.map(group => group.map(p => ({
          point: [p[0], p[1]] as Point, metres: null, time: startMs + p[3] * 1000, elevation: p[2], hr: null,
        }))));
        data = { ...data, segments, track, distanceM: (response.distance_km ?? row.distance_km) * 1000,
          gainM: response.gain_m ?? row.gain_m ?? null };
        if (response.matched_from) setCorosRouteNote("Route matched from a Strava activity with the same date and COROS distance.");
      } else {
        setCorosRouteNote(response.reason ?? "GPS route is unavailable for this activity. You can still share its summary.");
      }
    } catch (e) {
      setCorosRouteNote("Could not load route. " + (e instanceof Error ? e.message : ""));
    }
    const key = "coros:" + labelId;
    currentKeys.current.clear(); currentKeys.current.add(key);
    setActivities([{ key, data }]); setTime(0); setPlaying(false);
    setMessage("COROS activity loaded into Daily Activity.");
    setImporting(false);
  }
  async function importFiles(files: FileList | null) {
    if (!files?.length) return;
    setError(""); setMessage(""); setImporting(true);
    const added: { key: string; data: RecapActivity }[] = [];
    const issues: string[] = [];
    for (const source of Array.from(files)) {
      let contents: File[];
      try {
        contents = /\.zip$/i.test(source.name)
          ? await (await import("../recapZip")).readActivityArchive(source)
          : [source];
      } catch (e) {
        issues.push(`${source.name}: ${e instanceof Error ? e.message : "Could not read ZIP file"}`);
        continue;
      }
      if (mode === "share" && !acceptsShareImport(activities.length + added.length, contents.length)) {
        issues.push("Daily Activity accepts one activity. Remove the current activity or select a file containing only one activity.");
        continue;
      }
      for (const [index, file] of contents.entries()) {
        const key = source === file ? fileKey(file) : `${fileKey(source)}:${index}:${file.name}`;
        if (currentKeys.current.has(key)) { issues.push(`${file.name}: sudah ditambahkan`); continue; }
        try {
          const data = await readRecapFile(file);
          currentKeys.current.add(key);
          added.push({ key, data });
        } catch (e) {
          issues.push(`${file.name}: ${e instanceof Error ? e.message : "Could not read file"}`);
        }
      }
    }
    setActivities((old) => [...old, ...added]);
    setImporting(false);
    if (added.length) setMessage(`${added.length} file ditambahkan.`);
    if (issues.length) setError(issues.join(" · "));
  }

  function remove(key: string) {
    currentKeys.current.delete(key);
    setActivities((old) => old.filter((a) => a.key !== key));
  }

  function updateActivity(key: string, patch: Partial<RecapActivity>) {
    setActivities((old) => old.map((a) => a.key === key ? { ...a, data: { ...a.data, ...patch } } : a));
    setPlaying(false);
  }

  function changeBackgroundMode(next: RecapBackgroundMode) {
    const wasDark = backgroundMode === "dark" || backgroundMode === "transparent";
    const isDark = next === "dark" || next === "transparent";
    if (!wasDark && isDark) {
      lightColors.current = { paper: palette.paper, apricot: palette.apricot, other: palette.other };
      setPalette((p) => ({ ...p, ...DARK_BACKGROUND }));
    } else if (wasDark && !isDark) {
      setPalette((p) => ({ ...p, ...lightColors.current }));
    }
    setBackgroundMode(next);
    if (next !== "media") setBackgroundFile(null);
  }

  async function generateRouteMap() {
    const row = activities[0];
    if (!row) return;
    mapAbort.current?.abort();
    const controller = new AbortController();
    mapAbort.current = controller;
    setMapBusy(true); setMapError(""); setMessage("");
    try {
      const result = await createOpenFreeMapRouteImage(row.data, mapStyle, controller.signal);
      mapDispose.current?.(); mapDispose.current = result.dispose;
      setMapImage(result.image); setMapRoute(result.route); setMapForKey(`${row.key}:${mapStyle}`);
    } catch (e) {
      if (!controller.signal.aborted) setMapError(e instanceof Error ? e.message : "Could not create route map.");
    } finally {
      if (mapAbort.current === controller) { mapAbort.current = null; setMapBusy(false); }
    }
  }

  function beginBackgroundDrag(event: ReactPointerEvent<HTMLCanvasElement>) {
    if (backgroundMode !== "media" || !background.media) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    backgroundDrag.current = {
      pointerId: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      panX: backgroundPan[0],
      panY: backgroundPan[1],
    };
  }

  function moveBackgroundDrag(event: ReactPointerEvent<HTMLCanvasElement>) {
    const drag = backgroundDrag.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const rect = event.currentTarget.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    setBackgroundPan([
      drag.panX + (event.clientX - drag.x) * 1080 / rect.width,
      drag.panY + (event.clientY - drag.y) * 1920 / rect.height,
    ]);
  }

  function endBackgroundDrag(event: ReactPointerEvent<HTMLCanvasElement>) {
    if (backgroundDrag.current?.pointerId !== event.pointerId) return;
    backgroundDrag.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
  }

  function applyPreset(next: string) {
    setPreset(next);
    const base = PALETTE_PRESETS[next];
    if (!base) return;
    const { paper, apricot, other } = base;
    lightColors.current = { paper, apricot, other };
    const dark = backgroundMode === "dark" || backgroundMode === "transparent";
    setPalette({ ...base, ...(dark ? DARK_BACKGROUND : {}) });
  }

  function clearSession() {
    mapAbort.current?.abort(); mapDispose.current?.(); mapDispose.current = null;
    setMapImage(null); setMapRoute(null); setMapForKey(""); setMapError(""); setMapBusy(false); setMapGradient(false); setMapStyle("light");
    currentKeys.current.clear();
    setActivities([]); setCorosRows([]); setCorosRouteNote(""); setGpxZone("WIB"); setProfileFile(null); setBackgroundFile(null); setBackgroundZoom(1); setBackgroundPan([0, 0]); setAudioFile(null);
    setName(""); setLabel(mode === "share" ? "Daily Activity" : "Running Journey");
    setShareTitle("DAILY ACTIVITY"); setFooter("Every Activity Counts");
    setYear(String(new Date().getFullYear())); setSound(false); setTime(0);
    setTemplate("circle"); setPalette({ ...DEFAULT_PALETTE }); setPreset("Classic sport");
    setBackgroundMode("light");
    lightColors.current = { paper: DEFAULT_PALETTE.paper, apricot: DEFAULT_PALETTE.apricot, other: DEFAULT_PALETTE.other };
    setDurationSeconds(null);
    setFormVersion((v) => v + 1);
  }

  async function savePng() {
    if (!canvas.current) return;
    setPlaying(false); setError("");
    try {
      const ctx = canvas.current.getContext("2d");
      if (!ctx) throw new Error("Canvas is unavailable.");
      drawRecap(ctx, scene, design, time);
      const png = await canvasPng(canvas.current);
      drawRecap(ctx, scene, design, time);
      drawVideoCredit(ctx, scene, design);
      downloadBlob(png, `runninglab-${year}-${time.toFixed(2)}.png`);
      clearSession(); setMessage("PNG created. Session data has been cleared.");
    }
    catch (e) { setError((e as Error).message); }
  }

  async function saveVideo() {
    setPlaying(false); setError(""); setMessage(""); setProgress(0);
    const controller = new AbortController();
    abort.current = controller;
    try {
      const blob = await exportRecapVideo(scene, design, { enabled: sound, file: audioFile }, setProgress, controller.signal);
      downloadBlob(blob, `runninglab-${year}-${sound ? "sound" : "silent"}.mp4`);
      setMessage("MP4 video created. Session data has been cleared.");
    } catch (e) {
      setError(controller.signal.aborted ? "Export cancelled." : (e as Error).message);
    } finally {
      abort.current = null; setProgress(null); clearSession();
    }
  }

  async function savePackage() {
    setPlaying(false); setError(""); setMessage(""); setProgress(0);
    const controller = new AbortController();
    abort.current = controller;
    try {
      const { zipSync } = await import("fflate");
      const png = await pulsePng(scene, design);
      const silent = await exportRecapVideo(scene, design, { enabled: false, file: null },
        (p) => setProgress(p / (sound ? 2 : 1)), controller.signal);
      const files: Record<string, Uint8Array> = {
        [`runninglab-${year}-pulse.png`]: new Uint8Array(await png.arrayBuffer()),
        [`runninglab-${year}-silent.mp4`]: new Uint8Array(await silent.arrayBuffer()),
      };
      if (sound) {
        const voiced = await exportRecapVideo(scene, design, { enabled: true, file: audioFile },
          (p) => setProgress(0.5 + p / 2), controller.signal);
        files[`runninglab-${year}-sound.mp4`] = new Uint8Array(await voiced.arrayBuffer());
      }
      if (controller.signal.aborted) throw new Error("Export cancelled.");
      const zip = zipSync(files, { level: 0 });
      downloadBlob(new Blob([zip.buffer as ArrayBuffer], { type: "application/zip" }), `runninglab-${year}.zip`);
      setMessage("Package created. Session data has been cleared.");
    } catch (e) {
      setError(controller.signal.aborted ? "Export cancelled. Session data has been cleared." : (e as Error).message);
    } finally {
      abort.current = null; setProgress(null); clearSession();
    }
  }

  function changeMode() {
    if (activities.length && !window.confirm("Changing mode will clear this session data. Continue?")) return;
    clearSession(); setMode(null); setChoice("recap"); setWizardStep(0); setError(""); setMessage(""); setPlaying(false);
  }

  const missing = [
    ["distance", scene.activities.filter((a) => a.distanceM === null).length],
    ["duration", scene.activities.filter((a) => a.durationSec === null).length],
    ["elevation", scene.activities.filter((a) => a.gainM === null).length],
  ].filter(([, count]) => Number(count) > 0);
  const mediaReady = (!profileFile || !!profile.media) && (backgroundMode !== "media" || !!background.media) &&
    (backgroundMode !== "map" || (!!mapImage && mapForKey === mapRequestKey));

  if (!mode) return (
    <div className="recap-mode-selection">
      <section className="card recap-mode-picker">
        <h2>Choose an output</h2>
        <p className="muted">Choose what you want to create and how many activities to upload.</p>
        <div className="recap-mode-options" role="radiogroup" aria-label="Output type">
          {([
            ["recap", "Year of Sport Recap", "Combine multiple activities into one yearly recap. You can also start with a single activity."],
            ["share", "Daily Activity", "Create an image or video for one activity, such as a run or ride."],
          ] as const).map(([value, title, description]) => (
            <label key={value} className={choice === value ? "recap-mode-selected" : ""}>
              <input type="radio" name="output-mode" value={value} checked={choice === value} onChange={() => setChoice(value)} />
              <span><strong>{title}</strong><small>{description}</small></span>
            </label>
          ))}
        </div>
        <button type="button" onClick={() => { setMode(choice); setWizardStep(0); setLabel(choice === "share" ? "Daily Activity" : "Running Journey"); }}>
          Next
        </button>
      </section>
    </div>
  );

  return (
    <div className={`recap-workspace${wizardStep >= 1 ? " is-previewing" : ""}`}>
      <div className="recap-settings">
        <div className="recap-mode-bar">
          <strong>{mode === "share" ? "Daily Activity" : "Year of Sport Recap"}</strong>
          <button type="button" className="ghost" disabled={progress !== null || importing} onClick={changeMode}>Change mode</button>
        </div>
        <nav className="recap-wizard-progress" aria-label="Recap setup progress">
          {wizardSteps.map((title, index) => (
            <button key={title} type="button" className={index === wizardStep ? "active" : index < wizardStep ? "complete" : ""}
              aria-label={`Step ${index + 1}: ${title}${index < wizardStep ? ", completed; go back" : index === wizardStep ? ", current step" : ", upcoming"}`}
              aria-current={index === wizardStep ? "step" : undefined} onClick={() => index < wizardStep && goToWizardStep(index)}
              disabled={index >= wizardStep}>
              <span>{index < wizardStep ? "✓" : index + 1}</span><small>{title}</small>
            </button>
          ))}
        </nav>
        <div key={wizardStep} className={`recap-wizard-panel is-${wizardDirection}`}>
        {wizardStep === 0 && <section className="card">
          <h3>Activity files</h3>
          <p className="muted recap-step-intro">Start by adding the activities you want to include. You can review them before continuing.</p>
          <p className="muted">{mode === "share"
            ? "Upload one FIT or GPX activity, or a ZIP containing one activity."
            : "Upload one or more FIT, GPX, or ZIP files to create a recap."} Files are processed in your browser.</p>
          <div className="recap-fields">
            <label>GPX time zone <select value={gpxZone} disabled={progress !== null}
              onChange={(e) => setGpxZone(e.target.value as GpxZone)}>
              <option value="WIB">WIB (UTC+7)</option><option value="WITA">WITA (UTC+8)</option><option value="WIT">WIT (UTC+9)</option>
            </select></label>
          </div>
          <p className="muted">GPX timestamps in UTC are converted to this time zone. Timestamps without a zone use the selected local time.</p>
          {mode === "share" && corosConnected && <div className="recap-coros-picker">
            <button type="button" className="ghost" disabled={corosBusy || importing || activities.length > 0}
              onClick={() => void loadCorosActivities()}>
              {corosBusy ? "Loading COROS activities…" : "Choose an activity from COROS"}
            </button>
            {corosRows.length > 0 && <label>COROS activities
              <select value={activities[0]?.key.startsWith("coros:") ? activities[0].key.slice(6) : ""}
                disabled={importing || activities.length > 0}
                onChange={e => { if (e.target.value) void selectCorosActivity(e.target.value); }}>
                <option value="">Choose an activity</option>
                {corosRows.map(row => <option key={row.label_id} value={row.label_id ?? ""}>
                  {row.date?.slice(0, 10)} · {row.sport} · {row.distance_km.toFixed(2)} km · {Math.round(row.duration_sec / 60)} min
                </option>)}
              </select>
            </label>}
            {corosRouteNote && <small className="muted">{corosRouteNote}</small>}
            <small className="muted">Loads COROS activities from the last two years. Local files can still be used for activities that have not synced.</small>
          </div>}
          <label className="recap-file">
            <span>Add FIT / GPX / ZIP files</span>
            <input type="file" accept=".fit,.gpx,.zip,application/gpx+xml,application/zip,application/octet-stream" multiple={mode === "recap"} disabled={importing || progress !== null || (mode === "share" && activities.length > 0)}
              onChange={(e) => { void importFiles(e.currentTarget.files); e.currentTarget.value = ""; }} />
          </label>
          {importing && <p role="status">Reading files…</p>}
          {activities.length > 0 && (
            <ul className="recap-files">
              {activities.map(({ key, data }) => (
                <li key={key}>
                  <div className="recap-activity">
                    <span>{data.file} <small>{data.segments.length ? "GPS" : "No GPS"}</small></span>
                    {(template !== "circle" || mode === "share") && <div className="recap-activity-options">
                      <label>Sport <select disabled={progress !== null} value={data.sport ?? "other"}
                        onChange={(e) => updateActivity(key, { sport: e.target.value as Sport })}>
                        <option value="run">Run</option><option value="bike">Bike</option><option value="swim">Swim</option><option value="other">Other</option>
                      </select></label>
                      {!data.segments.length && data.sport && data.sport !== "other" && <label>
                        <input type="checkbox" disabled={progress !== null} checked={!!data.indoor}
                          onChange={(e) => updateActivity(key, { indoor: e.target.checked })} /> Indoor illustration
                      </label>}
                      <label><input type="checkbox" disabled={progress !== null} checked={!!data.race}
                        onChange={(e) => updateActivity(key, { race: e.target.checked ? { name: "", priority: false } : undefined })} /> Race</label>
                      {data.race && <><label>Race name <input disabled={progress !== null} value={data.race.name} placeholder="Race name"
                        onChange={(e) => updateActivity(key, { race: { ...data.race!, name: e.target.value } })} /></label>
                        <label><input type="checkbox" disabled={progress !== null} checked={data.race.priority}
                          onChange={(e) => updateActivity(key, { race: { ...data.race!, priority: e.target.checked } })} /> Main race</label>
                        <small>{activityCalendarDate(withGpxZone(data, gpxZone)) ?? "Date N/A"} · {data.distanceM === null ? "Distance N/A" : `${(data.distanceM / 1000).toFixed(2)} km`} · {data.durationSec === null ? "Time N/A" : `${Math.round(data.durationSec)} sec`}</small></>}
                    </div>}
                  </div>
                  <button className="ghost" type="button" disabled={progress !== null} onClick={() => remove(key)}
                    aria-label={`Remove ${data.file}`}>Remove</button>
                </li>
              ))}
            </ul>
          )}
          {summary.count > 0 && (
            <p className="muted">{summary.count} activities, {scene.routeIndices.length} GPS routes.
              {activities.length > selected.length && ` ${activities.length - selected.length} files outside the selected year.`}
              {selected.some((a) => !a.date) && ` ${selected.filter((a) => !a.date).length} files without a date are still included.`}
              {missing.length > 0 && ` Totals include recorded values only. Missing data: ${missing.map(([k, n]) => `${k} (${n})`).join(", ")}.`}
            </p>
          )}
        </section>}
        <fieldset key={formVersion} disabled={progress !== null} className="recap-fieldset">
          {wizardStep === 1 && <section className="card">
            <h3>{mode === "share" ? "Daily Activity settings" : "Year of Sport Recap settings"}</h3>
            <p className="muted recap-step-intro">Choose the animation and add the details you want people to see.</p>
            <div className="recap-fields">
              {mode === "recap" ? <label>Template <select value={template} onChange={(e) => {
                const next = e.target.value as "circle" | "flight" | "routeflight";
                setTemplate(next); setPlaying(false); setDurationSeconds(null);
                if (next !== "circle" && backgroundMode === "map") setBackgroundMode("light");
                setTime(recapPulseTime(scene, { ...design, template: next, durationSeconds: undefined }));
              }}><option value="circle">Circle</option><option value="flight">Flight &amp; Globe</option><option value="routeflight">Route Flight</option></select></label>
                : <p className="muted recap-template-note">Daily Activity uses the Circle template.</p>}
              {mode === "recap" && template === "routeflight" && <small className="muted">The camera flies through the 3D routes, highlights up to four activities, then gathers the routes into a globe.</small>}
              <label>Animation duration <select value={durationSeconds === null ? "auto" : "custom"} onChange={(e) => {
                setPlaying(false); setDurationSeconds(e.target.value === "auto" ? null : duration);
              }}><option value="auto">Automatic</option><option value="custom">Custom</option></select></label>
              {durationSeconds !== null && <label className="recap-duration">{duration} sec
                <input type="range" min={durationRange.min} max={durationRange.max} step="1" value={duration}
                  onChange={(e) => { setPlaying(false); setDurationSeconds(Number(e.target.value)); }} />
              </label>}
              <label>Name <input value={name} maxLength={40} placeholder="Athlete name" onChange={(e) => setName(e.target.value)} /></label>
              {mode === "share" && <label>Activity title
                <input value={effectiveShareTitle} maxLength={55} readOnly={!!shareRace}
                  placeholder={shareRace ? "Enter the race name above" : "Example: Sunday Long Run"}
                  onChange={(e) => setShareTitle(e.target.value)} />
                {shareRace && <small className="muted">Uses the race name above.</small>}
              </label>}
              {mode === "recap" && <label>Top-right label <input value={label} maxLength={30} onChange={(e) => setLabel(e.target.value)} /></label>}
              {mode === "recap" && <label>Recap year <input value={year} maxLength={4} inputMode="numeric"
                onChange={(e) => setYear(e.target.value.replace(/\D/g, ""))} /></label>}
              <label>Bottom text <input value={footer} maxLength={70} onChange={(e) => setFooter(e.target.value)} /></label>
              <label>Profile photo <input type="file" accept="image/*" onChange={(e) => setProfileFile(e.target.files?.[0] ?? null)} /></label>
              {profileFile && <button type="button" className="ghost" onClick={() => setProfileFile(null)}>Remove profile photo</button>}

            </div>
            {(profile.error || background.error) && <p className="err" role="alert">{profile.error || background.error}</p>}
          </section>}
          {wizardStep === 2 && <section className="card">
            <h3>Background &amp; Colors</h3>
            <p className="muted recap-step-intro">Pick a background and route colors. Photo and video backgrounds can be repositioned in the preview.</p>
            <div className="recap-fields">
              <label>Background mode <select value={backgroundMode} onChange={(e) => changeBackgroundMode(e.target.value as RecapBackgroundMode)}>
                <option value="light">Light</option><option value="dark">Dark</option>
                <option value="transparent">Transparent</option><option value="media">Photo or video</option>
                {mode === "share" && template === "circle" && <option value="map" disabled={!activities[0]?.data.segments.length}>Route map</option>}
              </select></label>
              {backgroundMode === "media" && <>
                <label>Photo or video background <input type="file" accept="image/*,video/*"
                  onChange={(e) => { setBackgroundFile(e.target.files?.[0] ?? null); setBackgroundZoom(1); setBackgroundPan([0, 0]); }} /></label>
                {backgroundFile && <div className="recap-media-position">
                  <label htmlFor="recap-background-zoom"><span>Zoom</span><strong>{Math.round(backgroundZoom * 100)}%</strong></label>
                  <input id="recap-background-zoom" type="range" min="0.5" max="3" step="0.05" value={backgroundZoom}
                    onChange={(e) => setBackgroundZoom(Number(e.target.value))} />
                  <small className="muted">Drag the photo or video on the preview to adjust its position.</small>
                  <button type="button" className="ghost" onClick={() => { setBackgroundZoom(1); setBackgroundPan([0, 0]); }}>Reset position</button>
                </div>}
              </>}
              {backgroundMode === "map" && <div className="recap-map-options">
                <div className="recap-map-style-row">
                  <div className="recap-map-copy"><strong>Map style</strong><small>Choose a map style for your route.</small></div>
                  <div className="recap-map-style" role="group" aria-label="Map style">
                    <button type="button" aria-pressed={mapStyle === "light"} onClick={() => setMapStyle("light")}>Light · Liberty</button>
                    <button type="button" aria-pressed={mapStyle === "dark"} onClick={() => { setMapStyle("dark"); setMapGradient(false); }}>Night · Fiord</button>
                  </div>
                </div>
                {mapStyle === "light" && <label className="recap-map-gradient-toggle">
                  <input type="checkbox" checked={mapGradient} onChange={(e) => setMapGradient(e.target.checked)} />
                  <span className="recap-map-copy"><strong>Color gradient</strong><small>Use the background colors with a subtle gradient over the map.</small></span>
                </label>}
                {mapStyle === "light" && mapGradient && <div className="recap-map-colors">
                  {([ ["paper", "Base background"], ["apricot", "Gradient background"] ] as const).map(([key, title]) =>
                    <label key={key}>{title}<span className="recap-color"><input type="color" value={palette[key]}
                      onChange={(e) => { setPalette((p) => ({ ...p, [key]: e.target.value })); setPreset("custom"); }} />{palette[key].toUpperCase()}</span></label>)}
                </div>}
                <div className="recap-map-status" role="status">
                  <span className={`recap-map-status-dot${mapBusy ? " is-loading" : mapError ? " has-error" : mapImage && mapForKey === mapRequestKey ? " is-ready" : ""}`} />
                  <span>{mapBusy ? "Loading route map…" : mapError ? "Could not load route map." : mapImage && mapForKey === mapRequestKey ? "Route map ready." : "Map will load automatically."}</span>
                  {mapError && <button type="button" className="ghost" disabled={mapBusy} onClick={() => void generateRouteMap()}>Try again</button>}
                </div>
                <small className="muted">Map tiles are provided by OpenFreeMap. Route files stay in your browser.</small>
                {mapError && <p className="err" role="alert">{mapError}</p>}
              </div>}
              {backgroundFile && <button type="button" className="ghost" onClick={() => { setBackgroundFile(null); setBackgroundZoom(1); setBackgroundPan([0, 0]); }}>Remove background</button>}
              {backgroundMode === "transparent" && <p className="muted">PNG preserves transparency. MP4 uses a dark background because H.264 does not support alpha.</p>}
              <label>Preset <select value={preset} onChange={(e) => {
                applyPreset(e.target.value);
              }}><option value="custom">Custom</option>{Object.keys(PALETTE_PRESETS).map((p) => <option key={p}>{p}</option>)}</select></label>
              {([ ["run", "Run and accents"], ["bike", "Bike"], ["swim", "Swim"], ["other", "Other routes and text"],
                ["paper", "Base background"], ["apricot", "Gradient background"] ] as const).map(([key, title]) =>
                (backgroundMode !== "map" || (key !== "paper" && key !== "apricot")) && <label key={key}>{title} <span className="recap-color"><input type="color" value={palette[key]}
                  onChange={(e) => { setPalette((p) => ({ ...p, [key]: e.target.value })); setPreset("custom"); }} />{palette[key].toUpperCase()}</span></label>)}
            </div>
          </section>}
          {wizardStep === 3 && <section className="card">
            <h3>Video sound</h3>
            <p className="muted recap-step-intro">Sound is optional. Leave it off to export a silent video.</p>
            <label className="recap-check"><input type="checkbox" checked={sound} onChange={(e) => setSound(e.target.checked)} /> Include sound</label>
            {sound && <label className="recap-fields">Optional audio file
              <input type="file" accept="audio/*" onChange={(e) => setAudioFile(e.target.files?.[0] ?? null)} />
              <small className="muted">The bass peak near the end of the audio is aligned with the pulse. Without an audio file, only the pulse sound is generated. Background audio from the video is not included.</small>
            </label>}
          </section>}
        </fieldset>
        {(error || message) && <p className={error ? "err" : "muted"} role="status">{error || message}</p>}
        {wizardStep === 4 && <section className="card recap-download">
          <h3>Download your recap</h3>
          <p className="muted recap-step-intro">Choose an image, a video, or the complete package.</p>
          <div className="recap-export">
            <button type="button" className="ghost" disabled={!scene.activities.length || !mediaReady || progress !== null} onClick={() => void savePng()}>Download PNG</button>
            {progress === null
              ? <><button type="button" className="ghost" disabled={!scene.activities.length || !mediaReady} onClick={() => void saveVideo()}>Download MP4 ({duration} sec)</button>
                <button type="button" disabled={!scene.activities.length || !mediaReady} onClick={() => void savePackage()}>Download PNG + MP4 package</button></>
              : <button type="button" className="ghost" onClick={() => abort.current?.abort()}>Cancel export</button>}
          </div>
          {progress !== null && <div role="status" className="recap-progress">
            <progress max={1} value={progress} /> {Math.round(progress * 100)}%
          </div>}
          <p className="muted recap-help">Duration adjusts automatically to the number of activities and races, from 25 to 60 seconds. Choose Custom to set a duration from {durationRange.min} to {durationRange.max} seconds. Pace uses the recorded duration and distance. An asterisk marks an activity with incomplete data. The package includes a pulse cover and a silent MP4, plus a sound version if selected. Session data is cleared after export.</p>
        </section>}
        <div className="recap-wizard-actions">
          <button type="button" className="ghost" onClick={() => wizardStep === 0 ? changeMode() : goToWizardStep(wizardStep - 1)}>
            {wizardStep === 0 ? "Back to output" : "Back"}
          </button>
          {wizardStep < wizardSteps.length - 1
            ? <button type="button" onClick={() => goToWizardStep(wizardStep + 1)}
                disabled={(wizardStep === 0 && (!activities.length || importing)) || progress !== null}>
                Next: {wizardSteps[wizardStep + 1]}
              </button>
            : <span className="recap-wizard-ready">Review your preview, then download your files.</span>}
        </div>
      </div>
      </div>
      {wizardStep >= 1 && <section className="card recap-preview">
        <h3>9:16 preview</h3>
        <canvas className={`${backgroundMode === "transparent" ? "recap-checkerboard " : ""}${backgroundMode === "media" && background.media ? "recap-draggable" : ""}`}
          ref={canvas} width={1080} height={1920} aria-label="Vertical recap preview"
          onPointerDown={beginBackgroundDrag} onPointerMove={moveBackgroundDrag}
          onPointerUp={endBackgroundDrag} onPointerCancel={endBackgroundDrag} />
        <div className="recap-controls">
          <button type="button" className="ghost" disabled={progress !== null || !scene.activities.length}
            onClick={() => { if (!playing && time >= duration) setTime(0); setPlaying(!playing); }}>
            {playing ? "Pause" : "Play"}
          </button>
          <label className="recap-scrub">Preview time {time.toFixed(1)} sec
            <input type="range" min="0" max={duration} step="0.1" value={time} disabled={progress !== null}
              onChange={(e) => { setPlaying(false); setTime(Number(e.target.value)); }} />
          </label>
          <button type="button" className="ghost" disabled={progress !== null}
            onClick={() => { setPlaying(false); setTime(pulseTime); }}>Go to pulse</button>
        </div>
      </section>}
    </div>
  );
}
