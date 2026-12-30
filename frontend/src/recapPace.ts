import type { RecapActivity } from "./recap.ts";

// Weight both distance and duration by the same animation progress.
export function averagePace(activities: RecapActivity[], progress?: number[]) {
  let distance = 0, seconds = 0, partial = false;
  activities.forEach((activity, i) => {
    const weight = progress ? Math.max(0, Math.min(1, progress[i] ?? 0)) : 1;
    if (!weight) return;
    if (activity.distanceM === null || activity.durationSec === null ||
      activity.distanceM <= 0 || activity.durationSec <= 0) {
      partial = true;
      return;
    }
    distance += activity.distanceM * weight;
    seconds += activity.durationSec * weight;
  });
  if (!distance || !seconds) return { value: "N/A", partial };
  const perKm = Math.round(seconds * 1000 / distance);
  return { value: `${Math.floor(perKm / 60)}:${String(perKm % 60).padStart(2, "0")} /km`, partial };
}
