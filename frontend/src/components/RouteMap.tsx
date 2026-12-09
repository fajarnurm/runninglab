import { useEffect, useRef } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";

export type TrackPoint = [number, number, number, number];

/** Peta jalur lari: garis rute + titik start/finish, ubin OpenStreetMap. */
export default function RouteMap({ points, height = 360 }: { points: TrackPoint[]; height?: number }) {
  const host = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = host.current;
    if (!el || points.length < 2) return;

    const map = L.map(el, { scrollWheelZoom: false, attributionControl: true });
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      attribution: "&copy; OpenStreetMap",
    }).addTo(map);

    const line = points.map(([lat, lon]) => [lat, lon] as [number, number]);
    const route = L.polyline(line, { weight: 4, color: "#2f6b57", opacity: 0.9 }).addTo(map);

    const start = line[0];
    const end = line[line.length - 1];
    L.circleMarker(start, {
      radius: 7,
      color: "#0f7b3f",
      fillColor: "#0f7b3f",
      fillOpacity: 1,
      weight: 2,
    })
      .addTo(map)
      .bindTooltip("Start", { permanent: false });
    L.circleMarker(end, {
      radius: 7,
      color: "#b42318",
      fillColor: "#b42318",
      fillOpacity: 1,
      weight: 2,
    })
      .addTo(map)
      .bindTooltip("Finish", { permanent: false });

    map.fitBounds(route.getBounds(), { padding: [18, 18] });

    // Leaflet butuh ukuran ulang setelah kontainer tampil (mis. di dalam drawer).
    const timer = window.setTimeout(() => map.invalidateSize(), 120);

    return () => {
      window.clearTimeout(timer);
      map.remove();
    };
  }, [points]);

  if (points.length < 2) return null;

  return (
    <div
      ref={host}
      style={{ height, borderRadius: 10, overflow: "hidden", border: "1px solid #26304a" }}
    />
  );
}
