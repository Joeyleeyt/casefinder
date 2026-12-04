import { emptyFacts } from "../src/lib/facts";
import type { CaseFacts } from "../src/lib/types";

export function facts(over: Partial<CaseFacts> = {}): CaseFacts {
  return { ...emptyFacts(), ...over };
}

export const suspect = (over: Partial<CaseFacts["suspects"][number]> = {}) => ({
  name: "Jane Doe",
  age: 34,
  sex: "female" as const,
  role: "primary" as const,
  ...over,
});
