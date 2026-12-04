// Shown when a case id does not exist (for example after two cases were merged).
import Link from "next/link";

export default function CaseNotFound() {
  return (
    <div className="rounded-xl border border-dashed border-stone-300 bg-white px-6 py-14 text-center">
      <p className="font-medium text-stone-800">This case is not here any more.</p>
      <p className="mx-auto mt-1 max-w-md text-sm text-stone-500">
        It may have been merged into another case, or the link is wrong. Search for the suspect on one of the lists.
      </p>
      <Link href="/ready" className="mt-5 inline-flex h-10 items-center rounded-lg px-4 text-sm font-medium text-stone-700 ring-1 ring-stone-300 hover:bg-stone-50">
        Go to Ready
      </Link>
    </div>
  );
}
