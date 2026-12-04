// Stage 2: cheap keyword check before any AI call.
const HOMICIDE_TERMS: { label: string; re: RegExp }[] = [
  { label: "murder", re: /\bmurder(ed|s)?\b/i },
  { label: "homicide", re: /\bhomicide\b/i },
  { label: "killed", re: /\bkill(ed|ing|s)?\b/i },
  { label: "manslaughter", re: /\bmanslaughter\b/i },
  { label: "shooting death", re: /\bshooting death\b/i },
  { label: "stabbing death", re: /\bstabbing death\b/i },
  { label: "death of", re: /\bdeath of\b/i },
  { label: "poisoning", re: /\bpoison(ed|ing)\b/i },
  { label: "fatal", re: /\b(fatal|fatally)\b/i },
  { label: "found dead", re: /\bfound dead\b/i },
  { label: "hitman", re: /\bhit ?m[ae]n\b/i },
];
// Keep this list broad: it only exists to save AI calls on clearly unrelated items.
// The Haiku relevance filter makes the real decision.

export function prefilter(text: string): { pass: boolean; matched: string[] } {
  const matched = HOMICIDE_TERMS.filter((t) => t.re.test(text)).map((t) => t.label);
  return { pass: matched.length > 0, matched };
}
