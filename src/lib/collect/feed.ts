// Minimal RSS 2.0 / Atom parser for news and press-release feeds (no full XML dependency).

export interface FeedEntry {
  title: string;
  link: string;
  published: string | undefined;
  description: string;
  /** RSS <source> (Google News uses it for the publisher). */
  source: string | undefined;
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const code = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

/** Text content of an XML/HTML fragment: CDATA unwrapped, tags removed, entities decoded. */
export function plainText(s: string): string {
  const unwrapped = s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1");
  return decodeEntities(decodeEntities(unwrapped).replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
}

/** Matches <tag ...>content</tag>; the capture is the content. */
function tagPattern(tag: string, flags: string): RegExp {
  return new RegExp(String.raw`<${tag}(?:\s[^>]*)?>([\s\S]*?)</${tag}>`, flags);
}

function blocks(xml: string, tag: string): string[] {
  return [...xml.matchAll(tagPattern(tag, "gi"))].map((m) => m[1]);
}

function first(block: string, tags: string[]): string | undefined {
  for (const tag of tags) {
    const m = block.match(tagPattern(tag, "i"));
    if (m) return m[1];
  }
  return undefined;
}

function atomLink(block: string): string | undefined {
  const links = [...block.matchAll(/<link\b([^>]*)\/?>/gi)].map((m) => m[1]);
  const pick = links.find((a) => /rel=["']alternate["']/i.test(a)) ?? links.find((a) => !/rel=/i.test(a)) ?? links[0];
  return pick?.match(/href=["']([^"']+)["']/i)?.[1];
}

export function parseFeed(xml: string): FeedEntry[] {
  const rssItems = blocks(xml, "item");
  if (rssItems.length) {
    return rssItems.map((b) => ({
      title: plainText(first(b, ["title"]) ?? ""),
      link: plainText(first(b, ["link"]) ?? first(b, ["guid"]) ?? ""),
      published: first(b, ["pubDate", "dc:date", "published", "updated"])?.trim(),
      description: plainText(first(b, ["description", "content:encoded"]) ?? ""),
      source: first(b, ["source"]) ? plainText(first(b, ["source"])!) : undefined,
    }));
  }
  return blocks(xml, "entry").map((b) => ({
    title: plainText(first(b, ["title"]) ?? ""),
    link: decodeEntities(atomLink(b) ?? ""),
    published: first(b, ["published", "updated"])?.trim(),
    description: plainText(first(b, ["summary", "content"]) ?? ""),
    source: undefined,
  }));
}

/** Feed URLs a web page advertises with <link rel="alternate" type="application/rss+xml|atom+xml">. */
export function feedLinksIn(html: string, baseUrl: string): string[] {
  const out: string[] = [];
  for (const m of html.matchAll(/<link\b[^>]*>/gi)) {
    const tag = m[0];
    if (!/rel=["']?alternate/i.test(tag) || !/type=["']?application\/(rss|atom)\+xml/i.test(tag)) continue;
    const href = tag.match(/href=["']([^"']+)["']/i)?.[1];
    if (!href) continue;
    try {
      const url = new URL(decodeEntities(href), baseUrl).toString();
      if (!out.includes(url)) out.push(url);
    } catch {
      // ignore a malformed href
    }
  }
  return out;
}

export function looksLikeFeed(body: string): boolean {
  return /<(rss|feed|rdf:RDF)\b/i.test(body.slice(0, 2000));
}
