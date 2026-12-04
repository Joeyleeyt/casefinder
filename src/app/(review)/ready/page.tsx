import { CaseList } from "@/components/case-list";

export default function ReadyPage({ searchParams }: PageProps<"/ready">) {
  return <CaseList list="ready" searchParams={searchParams} />;
}
