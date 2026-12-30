import { routeFlightHighlights, routeFlightTimeline, routeFlightState, routeFlightTrace, routeFlightPhases } from "../src/recapRouteFlight.ts";
import { averagePace } from "../src/recapPace.ts";
import { acceptsShareImport, shareInfo } from "../src/recapShare.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { FitEncoder, FitBaseType } from "fit-file-parser/encoder";
import { DOMParser } from "@xmldom/xmldom";
import { zipSync, strToU8 } from "fflate";
import { readActivityArchive } from "../src/recapZip.ts";
import { centerRoute, distance, readRecapFile, totals, sourceCalendarDate, fitCalendarDate, activityCalendarDate, gpxTimeInfo, withGpxZone } from "../src/recap.ts";
import { drawRecap, prepareScene, circleProgress, recapDuration, recapDurationRange, recapPulseTime } from "../src/recapCanvas.ts";
import { DARK_BACKGROUND } from "../src/recapCanvas.ts";
import { DEFAULT_PALETTE, flightTimeline, flightPosition, flightReveal, routeMotion, routeTrail } from "../src/recapFlight.ts";
import { chooseAvcConfig, RECAP_VIDEO_BITRATE } from "../src/recapCodec.ts";

test("distance uses geographic coordinates", () => {
  assert.equal(distance([0, 0], [0, 0]), 0);
  assert.ok(Math.abs(distance([0, 0], [0, 1]) - 111195) < 2);
});

test("AVC probing uses an explicit finite bitrate and falls back to a supported profile", async () => {
  const probes = [];
  const config = await chooseAvcConfig(async (codec, options) => {
    probes.push({ codec, options });
    return options.fullCodecString === "avc1.420028" && options.hardwareAcceleration === "prefer-software";
  });
  assert.equal(config.fullCodecString, "avc1.420028");
  assert.equal(config.hardwareAcceleration, "prefer-software");
  assert.equal(probes[0].options.width, 1080);
  assert.equal(probes[0].options.height, 1920);
  assert.equal(probes[0].options.frameRate, 30);
  const rate = config.quality._toVideoRateControl("avc", 1080, 1920);
  assert.equal(rate.bitrate, RECAP_VIDEO_BITRATE);
  assert.equal(rate.quantizer, null);
  await assert.rejects(chooseAvcConfig(async () => false), /H.264/);
});

test("ZIP imports activity files from folders and ignores other entries", async () => {
  const zipped = zipSync({
    "activities/run.gpx": strToU8("<gpx/>"),
    "rides/ride.fit": new Uint8Array([1, 2, 3]),
    "notes.txt": strToU8("notes"),
  });
  const files = await readActivityArchive(new File([zipped], "export.zip"));
  assert.deepEqual(files.map((f) => f.name).sort(), ["ride.fit", "run.gpx"]);
  assert.equal(await files.find((f) => f.name === "run.gpx").text(), "<gpx/>");
  await assert.rejects(readActivityArchive(new File([zipSync({ "notes.txt": strToU8("notes") })], "empty.zip")), /FIT atau GPX/);
});

test("totals preserve unknown values and include activities without GPS", () => {
  const base = { file: "a", date: null, segments: [] };
  assert.deepEqual(totals([]), { count: 0, distanceM: null, durationSec: null, gainM: null });
  assert.deepEqual(totals([
    { ...base, distanceM: 1000, durationSec: 600, gainM: null },
    { ...base, distanceM: null, durationSec: 120, gainM: 30 },
  ]), { count: 2, distanceM: 1000, durationSec: 720, gainM: 30 });
});

test("route normalization keeps segments separate and fits inside the circle", () => {
  const shape = centerRoute([
    [[-6, 107], [-6.001, 107.002]],
    [[-6.002, 107.003], [-6.003, 107.001]],
  ], 3);
  assert.equal(shape.length, 2);
  for (const segment of shape) for (const [x, y] of segment) assert.ok(Math.hypot(x, y) <= 1.000001);
  assert.deepEqual(centerRoute([[[0, 0], [0, 0]]], 0), []);
});

test("GPX keeps track segments separate when calculating metrics", async () => {
  globalThis.DOMParser = DOMParser;
  const xml = `<gpx xmlns="http://www.topografix.com/GPX/1/1"><trk>
    <trkseg><trkpt lat="0" lon="0"><ele>10</ele><time>2026-01-01T00:00:00Z</time></trkpt>
    <trkpt lat="0" lon="0.01"><ele>15</ele><time>2026-01-01T00:00:10Z</time></trkpt></trkseg>
    <trkseg><trkpt lat="0" lon="1"><ele>20</ele><time>2026-01-01T00:01:00Z</time></trkpt>
    <trkpt lat="0" lon="1.01"><ele>18</ele><time>2026-01-01T00:01:20Z</time></trkpt></trkseg>
    </trk></gpx>`;
  const activity = await readRecapFile(new File([xml], "activity.gpx"));
  assert.equal(activity.segments.length, 2);
  assert.ok(Math.abs(activity.distanceM - 2223.9) < 1);
  assert.equal(activity.durationSec, 30);
  assert.equal(activity.gainM, 5);
});

test("recap frames draw separate paths and pulse before returning to ink", () => {
  globalThis.HTMLVideoElement = class {};
  const scene = prepareScene([{
    file: "a.fit", date: new Date("2026-01-01T00:00:00Z"), distanceM: 1000, durationSec: 600, gainM: 20,
    segments: [[[0, 0], [0, 0.01]], [[0.02, 0], [0.02, 0.01]]],
  }]);
  const design = { name: "Fajar", label: "Running Journey", footer: "Every Activity Counts", year: "2026", background: null, profile: null };
  const paths = [], labels = [];
  let path = [];
  const ctx = {
    clearRect() {}, fillRect() {}, save() {}, restore() {}, translate() {}, scale() {}, arc() {}, fill() {}, roundRect() {},
    createLinearGradient() { return { addColorStop() {} }; },
    beginPath() { path = []; }, moveTo(x, y) { path.push(["M", x, y]); }, lineTo(x, y) { path.push(["L", x, y]); },
    stroke() { paths.push({ style: this.strokeStyle, path: [...path] }); },
    fillText(value) { labels.push(value); }, measureText(value) { return { width: value.length * 10 }; },
  };
  drawRecap(ctx, scene, design, 0);
  assert.ok(labels.includes("YEAR IN SPORT"));
  paths.length = 0;
  drawRecap(ctx, scene, design, recapPulseTime(scene, design));
  const pulse = paths.find((p) => p.style.startsWith("rgba(252,100,18,"));
  assert.ok(pulse);
  assert.equal(pulse.path.filter(([op]) => op === "M").length, 2);
  paths.length = 0;
  drawRecap(ctx, scene, design, 30);
  assert.ok(paths.some((p) => p.style === "rgba(33,27,23,0.25)"));
  assert.ok(labels.includes("1 km"));
});

test("flight holds races, extends for many races, and draws flight, race, globe and loop", () => {
  globalThis.HTMLVideoElement = class {};
  const base = { file: "run.fit", date: new Date("2026-05-01T00:00:00Z"), distanceM: 5000,
    durationSec: 1500, gainM: 20, sport: "run", segments: [[[0, 0], [0, .01], [.01, .01]]] };
  const scene = prepareScene(Array.from({ length: 9 }, (_, i) => ({ ...base,
    race: { name: `Race ${i}`, priority: i === 0 } })));
  const timeline = flightTimeline(scene);
  assert.ok(timeline.duration > 27);
  assert.equal(timeline.stops.length, 9);
  for (const stop of timeline.stops) assert.equal(flightPosition(scene, stop.start + .1).race, stop.index);
  const design = { name: "Fajar", label: "Journey", footer: "Counts", year: "2026", background: null,
    profile: null, template: "flight", palette: { ...DEFAULT_PALETTE, run: "#123456" } };
  assert.equal(recapDuration(scene, design), timeline.duration);
  const labels = [], colors = [];
  const ctx = {
    clearRect() {}, fillRect() {}, save() {}, restore() {}, translate() {}, scale() {}, arc() {}, fill() {},
    beginPath() {}, moveTo() {}, lineTo() {},
    createLinearGradient() { return { addColorStop() {} }; },
    stroke() { colors.push(this.strokeStyle); }, fillText(value) { labels.push(value); },
  };
  for (const t of [0, timeline.stops[0].start + .5, recapPulseTime(scene, design), timeline.duration])
    drawRecap(ctx, scene, design, t);
  assert.ok(labels.includes("Race 0"));
  assert.ok(colors.some((c) => typeof c === "string" && c.startsWith("rgba(18,52,86,")));
});

test("duration adapts to activity count and custom values stay in range", () => {
  const activity = { file: "a.fit", date: null, distanceM: 1000, durationSec: 300, gainM: 10, segments: [] };
  const small = prepareScene([activity]);
  const large = prepareScene(Array.from({ length: 300 }, () => ({ ...activity })));
  for (const template of ["circle", "flight"]) {
    const a = recapDurationRange(small, template), b = recapDurationRange(large, template);
    assert.ok(b.auto > a.auto);
    assert.equal(recapDuration(large, { template, durationSeconds: 1 }), b.min);
    assert.equal(recapDuration(large, { template, durationSeconds: 99999 }), b.max);
  }
});

test("passed routes remain assembled through the flight to globe boundary", () => {
  assert.equal(routeMotion(-1, 0).reveal, 0);
  assert.equal(routeMotion(0, 0).reveal, 1);
  assert.ok(routeMotion(1, 0).assembly > 0 && routeMotion(1, 0).assembly < 1);
  assert.equal(routeMotion(3, 0).assembly, 1);
  const scene = prepareScene(Array.from({ length: 12 }, () => ({ file: "a", date: null,
    distanceM: 1, durationSec: 1, gainM: 1, segments: [] })));
  const timeline = flightTimeline(scene);
  for (let i = 0; i < scene.activities.length; i++) {
    const before = flightPosition(scene, timeline.flight - .001).position;
    const after = flightPosition(scene, timeline.flight + .001).position;
    assert.ok(routeMotion(before, i).assembly > .999);
    assert.equal(routeMotion(after, i).assembly, 1);
  }
});

test("FIT session values and GPS are read from the file", async () => {
  const encoder = new FitEncoder();
  const field = (number, baseType, size, value) => ({ number, baseType, size, value });
  const timestamp = FitEncoder.toFitTimestamp(new Date("2026-05-10T00:00:00Z"));
  const semicircles = (degrees) => Math.round(degrees * 2147483648 / 180);
  for (let i = 0; i < 2; i++) {
    encoder.writeMessage(20, [
      field(253, FitBaseType.Uint32, 4, timestamp + i * 10),
      field(0, FitBaseType.Sint32, 4, semicircles(-6 + i * 0.001)),
      field(1, FitBaseType.Sint32, 4, semicircles(107 + i * 0.001)),
    ]);
    encoder.writeMessage(20, [field(253, FitBaseType.Uint32, 4, timestamp + i * 10 + 1)]);
  }
  encoder.writeMessage(18, [
    field(2, FitBaseType.Uint32, 4, timestamp),
    field(9, FitBaseType.Uint32, 4, 123400),
    field(8, FitBaseType.Uint32, 4, 60000),
    field(22, FitBaseType.Uint16, 2, 42),
  ]);
  const activity = await readRecapFile(new File([encoder.close()], "activity.fit"));
  assert.equal(activity.date?.toISOString(), "2026-05-10T00:00:00.000Z");
  assert.equal(activity.distanceM, 1234);
  assert.equal(activity.durationSec, 60);
  assert.equal(activity.gainM, 42);
  assert.equal(activity.segments[0].length, 2);
});


test("flight trail follows revealed geometry and never bridges GPS gaps", () => {
  const segments = [[[0, 0], [100, 0]], [[500, 50], [600, 50]]];
  assert.equal(routeTrail(segments, 0), null);
  const first = routeTrail(segments, .25, 30);
  assert.deepEqual(first.tip, [50, 0]);
  assert.deepEqual(first.segments, [[[20, 0], [50, 0]]]);
  const crossing = routeTrail(segments, .55, 30);
  assert.deepEqual(crossing.tip, [510, 50]);
  assert.equal(crossing.segments.length, 2);
  assert.ok(Math.abs(crossing.segments[0][0][0] - 80) < 1e-9);
  assert.deepEqual(crossing.segments[0][1], [100, 0]);
  assert.deepEqual(crossing.segments[1], [[500, 50], [510, 50]]);
  assert.equal(routeTrail([[[1, 1], [1, 1]]], .5), null);
});


test("transparent recap omits the full canvas background while dark fills it", () => {
  globalThis.HTMLVideoElement = class {};
  const scene = prepareScene([]);
  const design = { name: "Fajar", label: "", footer: "Counts", year: "2026",
    background: null, profile: null, backgroundMode: "transparent",
    palette: { ...DEFAULT_PALETTE, ...DARK_BACKGROUND } };
  const fills = [];
  const ctx = {
    clearRect() {}, fillRect(...args) { fills.push(args); }, save() {}, restore() {},
    translate() {}, scale() {}, arc() {}, fill() {}, beginPath() {}, moveTo() {}, lineTo() {}, stroke() {},
    createLinearGradient() { return { addColorStop() {} }; }, fillText() {},
  };
  drawRecap(ctx, scene, design, 0);
  assert.ok(!fills.some(([x, y, w, h]) => x === 0 && y === 0 && w === 1080 && h === 1920));
  drawRecap(ctx, scene, { ...design, backgroundMode: "dark" }, 0);
  assert.ok(fills.some(([x, y, w, h]) => x === 0 && y === 0 && w === 1080 && h === 1920));
});


test("recap duration stays between 25 and 60 seconds at every activity count", () => {
  const base = { file: "a.fit", date: null, distanceM: 1000, durationSec: 300, gainM: 10, segments: [] };
  for (const n of [1, 10, 100, 1000]) {
    const scene = prepareScene(Array.from({ length: n }, () => ({ ...base, race: { name: "Race", priority: true } })));
    for (const template of ["circle", "flight"]) {
      const range = recapDurationRange(scene, template);
      assert.equal(range.min, 25);
      assert.equal(range.max, 60);
      assert.ok(range.auto >= 25 && range.auto <= 60);
      assert.equal(recapDuration(scene, { template, durationSeconds: 1 }), 25);
      assert.equal(recapDuration(scene, { template, durationSeconds: 999 }), 60);
    }
    const timeline = flightTimeline(scene, 25);
    assert.ok(timeline.travel > 0);
    assert.ok(timeline.stops.at(-1).start + timeline.stops.at(-1).hold < timeline.flight);
  }
  assert.equal(recapDurationRange(prepareScene([base]), "circle").auto, 25);
});

test("share accepts exactly one activity and uses the recorded date and sport", () => {
  assert.equal(acceptsShareImport(0, 1), true);
  assert.equal(acceptsShareImport(0, 2), false);
  assert.equal(acceptsShareImport(1, 1), false);
  assert.equal(acceptsShareImport(0, 0), false);
  assert.deepEqual(shareInfo({ sport: "run", date: new Date("2026-05-10T00:00:00Z") }),
    { sport: "RUN", date: "10 MAY 2026" });
  assert.deepEqual(shareInfo(), { sport: "ACTIVITY", date: "DATE N/A" });
});

test("average pace uses paired distance and duration, including animation progress", () => {
  const a = { distanceM: 5000, durationSec: 1500 };
  const b = { distanceM: 10000, durationSec: 3600 };
  assert.deepEqual(averagePace([a, b]), { value: "5:40 /km", partial: false });
  assert.deepEqual(averagePace([a, b], [1, 0]), { value: "5:00 /km", partial: false });
  assert.deepEqual(averagePace([a, { distanceM: null, durationSec: 600 }]), { value: "5:00 /km", partial: true });
  assert.equal(averagePace([{ distanceM: 0, durationSec: 10 }]).value, "N/A");
  assert.equal(averagePace([{ distanceM: 1000, durationSec: 359.8 }]).value, "6:00 /km");
});

test("route and distance progress start together in both templates", () => {
  const start = circleProgress(0, 20, 3);
  const early = circleProgress(.1, 20, 3);
  assert.deepEqual(start, [0, 0, 0]);
  assert.ok(early[0] > 0 && early[1] === 0);
  assert.deepEqual(circleProgress(20, 20, 3), [1, 1, 1]);
  assert.equal(flightReveal(-1, 0, false, null, 0), 0);
  assert.ok(flightReveal(-.9, 0, false, null, 0) > 0);
  assert.equal(flightReveal(0, 0, true, 0, 0), .65);
  assert.equal(flightReveal(0, 0, true, 0, 1), 1);
});

test("GPX preserves the source calendar day across UTC boundaries", async () => {
  globalThis.DOMParser = DOMParser;
  const xml = `<gpx xmlns="http://www.topografix.com/GPX/1/1"><trk><trkseg>
    <trkpt lat="0" lon="0"><time>2026-01-02T00:30:00+07:00</time></trkpt>
    <trkpt lat="0" lon="0.01"><time>2026-01-02T00:40:00+07:00</time></trkpt>
    </trkseg></trk></gpx>`;
  const activity = await readRecapFile(new File([xml], "local.gpx"));
  assert.equal(activity.date.toISOString().slice(0, 10), "2026-01-01");
  assert.equal(activityCalendarDate(activity), "2026-01-02");
  assert.equal(shareInfo(activity).date, "2 JAN 2026");
  assert.equal(sourceCalendarDate("2026-02-30T10:00:00Z"), null);
});

test("FIT uses the recorded local offset when available", async () => {
  const encoder = new FitEncoder();
  const field = (number, baseType, size, value) => ({ number, baseType, size, value });
  const start = FitEncoder.toFitTimestamp(new Date("2026-01-01T18:00:00Z"));
  encoder.writeMessage(18, [
    field(2, FitBaseType.Uint32, 4, start),
    field(9, FitBaseType.Uint32, 4, 100000),
    field(8, FitBaseType.Uint32, 4, 600000),
  ]);
  encoder.writeMessage(34, [
    field(253, FitBaseType.Uint32, 4, start + 600),
    field(5, FitBaseType.Uint32, 4, start + 600 + 7 * 3600),
  ]);
  const activity = await readRecapFile(new File([encoder.close()], "local.fit"));
  assert.equal(activityCalendarDate(activity), "2026-01-02");
  assert.equal(fitCalendarDate(new Date("2026-01-01T18:00:00Z")), "2026-01-01");
});

test("GPX UTC timestamps use the selected Indonesian calendar day", async () => {
  globalThis.DOMParser = DOMParser;
  const xml = `<gpx xmlns="http://www.topografix.com/GPX/1/1"><trk><trkseg>
    <trkpt lat="0" lon="0"><time>2026-01-01T17:30:00Z</time></trkpt>
    <trkpt lat="0" lon="0.01"><time>2026-01-01T17:40:00Z</time></trkpt>
    </trkseg></trk></gpx>`;
  const activity = await readRecapFile(new File([xml], "utc.gpx"));
  assert.equal(activityCalendarDate(activity), "2026-01-02");
  assert.equal(activityCalendarDate(withGpxZone(activity, "WITA")), "2026-01-02");
  assert.equal(activity.date.toISOString(), "2026-01-01T17:30:00.000Z");
  assert.equal(gpxTimeInfo("2026-01-01T16:30:00Z", "WIB").calendarDate, "2026-01-01");
  assert.equal(gpxTimeInfo("2026-01-01T16:30:00Z", "WITA").calendarDate, "2026-01-02");
  assert.equal(gpxTimeInfo("2026-01-01T15:30:00Z", "WIT").calendarDate, "2026-01-02");
  assert.equal(gpxTimeInfo("2026-01-02T00:30:00", "WIB").calendarDate, "2026-01-02");
  assert.equal(gpxTimeInfo("2026-01-02T00:30:00", "WIB").date.toISOString(), "2026-01-01T17:30:00.000Z");
  assert.equal(gpxTimeInfo("2026-01-02T00:30:00", "WIT").calendarDate, "2026-01-02");
});

test("Route Flight highlights recorded routes and keeps its timeline within bounds", () => {
  const base = { file: "a", date: null, distanceM: 1000, durationSec: 300, gainM: 10,
    segments: [[[0, 0], [0, .01], [.01, .01]]] };
  const scene = prepareScene(Array.from({ length: 8 }, (_, i) => ({
    ...base, distanceM: (i + 1) * 1000, race: { name: "Race " + i, priority: i === 3 },
  })));
  const highlights = routeFlightHighlights(scene);
  assert.equal(highlights.length, 4);
  assert.ok(highlights.includes(7) && highlights.includes(3));
  const line = routeFlightTimeline(scene, 25);
  assert.equal(line.duration, 25);
  for (const stop of line.stops) {
    assert.equal(routeFlightState(scene, stop.start + .1, 25).highlight, stop.index);
    assert.equal(routeFlightState(scene, stop.start + .1, 25).position, stop.index);
  }
  assert.ok(Math.abs(recapPulseTime(scene, { template: "routeflight", durationSeconds: 25 }) - routeFlightTimeline(scene, 25).pulse) < 1e-9);
  assert.equal(routeFlightTrace(scene.routes[0], 1).length, 1);
  const ctx = {
    clearRect() {}, fillRect() {}, save() {}, restore() {}, beginPath() {}, arc() {}, fill() {}, stroke() {},
    moveTo(x, y) { assert.ok(Number.isFinite(x + y)); }, lineTo(x, y) { assert.ok(Number.isFinite(x + y)); },
    fillText() {}, rect() {}, clip() {}, createLinearGradient() { return { addColorStop() {} }; },
  };
  const design = { name: "Fajar", label: "", footer: "Counts", year: "2026", profile: null, background: null,
    template: "routeflight", durationSeconds: 25 };
  for (const t of [0, line.stops[0].start + .5, line.flight + 1, 24.9]) drawRecap(ctx, scene, design, t);
});

test("Route Flight trace never connects separate GPS segments", () => {
  const segments = [
    { points: [[0, 0], [100, 0]], lengths: [0, 100], length: 100 },
    { points: [[500, 0], [600, 0]], lengths: [0, 100], length: 100 },
  ];
  assert.deepEqual(routeFlightTrace(segments, .75), [[[0, 0], [100, 0]], [[500, 0], [550, 0]]]);
});

test("animation speed and phases scale with the selected video duration", () => {
  const scene = prepareScene(Array.from({ length: 7 }, (_, i) => ({
    file: "a", date: null, distanceM: (i + 1) * 1000, durationSec: 300, gainM: 10,
    segments: [[[0, 0], [0, .01]]], race: i === 2 ? { name: "Race", priority: true } : undefined,
  })));
  for (const fraction of [.01, .15, .3, .5, .75, .9, 1]) {
    const a = flightPosition(scene, 25 * fraction, 25), b = flightPosition(scene, 60 * fraction, 60);
    assert.ok(Math.abs(a.position - b.position) < 1e-8);
    assert.equal(a.race, b.race);
    const x = routeFlightState(scene, 25 * fraction, 25), y = routeFlightState(scene, 60 * fraction, 60);
    assert.ok(Math.abs(x.position - y.position) < 1e-8);
    assert.equal(x.highlight, y.highlight);
    const c = circleProgress(25.5 * 25 / 30 * fraction, 25.5 * 25 / 30, 7);
    const d = circleProgress(25.5 * 60 / 30 * fraction, 25.5 * 60 / 30, 7);
    c.forEach((v, i) => assert.ok(Math.abs(v - d[i]) < 1e-8));
  }
  for (const template of ["circle", "flight", "routeflight"]) {
    const a = recapPulseTime(scene, { template, durationSeconds: 25 }) / 25;
    const b = recapPulseTime(scene, { template, durationSeconds: 60 }) / 60;
    assert.ok(Math.abs(a - b) < 1e-8);
  }
});

test("Route Flight waits for flight completion before assembling the globe", () => {
  const scene = prepareScene(Array.from({ length: 20 }, (_, i) => ({
    file: "a", date: null, distanceM: i + 1, durationSec: 10, gainM: 1,
    segments: [[[0, 0], [0, .01]]], race: i === 19 ? { name: "Last" } : undefined,
  })));
  for (const duration of [25, 60]) {
    const line = routeFlightTimeline(scene, duration);
    for (const t of [0, line.flight / 2, line.flight - .001, line.flight]) {
      const phase = routeFlightPhases(t, line);
      assert.equal(phase.gather, 0);
      assert.equal(phase.assemble, 0);
    }
    assert.equal(routeFlightState(scene, line.flight, duration).highlight, null);
    assert.ok(routeFlightState(scene, line.flight, duration).position >= scene.activities.length - 1);
    assert.equal(routeFlightPhases(line.flight + 3.8 * line.scale, line).assemble, 1);
    assert.ok(routeFlightPhases(line.pulse, line).pulse > .999);
  }
});
import { buildTrack, kilometreSplits, currentPace, paceText } from "../src/recapSplits.ts";

test("one kilometre splits interpolate time, elevation and heart rate", () => {
  const track = buildTrack([[
    { metres: 0, time: 0, elevation: 10, hr: 140 },
    { metres: 800, time: 240000, elevation: 18, hr: 150 },
    { metres: 1200, time: 360000, elevation: 22, hr: 160 },
    { metres: 2000, time: 600000, elevation: 30, hr: 170 },
  ].flatMap((s, i, all) => {
    if (!i) return [s];
    const prev = all[i-1], n = Math.ceil((s.time - prev.time) / 30000);
    return Array.from({length:n}, (_, j) => {
      const f = (j+1)/n;
      return { metres: prev.metres+(s.metres-prev.metres)*f, time: prev.time+(s.time-prev.time)*f,
        elevation: prev.elevation+(s.elevation-prev.elevation)*f, hr: prev.hr+(s.hr-prev.hr)*f };
    });
  })]);
  const splits = kilometreSplits(track);
  assert.equal(splits.length, 2);
  assert.ok(splits.every(s => s.complete));
  assert.ok(Math.abs(splits[0].seconds - 300) < 1e-6);
  assert.ok(Math.abs(splits[0].elevation - 10) < 1e-6);
  assert.ok(splits[0].hr > 140 && splits[0].hr < 160);
  assert.equal(paceText(splits[0].seconds, splits[0].metres), "5:00 /km");
  assert.equal(currentPace({ track }, .5), "5:00 /km");
});

test("missing timestamps do not invent split pace or bridge gaps", () => {
  const track = buildTrack([[
    { metres: 0, time: 0 }, { metres: 500, time: null },
    { metres: 1000, time: 300000 }, { metres: 1100, time: 330000 },
  ]]);
  const splits = kilometreSplits(track);
  assert.equal(splits.length, 1);
  assert.equal(splits[0].km, 2);
  assert.equal(splits[0].elevation, null);
  assert.equal(currentPace({}, .5), "N/A");
});
test("FIT record distance and sensors feed kilometre splits", async () => {
  const encoder = new FitEncoder();
  const field = (number, baseType, size, value) => ({ number, baseType, size, value });
  const start = FitEncoder.toFitTimestamp(new Date("2026-05-10T00:00:00Z"));
  for (let i=0; i<=20; i++) encoder.writeMessage(20, [
    field(253, FitBaseType.Uint32, 4, start+i*20),
    field(5, FitBaseType.Uint32, 4, i*10000),
    field(2, FitBaseType.Uint16, 2, (500+i)*5),
    field(3, FitBaseType.Uint8, 1, 140+i),
  ]);
  encoder.writeMessage(18, [
    field(2, FitBaseType.Uint32, 4, start),
    field(9, FitBaseType.Uint32, 4, 200000),
    field(8, FitBaseType.Uint32, 4, 400000),
  ]);
  const activity = await readRecapFile(new File([encoder.close()], "indoor.fit"));
  const splits = kilometreSplits(activity.track ?? []);
  assert.equal(splits.length, 2);
  assert.equal(splits[0].seconds, 200);
  assert.equal(splits[0].hr, 145);
  assert.equal(splits[0].elevation, 10);
  assert.equal(currentPace(activity, .5), "3:20 /km");
});

test("GPX timestamps and extensions feed splits", async () => {
  globalThis.DOMParser = DOMParser;
  const points = Array.from({length: 21}, (_, i) =>
    '<trkpt lat="0" lon="' + i * .0009 + '"><ele>' + (10+i) + '</ele><time>' +
    new Date(Date.UTC(2026, 0, 1, 0, 0, i*20)).toISOString() +
    '</time><extensions><hr>' + (140+i) + '</hr></extensions></trkpt>').join("");
  const activity = await readRecapFile(new File(['<gpx><trk><trkseg>'+points+'</trkseg></trk></gpx>'], "run.gpx"));
  const splits = kilometreSplits(activity.track ?? []);
  assert.ok(splits.length >= 2);
  assert.ok(splits[0].complete && splits[0].hr !== null && splits[0].elevation !== null);
});
test("empty Share previews render before an activity is uploaded", () => {
  globalThis.HTMLVideoElement = class {};
  const scene = prepareScene([]);
  const ctx = {
    clearRect() {}, fillRect() {}, save() {}, restore() {}, beginPath() {}, arc() {}, fill() {}, stroke() {},
    moveTo() {}, lineTo() {}, rect() {}, clip() {}, fillText() {}, measureText() { return {width: 20}; },
    createLinearGradient() { return {addColorStop() {}}; },
  };
  for (const template of ["circle", "flight", "routeflight"]) {
    const design = { kind: "share", template, name: "", label: "", footer: "", year: "2026", profile: null, background: null };
    for (const t of [0, 12, 25]) assert.doesNotThrow(() => drawRecap(ctx, scene, design, t));
  }
});
