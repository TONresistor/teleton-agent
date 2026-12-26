/** Parse only unambiguous instants. Date.parse alone normalizes February 30. */
export function parseScheduleDate(value: string): number {
  const iso = /^(\d{4}-\d{2}-\d{2})T\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d)$/i.exec(value);
  const time = Date.parse(value);
  if (!iso || !Number.isFinite(time) || new Date(iso[1]).toISOString().slice(0, 10) !== iso[1]) {
    throw new Error("Use an ISO 8601 timestamp with a time zone offset.");
  }
  return time;
}
