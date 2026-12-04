// NexLev REST API (calibration only): a channel's videos and their transcripts.
// Endpoints and auth taken from NexLev's own n8n node (@nexlev/n8n-nodes-nexlev 0.2.5):
//   GET  /external/channels/videos?id=<channelId>&sort_by=latest|popular|oldest&token=<continuation>
//   POST /external/videos/bulk-transcript  { videoIds: string[] }
// Header: x-api-key. Rate limits seen 2026-12-03: 120/min, 150/15 min, 400/hour.
import { fetchWithTimeout, sleep } from "./http";
import type { FetchFn } from "./types";

export const NEXLEV_BASE_URL = "https://prod.dashboard.nexlev.io/api";

export class NexlevError extends Error {
  override name = "NexlevError";
  constructor(readonly status: number | null, message: string) {
    super(message);
  }
}

export interface ChannelVideo {
  video_id: string;
  title: string;
  views: number;
  /** Approximate: NexLev derives it from "1 year ago", so it is only good to a month or so. */
  upload_date: string;
  length: string;
  minutes: number;
}

/** "1:06:47" → 66.8, "44:27" → 44.45 */
export function lengthToMinutes(text: string): number {
  const parts = text.split(":").map(Number);
  if (!parts.length || parts.some(Number.isNaN)) return 0;
  return parts.reduce((acc, n) => acc * 60 + n, 0) / 60;
}

export class NexlevClient {
  requests = 0;
  constructor(
    private readonly apiKey: string,
    private readonly fetchFn: FetchFn = fetch,
    private readonly baseUrl = NEXLEV_BASE_URL,
  ) {}

  /** One request, with one retry on 400/429/5xx (transcripts sometimes fail once, then work). */
  private async call<T>(path: string, init: RequestInit = {}): Promise<T> {
    for (let attempt = 1; ; attempt++) {
      this.requests++;
      let res: Response;
      try {
        res = await fetchWithTimeout(this.fetchFn, this.baseUrl + path, {
          ...init,
          headers: { "x-api-key": this.apiKey, "Content-Type": "application/json" },
          timeoutMs: 120_000,
        });
      } catch (e) {
        if (attempt < 2) {
          await sleep(3000);
          continue;
        }
        throw new NexlevError(null, e instanceof Error ? e.message : String(e));
      }
      if (res.ok) return (await res.json()) as T;
      const body = (await res.text().catch(() => "")).replace(/\s+/g, " ").slice(0, 200);
      if (attempt < 2 && (res.status === 400 || res.status === 429 || res.status >= 500)) {
        await sleep(res.status === 429 ? 30_000 : 3000);
        continue;
      }
      throw new NexlevError(res.status, `NexLev HTTP ${res.status}${body ? `: ${body}` : ""}`);
    }
  }

  /** All long-form videos of a channel, newest first (Shorts are a separate tab and not included). */
  async channelVideos(channelId: string, maxPages = 30): Promise<ChannelVideo[]> {
    const out: ChannelVideo[] = [];
    let token: string | undefined;
    for (let page = 0; page < maxPages; page++) {
      const q = new URLSearchParams({ id: channelId, sort_by: "latest", ...(token ? { token } : {}) });
      const r = await this.call<{ data?: { type?: string; videoId?: string; title?: string; viewCount?: string; publishDate?: string; lengthText?: string }[]; continuation?: string }>(
        `/external/channels/videos?${q}`,
      );
      for (const v of r.data ?? []) {
        if (v.type !== "video" || !v.videoId || !v.title) continue;
        out.push({
          video_id: v.videoId,
          title: v.title,
          views: Number(v.viewCount ?? 0) || 0,
          upload_date: v.publishDate ?? "",
          length: v.lengthText ?? "",
          minutes: lengthToMinutes(v.lengthText ?? ""),
        });
      }
      if (!r.continuation || !(r.data ?? []).length) break;
      token = r.continuation;
    }
    return out;
  }

  /** Transcripts as plain text, keyed by video id. Missing ones are absent from the map. */
  async transcripts(videoIds: string[], batchSize = 10): Promise<{ texts: Map<string, string>; failed: string[] }> {
    const texts = new Map<string, string>();
    const failed: string[] = [];
    for (let i = 0; i < videoIds.length; i += batchSize) {
      const batch = videoIds.slice(i, i + batchSize);
      try {
        const r = await this.call<{ results?: { videoId: string; success: boolean; data?: { transcript?: { text?: string }[] } }[] }>(
          "/external/videos/bulk-transcript",
          { method: "POST", body: JSON.stringify({ videoIds: batch }) },
        );
        for (const x of r.results ?? []) {
          const text = (x.data?.transcript ?? []).map((s) => s.text ?? "").join(" ").replace(/\s+/g, " ").trim();
          if (x.success && text) texts.set(x.videoId, text);
        }
      } catch {
        // fall through: the whole batch counts as failed
      }
      for (const id of batch) if (!texts.has(id)) failed.push(id);
    }
    return { texts, failed };
  }
}
