// Checklist 3.1: a sheet of AI-read articles for a person to check by hand.
//
// Usage:  npm run make-label-sheet -- [--count 50] [--seed 1] [--force]
//   Picks items the AI marked relevant (they have a stored extraction), mixed across states and
//   sources, and writes out/labeling/label-sheet.csv and out/labeling/HOW-TO-LABEL.md.
//   Refuses to overwrite a sheet that already has answers in it, unless --force.
import { existsSync, promises as fs } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { ALLOWED, LABEL_FIELDS, aiValues, labelSheetCsv, scoreLabelSheet, type LabelRow } from "../src/lib/labeling";
import { seededRandom, shuffled } from "../src/lib/random";
import { readStore } from "../src/lib/store";

const { values } = parseArgs({
  options: {
    count: { type: "string", default: "50" },
    seed: { type: "string", default: "1" },
    force: { type: "boolean", default: false },
  },
});
const count = Number(values.count);
const dir = path.join(process.cwd(), "out", "labeling");
const sheetPath = path.join(dir, "label-sheet.csv");

const HOW_TO = `# How to label

You are checking what the AI read from each article. About 1–2 hours for 50 rows.

1. Open the **url** and read the article.
2. For each field, decide the correct value **using only what this article says**.
3. If the AI value (\`ai_<field>\`) is right, **leave \`correct_<field>\` empty**.
   If it is wrong, write the correct value in \`correct_<field>\`.
4. **"unknown" means the article doesn't say.** It is not the same as "no".
5. Use \`notes\` for anything odd (wrong article, paywall, two different cases in one article).
6. When you've finished a row, write **checked** in \`notes\` (or your note), so a row you agreed with
   completely can be told apart from a row nobody looked at.

## Fields and allowed values

| Field | Question | Write one of |
|---|---|---|
| crime_type | What crime is this article about? | ${ALLOWED.crime_type.join(", ")} |
| status | Where is the case now, according to this article? | ${ALLOWED.status.join(", ")} |
| suspect_interviewed | Did the suspect talk to police? | yes, no, unknown |
| invoked_counsel | Did the suspect ask for a lawyer or refuse to talk? | yes, no, unknown |
| charged_as_adult | Only if the suspect is under 18: charged as an adult? | yes, no, unknown |

Notes:
- **status**: "convicted" = found guilty or pleaded guilty, not yet sentenced. "trial" = trial under way.
  "appeal_pending" = sentenced and appealing. "acquitted_or_dismissed" covers acquittals and dropped charges.
- **charged_as_adult**: if the suspect is 18 or older, the right answer is usually "unknown"
  (the question doesn't apply). Leave it empty if the AI said "unknown".
- Spaces are fine ("attempted murder", "appeal pending").

When you're done, save the file as CSV (same name) and run \`npm run score-labels\`.
To send the sheet to someone outside the team, run \`npm run label-sheet:xlsx\` instead: it makes an
Excel file with its own instructions and dropdowns, and \`score-labels\` reads it back directly.
`;

async function main() {
  if (existsSync(sheetPath) && !values.force) {
    const { answered } = scoreLabelSheet(await fs.readFile(sheetPath, "utf8"));
    if (answered > 0) throw new Error(`${sheetPath} already has ${answered} answer(s). Use --force to overwrite it.`);
  }
  const store = await readStore("live");
  const relevant = store.items.filter((i) => i.extraction);
  if (relevant.length < count) console.warn(`Only ${relevant.length} items have an AI extraction; the sheet will have ${relevant.length} rows.`);

  // Round-robin across state + source groups, in a seeded random order inside each group.
  const rand = seededRandom(Number(values.seed));
  const groups = new Map<string, typeof relevant>();
  for (const i of shuffled(relevant, rand)) {
    const k = `${i.state ?? "?"}|${i.source_type}|${i.collector ?? "?"}`;
    groups.set(k, [...(groups.get(k) ?? []), i]);
  }
  const queues = shuffled([...groups.values()], rand);
  const picked: typeof relevant = [];
  while (picked.length < count && queues.some((q) => q.length)) {
    for (const q of queues) if (q.length && picked.length < count) picked.push(q.shift()!);
  }

  const rows: LabelRow[] = picked.map((i) => {
    const facts = i.extraction!.facts;
    const primary = facts.suspects?.find((s) => s.role === "primary") ?? facts.suspects?.[0];
    return {
      item_id: i.id,
      state: i.state ?? "",
      source: i.source_type === "prosecutor" ? "prosecutor feed" : (i.collector ?? i.source_type),
      url: i.url,
      title: i.title,
      suspect: primary?.name ?? "",
      suspect_age: primary?.age == null ? "" : String(primary.age),
      ai: aiValues(facts),
    };
  });
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(sheetPath, labelSheetCsv(rows), "utf8");
  await fs.writeFile(path.join(dir, "HOW-TO-LABEL.md"), HOW_TO, "utf8");

  const tally = (key: (r: LabelRow) => string) =>
    Object.entries(rows.reduce<Record<string, number>>((m, r) => ((m[key(r)] = (m[key(r)] ?? 0) + 1), m), {}))
      .map(([k, v]) => `${k} ${v}`)
      .join(", ");
  console.log(`Wrote ${path.relative(process.cwd(), sheetPath)} (${rows.length} rows) and HOW-TO-LABEL.md`);
  console.log(`  by state:  ${tally((r) => r.state || "?")}`);
  console.log(`  by source: ${tally((r) => r.source)}`);
  console.log(`  fields:    ${LABEL_FIELDS.join(", ")}`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
