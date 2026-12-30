import { canEncodeVideo, Quality, type VideoEncodingConfig } from "mediabunny";

export const RECAP_VIDEO_BITRATE = 8_000_000;

export async function chooseAvcConfig(probe: typeof canEncodeVideo = canEncodeVideo): Promise<VideoEncodingConfig> {
  const quality = new Quality({ bitrate: RECAP_VIDEO_BITRATE });
  const candidates = [
    { hardwareAcceleration: "no-preference" },
    { hardwareAcceleration: "no-preference", fullCodecString: "avc1.420028" },
    { hardwareAcceleration: "no-preference", fullCodecString: "avc1.4d0028" },
    { hardwareAcceleration: "prefer-software", fullCodecString: "avc1.420028" },
    { hardwareAcceleration: "prefer-software" },
  ] as const;
  for (const candidate of candidates) {
    try {
      if (await probe("avc", { width: 1080, height: 1920, frameRate: 30, quality, ...candidate })) {
        return { codec: "avc", quality, ...candidate };
      }
    } catch {
      // Some browsers reject a profile during capability probing.
    }
  }
  throw new Error("The H.264 1080 × 1920 encoder is unavailable in this browser. Try the latest Chrome or Edge on another device.");
}
