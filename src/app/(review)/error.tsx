"use client"; // Error boundaries must be Client Components
// Spec 13 "No dead ends": errors show in plain words with a retry button.
import Link from "next/link";
import { useEffect } from "react";

export default function ReviewError({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);
  const digest = error instanceof Error && "digest" in error ? String((error as Error & { digest?: string }).digest ?? "") : "";

  return (
    <div className="rounded-xl bg-white px-6 py-14 text-center ring-1 ring-stone-200">
      <p className="font-medium text-stone-800">This page could not load.</p>
      <p className="mx-auto mt-1 max-w-md text-sm text-stone-500">
        The database or the network may be slow or down for a moment. Nothing was lost: try again, and if it keeps
        happening, tell whoever runs Case Finder{digest ? ` (error ${digest})` : ""}.
      </p>
      <div className="mt-5 flex justify-center gap-3">
        <button
          type="button"
          onClick={() => retry()}
          className="inline-flex h-10 items-center rounded-lg bg-stone-900 px-4 text-sm font-semibold text-white hover:bg-stone-800"
        >
          Try again
        </button>
        <Link href="/ready" className="inline-flex h-10 items-center rounded-lg px-4 text-sm font-medium text-stone-700 ring-1 ring-stone-300 hover:bg-stone-50">
          Go to Ready
        </Link>
      </div>
    </div>
  );
}
