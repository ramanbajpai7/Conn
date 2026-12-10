/* The calendar pairs scheduled times with their ledger entries. */
export function calendarEntries({ week = [], runs = [] }) {
  const due = new Map();
  for (const run of runs) if (run.due) due.set(`${run.routine}@${Date.parse(run.due)}`, run);
  return week.map((occ) => ({
    ...occ,
    key: `${occ.routine}@${occ.at}`,
    run: due.get(`${occ.routine}@${occ.at}`) || null,
  }));
}
