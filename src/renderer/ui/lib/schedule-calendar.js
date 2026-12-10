/* Scheduled runs stay at their due time, even if they started late. Manual
   runs have no due time: give each its own block where it actually started. */
export function calendarEntries({ week = [], runs = [] }) {
  const due = new Map();
  for (const run of runs) if (run.due) due.set(`${run.routine}@${Date.parse(run.due)}`, run);
  const entries = week.map((occ) => ({
    ...occ,
    key: `${occ.routine}@${occ.at}`,
    run: due.get(`${occ.routine}@${occ.at}`) || null,
  }));
  for (const run of runs) {
    if (!run.manual) continue;
    const at = run.startedAt || run.at;
    if (!Number.isFinite(at) || at <= 0) continue;
    entries.push({ routine: run.routine, at, on: true, key: `run:${run.id}`, run });
  }
  return entries;
}
