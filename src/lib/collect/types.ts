import type { Collector, SourceType } from "../types";

/** What every collector returns. */
export interface CollectedItem {
  url: string;
  title: string;
  publisher: string;
  published_at: string; // ISO
  source_type: SourceType;
  state?: string | null;
  snippet?: string;
  collector: Collector;
  /** The search query (without the state) that found it; absent for agency feeds. */
  query?: string;
  query_group?: QueryGroup;
  /** Weekly re-check: the Watchlist case this search was made for. */
  recheck_case_id?: string;
}

/** Broad queries bring volume; precise ones find the best-fitting cases; recheck = weekly Watchlist search. */
export type QueryGroup = "broad" | "precise" | "recheck";

/** A fetch function, so tests can pass a fake one. */
export type FetchFn = (input: string, init?: RequestInit) => Promise<Response>;

export interface CollectorResult {
  items: CollectedItem[];
  notes: string[];
}
