import { it, expect } from "vitest";
import { parseScheduleDate } from "../telegram/tasks/schedule-date.js";

it("rejects ambiguous dates and partial numeric input", () => {
  for (const date of ["2035-01-01T12:00:00", "2035-02-30T12:00:00Z", "3000000000junk"])
    expect(() => parseScheduleDate(date)).toThrow();
  expect(parseScheduleDate("2035-01-01T12:00:00+01:00")).toBe(Date.parse("2035-01-01T11:00:00Z"));
});
