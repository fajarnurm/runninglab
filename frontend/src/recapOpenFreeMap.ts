import { Map as MapLibreMap, LngLatBounds, setWorkerUrl } from "maplibre-gl";
import mapWorkerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?url";
import type { Point, RecapActivity } from "./recap.ts";

setWorkerUrl(mapWorkerUrl);

export type RecapMapStyle = "light" | "dark";

function validSegments(activity: RecapActivity) {
  return activity.segments.map((segment) => segment.filter(([lat, lon]) =>
    Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180))
    .filter((segment) => segment.length > 1);
}

function waitForMap(map: MapLibreMap, event: "load" | "idle", signal?: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const timer = window.setTimeout(() => finish(new Error("OpenFreeMap terlalu lama memuat peta.")), 30_000);
    const done = () => finish();
    const aborted = () => finish(new Error("Pembuatan peta dibatalkan."));
    const finish = (error?: Error) => {
      window.clearTimeout(timer);
      map.off(event, done);
      signal?.removeEventListener("abort", aborted);
      if (error) reject(error); else resolve();
    };
    if (signal?.aborted) { aborted(); return; }
    map.once(event, done);
    signal?.addEventListener("abort", aborted, { once: true });
  });
}

function canvasBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    try {
      canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error("Gambar OpenFreeMap tidak dapat diekspor.")), "image/png");
    } catch {
      reject(new Error("Browser tidak mengizinkan ekspor gambar peta. Coba browser lain."));
    }
  });
}

function imageFromBlob(blob: Blob): Promise<{ image: HTMLImageElement; dispose: () => void }> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob), image = new Image();
    image.onload = () => resolve({ image, dispose: () => URL.revokeObjectURL(url) });
    image.onerror = () => { URL.revokeObjectURL(url); reject(new Error("Gambar peta tidak dapat dibaca.")); };
    image.src = url;
  });
}

export async function createOpenFreeMapRouteImage(activity: RecapActivity, mapStyle: RecapMapStyle, signal?: AbortSignal) {
  const segments = validSegments(activity);
  if (!segments.length) throw new Error("Aktivitas ini tidak memiliki rute GPS untuk dipetakan.");
  const container = document.createElement("div");
  container.setAttribute("aria-hidden", "true");
  Object.assign(container.style, {
    position: "fixed", left: "-1200px", top: "0", width: "1080px", height: "1920px",
    opacity: "0", pointerEvents: "none", zIndex: "-1",
  });
  document.body.append(container);
  let map: MapLibreMap | null = null;
  try {
    map = new MapLibreMap({
      container,
      style: `https://tiles.openfreemap.org/styles/${mapStyle === "dark" ? "fiord" : "liberty"}`,
      center: [0, 0],
      zoom: 1,
      interactive: false,
      attributionControl: false,
      canvasContextAttributes: { preserveDrawingBuffer: true },
      fadeDuration: 0,
      maxZoom: 22,
    });
    await waitForMap(map, "load", signal);
    if (signal?.aborted) throw new Error("Pembuatan peta dibatalkan.");
    const coords = segments.flat().map(([lat, lon]) => [lon, lat] as [number, number]);
    const bounds = coords.reduce((value, point) => value.extend(point), new LngLatBounds(coords[0], coords[0]));
    map.resize();
    map.fitBounds(bounds, {
      padding: { top: 230, right: 120, bottom: 800, left: 120 },
      duration: 0,
      maxZoom: 22,
    });
    await waitForMap(map, "idle", signal);
    if (signal?.aborted) throw new Error("Pembuatan peta dibatalkan.");
    const geoCenter = bounds.getCenter();
    const projectedCenter = map.project(geoCenter);
    const radius = Math.max(...coords.map((coord) => {
      const point = map!.project(coord);
      return Math.hypot(point.x - projectedCenter.x, point.y - projectedCenter.y);
    }));
    if (radius > 0) {
      const zoom = Math.min(22, Math.max(0, map.getZoom() + Math.log2(390 / radius)));
      map.jumpTo({ center: geoCenter, zoom });
      const focusedCenter = map.unproject([540, 1175]);
      map.setCenter(focusedCenter);
      await waitForMap(map, "idle", signal);
    }
    if (signal?.aborted) throw new Error("Pembuatan peta dibatalkan.");
    const route: Point[][] = segments.map((segment) => segment.map(([lat, lon]) => {
      const point = map!.project([lon, lat]);
      return [point.x, point.y];
    }));
    return { ...await imageFromBlob(await canvasBlob(map.getCanvas())), route };
  } finally {
    map?.remove();
    container.remove();
  }
}
