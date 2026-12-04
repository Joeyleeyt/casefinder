// Stage 7: hard gates. Reject only on a stated fact; missing info returns "unknown"
// and becomes a "To verify" item for the reviewer. Pure function: no I/O.
import { primarySuspect } from "./merge";
import type { CaseFacts, Gate } from "../types";

export function runGates(f: CaseFacts): Gate[] {
  const suspect = primarySuspect(f);
  const gates: Gate[] = [];

  // 1. Crime. A murder-for-hire plot counts even if no one was hurt (decided 2026-12-03);
  // its "victim" is the intended target.
  const victimIdentified = f.victims.some((v) => !!v.name);
  if (f.crime_type === "other") {
    gates.push({ id: 1, name: "Crime", result: "fail", detail: "Not a homicide, attempted murder or murder-for-hire" });
  } else if (
    (f.crime_type === "homicide" || f.crime_type === "attempted_murder" || f.crime_type === "murder_for_hire") &&
    victimIdentified
  ) {
    const what = { homicide: "Homicide", attempted_murder: "Attempted murder", murder_for_hire: "Murder-for-hire plot" }[f.crime_type];
    gates.push({ id: 1, name: "Crime", result: "pass", detail: `${what} with a named victim` });
  } else {
    gates.push({
      id: 1, name: "Crime", result: "unknown", detail: "Crime type or victim not confirmed",
      verify: "Confirm it is a homicide, attempted murder or murder-for-hire with an identified victim",
    });
  }

  // 2. Suspect
  if (f.suspect_deceased === "yes" || f.murder_suicide === "yes") {
    gates.push({ id: 2, name: "Suspect", result: "fail", detail: "Suspect is deceased / murder-suicide" });
  } else if (f.arrested === "no") {
    gates.push({ id: 2, name: "Suspect", result: "fail", detail: "No arrest reported" });
  } else if (
    suspect &&
    f.arrested === "yes" &&
    (f.charged === "yes" || ["trial", "convicted", "sentenced", "appeal_pending"].includes(f.status))
  ) {
    gates.push({ id: 2, name: "Suspect", result: "pass", detail: "Named, arrested and charged" });
  } else {
    gates.push({
      id: 2, name: "Suspect", result: "unknown", detail: "Arrest or charge not confirmed",
      verify: "Confirm the suspect was arrested and charged",
    });
  }

  // 3. Jurisdiction
  if (f.federal_case === "yes" || f.country_is_us === "no") {
    gates.push({ id: 3, name: "Jurisdiction", result: "fail", detail: "Federal case or outside the US" });
  } else if (f.state) {
    gates.push({ id: 3, name: "Jurisdiction", result: "pass", detail: `State case in ${f.state}` });
  } else {
    gates.push({
      id: 3, name: "Jurisdiction", result: "unknown", detail: "State not found",
      verify: "Confirm it is a state or local case in the US",
    });
  }

  // 4. Adult status
  if (f.juvenile_court === "yes") {
    gates.push({ id: 4, name: "Adult status", result: "fail", detail: "Handled in juvenile court" });
  } else if (suspect?.age != null && suspect.age < 18 && f.charged_as_adult !== "yes") {
    gates.push({
      id: 4, name: "Adult status", result: "unknown", detail: `Suspect was ${suspect.age}`,
      verify: "Suspect is under 18: confirm they were charged as an adult",
    });
  } else {
    gates.push({ id: 4, name: "Adult status", result: "pass", detail: "Adult, or charged as an adult" });
  }

  // 5. Interview
  if (f.suspect_interviewed === "yes") {
    gates.push({ id: 5, name: "Interview", result: "pass", detail: "Suspect spoke to detectives" });
  } else if (f.invoked_counsel === "yes" || f.suspect_interviewed === "no") {
    gates.push({ id: 5, name: "Interview", result: "fail", detail: "Asked for a lawyer or declined to speak" });
  } else {
    gates.push({
      id: 5, name: "Interview", result: "unknown", detail: "No interview reported",
      verify: "Confirm with the agency that the suspect was interviewed",
    });
  }

  // 6. Outcome
  if (f.status === "acquitted_or_dismissed") {
    gates.push({ id: 6, name: "Outcome", result: "fail", detail: "Acquitted or charges dismissed" });
  } else if (f.status !== "unknown") {
    gates.push({ id: 6, name: "Outcome", result: "pass", detail: "Convicted, pleaded, or still pending" });
  } else {
    gates.push({
      id: 6, name: "Outcome", result: "unknown", detail: "Case status not found",
      verify: "Find the current case status (charged, trial, sentenced…)",
    });
  }

  // 7. Language
  if (f.interpreter_or_non_english === "yes") {
    gates.push({ id: 7, name: "Language", result: "fail", detail: "Interview through an interpreter or not in English" });
  } else if (f.interpreter_or_non_english === "no") {
    gates.push({ id: 7, name: "Language", result: "pass", detail: "English" });
  } else {
    gates.push({
      id: 7, name: "Language", result: "unknown", detail: "Interview language not stated",
      verify: "Confirm the interview was in English, without an interpreter",
    });
  }

  return gates;
}
