import { CaseList } from "@/components/case-list";

export default function ArchivePage({ searchParams }: PageProps<"/archive">) {
  return <CaseList list="archive" searchParams={searchParams} />;
}
