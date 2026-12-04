"use client";
// The reviewer must open a source before approving. This remembers (per browser tab)
// whether any source link on the case page was clicked.
import { createContext, useCallback, useContext, useEffect, useState } from "react";

const Ctx = createContext<{ opened: boolean; markOpened: () => void }>({
  opened: false,
  markOpened: () => {},
});

export function SourceTracker({ caseId, children }: { caseId: string; children: React.ReactNode }) {
  const key = `cf:opened:${caseId}`;
  const [opened, setOpened] = useState(false);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setOpened(sessionStorage.getItem(key) === "1");
  }, [key]);
  const markOpened = useCallback(() => {
    sessionStorage.setItem(key, "1");
    setOpened(true);
  }, [key]);
  return <Ctx.Provider value={{ opened, markOpened }}>{children}</Ctx.Provider>;
}

export const useSourceTracker = () => useContext(Ctx);

export function SourceLink({ href, children = "source ↗" }: { href: string; children?: React.ReactNode }) {
  const { markOpened } = useSourceTracker();
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      onClick={markOpened}
      onAuxClick={markOpened}
      className="text-sm whitespace-nowrap text-sky-700 underline-offset-2 hover:underline"
    >
      {children}
    </a>
  );
}
