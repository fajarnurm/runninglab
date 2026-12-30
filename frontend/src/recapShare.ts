import { activityCalendarDate } from "./recap.ts";
import type { RecapActivity } from "./recap.ts";

export function shareInfo(activity?: RecapActivity) {
  const sport = activity?.sport === "run" ? "RUN" : activity?.sport === "bike" ? "BIKE" :
    activity?.sport === "swim" ? "SWIM" : "ACTIVITY";
  const day = activityCalendarDate(activity);
  const date = (day ? new Date(day + "T00:00:00Z") : null)?.toLocaleDateString("en-GB", {
    day: "numeric", month: "short", year: "numeric", timeZone: "UTC",
  }).toUpperCase() ?? "DATE N/A";
  return { sport, date };
}

export function acceptsShareImport(existing: number, incoming: number) {
  return existing === 0 && incoming === 1;
}
