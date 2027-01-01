// The phase of an import that says how many of its files are new to the library
// (result.newly_added) and how many were in it already. It has another name in
// each kind of import, so it is found by what it says.
export const resolvePhase = (job) =>
  (job?.phaseResults || []).find((phase) => typeof phase?.result?.already_in_catalog === "number");
