import { drawRecap, drawVideoCredit, recapDuration, recapPulseTime, type RecapDesign, type RecapScene } from "./recapCanvas";

export function downloadBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url; link.download = name; link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 10000);
}

export function canvasPng(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => canvas.toBlob(
    (blob) => blob ? resolve(blob) : reject(new Error("Could not create PNG.")), "image/png",
  ));
}

function mediaEvent(video: HTMLVideoElement, event: "loadeddata" | "seeked"): Promise<void> {
  return new Promise((resolve, reject) => {
    const done = () => { cleanup(); resolve(); };
    const fail = () => { cleanup(); reject(new Error("Could not read background video.")); };
    const timer = window.setTimeout(fail, 15000);
    const cleanup = () => {
      window.clearTimeout(timer);
      video.removeEventListener(event, done);
      video.removeEventListener("error", fail);
    };
    video.addEventListener(event, done, { once: true });
    video.addEventListener("error", fail, { once: true });
  });
}

async function copyVideo(source: HTMLVideoElement) {
  const video = document.createElement("video");
  video.muted = true; video.playsInline = true; video.preload = "auto";
  const ready = mediaEvent(video, "loadeddata");
  video.src = source.src;
  await ready;
  if (!Number.isFinite(video.duration) || video.duration <= 0) throw new Error("Background video duration is unavailable.");
  return video;
}

async function seekVideo(video: HTMLVideoElement, time: number) {
  const target = Math.min(time % video.duration, Math.max(0, video.duration - 0.001));
  if (Math.abs(video.currentTime - target) < 0.001) return;
  const ready = mediaEvent(video, "seeked");
  video.currentTime = target;
  await ready;
}

export async function pulsePng(scene: RecapScene, design: RecapDesign): Promise<Blob> {
  const canvas = document.createElement("canvas");
  canvas.width = 1080; canvas.height = 1920;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas is unavailable.");
  const background = design.background instanceof HTMLVideoElement ? await copyVideo(design.background) : design.background;
  try {
    const pulseTime = recapPulseTime(scene, design);
    if (background instanceof HTMLVideoElement) await seekVideo(background, pulseTime);
    drawRecap(ctx, scene, { ...design, background }, pulseTime);
    return await canvasPng(canvas);
  } finally {
    if (background instanceof HTMLVideoElement) { background.removeAttribute("src"); background.load(); }
    canvas.width = 0; canvas.height = 0;
  }
}

function bassPeak(buffer: AudioBuffer, duration: number): number {
  const samples = buffer.getChannelData(0), rate = buffer.sampleRate;
  const end = Math.min(samples.length, Math.floor(duration * rate));
  const start = Math.max(0, end - 8 * rate);
  const windowSize = Math.max(1, Math.floor(rate * 0.04));
  const alpha = 1 - Math.exp(-2 * Math.PI * 120 / rate);
  let low = 0, energy = 0, best = -1, peak = start;
  for (let i = start; i < end; i++) {
    low += alpha * (samples[i] - low);
    energy += low * low;
    if ((i - start + 1) % windowSize === 0) {
      if (energy > best) { best = energy; peak = i - Math.floor(windowSize / 2); }
      energy = 0;
    }
  }
  return peak / rate;
}

async function soundtrack(file: File | null, duration: number, pulseTime: number): Promise<AudioBuffer> {
  const sampleRate = 48000;
  const offline = new OfflineAudioContext(2, sampleRate * duration, sampleRate);
  if (file) {
    const decoded = await offline.decodeAudioData(await file.arrayBuffer());
    const source = offline.createBufferSource();
    source.buffer = decoded;
    source.connect(offline.destination);
    const shift = pulseTime - bassPeak(decoded, duration);
    const start = Math.max(0, shift), offset = Math.max(0, -shift);
    const length = Math.min(duration - start, decoded.duration - offset);
    if (length > 0) source.start(start, offset, length);
  } else {
    const oscillator = offline.createOscillator();
    const volume = offline.createGain();
    const hit = pulseTime - .13;
    oscillator.frequency.setValueAtTime(95, hit);
    oscillator.frequency.exponentialRampToValueAtTime(43, hit + .4);
    volume.gain.setValueAtTime(0, 0);
    volume.gain.setValueAtTime(0, hit);
    volume.gain.linearRampToValueAtTime(0.65, hit + .01);
    volume.gain.exponentialRampToValueAtTime(0.001, hit + 1.4);
    oscillator.connect(volume); volume.connect(offline.destination);
    oscillator.start(hit); oscillator.stop(hit + 1.5);
  }
  return offline.startRendering();
}

export async function exportRecapVideo(
  scene: RecapScene, design: RecapDesign, audio: { enabled: boolean; file: File | null },
  onProgress: (fraction: number) => void, signal: AbortSignal,
): Promise<Blob> {
  const { Output, Mp4OutputFormat, BufferTarget, CanvasSource, AudioBufferSource, Quality, canEncodeAudio } =
    await import("mediabunny");
  const { chooseAvcConfig } = await import("./recapCodec");
  const videoConfig = await chooseAvcConfig();
  const audioQuality = new Quality({ bitrate: 192_000 });
  if (audio.enabled && !(await canEncodeAudio("aac", { numberOfChannels: 2, sampleRate: 48000, quality: audioQuality }))) {
    throw new Error("AAC audio encoding is unavailable in this browser. Turn off sound or use another browser.");
  }
  const canvas = document.createElement("canvas");
  canvas.width = 1080; canvas.height = 1920;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas is unavailable.");
  const background = design.background instanceof HTMLVideoElement ? await copyVideo(design.background) : design.background;
  const output = new Output({ format: new Mp4OutputFormat(), target: new BufferTarget() });
  const video = new CanvasSource(canvas, videoConfig);
  output.addVideoTrack(video, { frameRate: 30 });
  const audioSource = audio.enabled ? new AudioBufferSource({ codec: "aac", quality: audioQuality }) : null;
  if (audioSource) output.addAudioTrack(audioSource);
  try {
    await output.start();
    let audioError: unknown;
    const duration = recapDuration(scene, design), frames = duration * 30;
    const audioTask = audioSource
      ? soundtrack(audio.file, duration, recapPulseTime(scene, design)).then((buffer) => audioSource.add(buffer)).catch((error) => { audioError = error; })
      : Promise.resolve();
    for (let frame = 0; frame < frames; frame++) {
      if (signal.aborted) throw new Error("Ekspor dibatalkan.");
      if (audioError) throw audioError;
      const time = frame / 30;
      if (background instanceof HTMLVideoElement) await seekVideo(background, time);
      drawRecap(ctx, scene, { ...design, background,
        backgroundMode: design.backgroundMode === "transparent" ? "dark" : design.backgroundMode }, time);
      drawVideoCredit(ctx, scene, design);
      await video.add(time, 1 / 30);
      onProgress((frame + 1) / frames);
    }
    await audioTask;
    if (audioError) throw audioError;
    await output.finalize();
    if (!output.target.buffer) throw new Error("Berkas MP4 kosong.");
    return new Blob([output.target.buffer], { type: "video/mp4" });
  } catch (error) {
    await output.cancel().catch(() => undefined);
    throw error;
  } finally {
    if (background instanceof HTMLVideoElement) { background.removeAttribute("src"); background.load(); }
  }
}
