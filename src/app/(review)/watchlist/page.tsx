import { CaseList } from "@/components/case-list";

export default function WatchlistPage({ searchParams }: PageProps<"/watchlist">) {
  return <CaseList list="watchlist" searchParams={searchParams} />;
}
