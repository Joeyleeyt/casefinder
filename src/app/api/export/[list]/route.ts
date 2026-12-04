// CSV export of any list, with the same filters as the screen.
import { casesToCsv } from "@/lib/csv";
import { filterAndSort, loadAll, parseListQuery } from "@/lib/data";
import { currentSession } from "@/lib/session";
import type { ListName } from "@/lib/types";

const LISTS: ListName[] = ["ready", "watchlist", "archive"];

export async function GET(request: Request, ctx: RouteContext<"/api/export/[list]">) {
  if (!(await currentSession())) return new Response("Sign in first", { status: 401 }); // also checked in the proxy
  const { list } = await ctx.params;
  if (!LISTS.includes(list as ListName)) return new Response("Unknown list", { status: 404 });

  const url = new URL(request.url);
  const query = parseListQuery(Object.fromEntries(url.searchParams));
  const { store, cases } = await loadAll(["cases", "items"]);
  const rows = filterAndSort(cases, list as ListName, query);
  const urlsById = new Map(store.items.map((i) => [i.id, i.url]));

  const csv = casesToCsv(
    rows,
    (id) => `${url.origin}/cases/${id}`,
    (c) => c.record.item_ids.map((id) => urlsById.get(id)).filter((u): u is string => !!u),
  );
  const date = new Date().toISOString().slice(0, 10);
  return new Response(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="case-finder-${list}-${date}.csv"`,
    },
  });
}
