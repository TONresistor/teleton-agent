import { Type, type Static } from "@sinclair/typebox";

export const recurrenceSchema = Type.Union(
  [
    Type.Object({
      frequency: Type.Literal("daily"),
      time: Type.String({
        pattern: "^(?:[01][0-9]|2[0-3]):[0-5][0-9]$",
        description: "Local HH:mm",
      }),
      timezone: Type.String({
        pattern: "^[A-Za-z]",
        description: "IANA time zone, e.g. Europe/Madrid",
      }),
    }),
    Type.Object({
      frequency: Type.Literal("interval"),
      everySeconds: Type.Integer({ minimum: 60, maximum: 31_536_000 }),
    }),
  ],
  {
    description:
      "Repeat daily at a local time or at a fixed interval. Replaces one-off timing and dependencies.",
  }
);

export type Recurrence = Static<typeof recurrenceSchema>;

const DAY_MS = 86_400_000;

/** Returns the next occurrence strictly after `after`, in Unix seconds. */
export function nextOccurrence(recurrence: Recurrence, after: number, anchor = after): number {
  if (recurrence.frequency === "interval") {
    const interval = recurrence.everySeconds;
    return anchor + (Math.floor((after - anchor) / interval) + 1) * interval;
  }

  const formatter = new Intl.DateTimeFormat("en-GB", {
    timeZone: recurrence.timezone,
    calendar: "iso8601",
    numberingSystem: "latn",
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
  const localClock = (ms: number) => {
    const parts = Object.fromEntries(
      formatter.formatToParts(ms).map(({ type, value }) => [type, Number(value)])
    );
    return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute);
  };
  const [hours, minutes] = recurrence.time.split(":").map(Number);
  const midnight = Math.floor(localClock(after * 1000) / DAY_MS) * DAY_MS;

  for (let day = 0; day < 4; day++) {
    const wallTime = midnight + day * DAY_MS + (hours * 60 + minutes) * 60_000;
    // Sample the offsets around this date, then verify each candidate by round trip.
    const first = [-2, 0, 2]
      .map((days) => wallTime + days * DAY_MS)
      .map((sample) => wallTime - (localClock(sample) - sample))
      .filter((candidate) => localClock(candidate) === wallTime)
      .sort((a, b) => a - b)[0];
    // Skip a nonexistent local time and use only the first instant of a repeated hour.
    if (first !== undefined && first / 1000 > after) return first / 1000;
  }
  throw new Error("Could not find the next occurrence in this time zone");
}
