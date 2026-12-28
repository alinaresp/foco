// Las fechas de una regla, contra las de otra librería (`rrule`), y sin perder tiempo con las que no dan ninguna.
import { expect, test } from "bun:test";
import * as fc from "fast-check";
import { rrulestr } from "rrule";
import {
  FREQUENCIES,
  parseRule,
  type RecurrenceRule,
  ruleText,
  WEEKDAYS,
} from "../schemas/recurrence";
import { anchored, latestDate, nextDate } from "./dates";

const day = (text: string) => Temporal.PlainDate.from(text);
const next = (rule: string, from: string, today = from) =>
  nextDate(anchored(parseRule(rule)!, day(from)), day(from), day(today))?.toString() ?? null;

test("la siguiente es posterior a la de la tarea y no ha pasado", () => {
  // Del lunes 5, hecha el jueves 22: el lunes 26 (PRD DP-28).
  expect(next("FREQ=WEEKLY", "2026-01-05", "2026-01-22")).toBe("2026-01-26");
  expect(next("FREQ=WEEKLY", "2026-01-05", "2026-01-26")).toBe("2026-01-26");
  // Antes de tiempo, no se repite la misma.
  expect(next("FREQ=WEEKLY", "2026-01-26", "2026-01-22")).toBe("2026-02-02");
  expect(next("FREQ=WEEKLY;INTERVAL=2;BYDAY=TH,MO", "2026-01-08")).toBe("2026-01-19");
  expect(next("FREQ=MONTHLY", "2026-01-31")).toBe("2026-03-31");
  expect(next("FREQ=MONTHLY;BYMONTHDAY=-1", "2026-01-31")).toBe("2026-02-28");
  expect(next("FREQ=YEARLY", "2028-02-29")).toBe("2032-02-29");
});

test("una que no da ninguna fecha lo dice, y pronto", () => {
  const started = performance.now();
  expect(next("FREQ=MONTHLY;INTERVAL=12;BYMONTHDAY=30", "2026-02-10")).toBeNull();
  expect(next("FREQ=DAILY", "9999-12-31")).toBeNull();
  expect(next("FREQ=DAILY", "0001-01-01", "9998-01-01")).toBe("9998-01-01");
  expect(performance.now() - started).toBeLessThan(5_000);
});

const date = fc.integer({ min: 0, max: 20_000 }).map((days) => day("2020-01-01").add({ days }));
const rule = fc
  .record({
    freq: fc.constantFrom(...FREQUENCIES),
    interval: fc.integer({ min: 1, max: 6 }),
    days: fc.uniqueArray(fc.constantFrom(...WEEKDAYS)),
    monthDay: fc.option(fc.oneof(fc.integer({ min: 1, max: 31 }), fc.constant(-1))),
  })
  .map(({ freq, interval, days, monthDay }): RecurrenceRule => ({
    freq,
    interval,
    weekdays: freq === "WEEKLY" ? WEEKDAYS.filter((one) => days.includes(one)) : [],
    monthDay: freq === "MONTHLY" ? monthDay : null,
  }));

test("da lo mismo que la otra librería", () => {
  fc.assert(
    fc.property(rule, date, fc.integer({ min: 0, max: 400 }), (written, from, late) => {
      const full = anchored(written, from);
      const today = from.add({ days: late });
      const utc = (one: Temporal.PlainDate) =>
        new Date(one.toZonedDateTime("UTC").epochMilliseconds);
      const other = rrulestr(
        `DTSTART:${from.toString().replaceAll("-", "")}T000000Z\nRRULE:${ruleText(full)}`,
      );
      const text = (found: Date | null) => found?.toISOString().slice(0, 10) ?? null;
      const since = late === 0 ? from.add({ days: 1 }) : today;
      expect(nextDate(full, from, today)?.toString() ?? null).toBe(
        text(other.after(utc(since), true)),
      );
      const last = text(other.before(utc(today), true));
      expect(latestDate(full, from, today)?.toString() ?? null).toBe(
        last === from.toString() ? null : last,
      );
    }),
    { numRuns: 300 },
  );
});

test("recurrence.rejects-bombs: solo se admite el vocabulario cerrado", () => {
  for (const bomb of [
    "",
    "FREQ=SECONDLY",
    "FREQ=MINUTELY;INTERVAL=1",
    "FREQ=HOURLY",
    "FREQ=DAILY;BYHOUR=0,1,2,3;BYMINUTE=0,1,2",
    "FREQ=DAILY;BYSECOND=0",
    "FREQ=DAILY;COUNT=1000000000",
    "FREQ=DAILY;UNTIL=99991231",
    "FREQ=YEARLY;BYYEARDAY=1,2,3",
    "FREQ=DAILY;INTERVAL=0",
    "FREQ=DAILY;INTERVAL=-1",
    "FREQ=DAILY;INTERVAL=100",
    "FREQ=DAILY;INTERVAL=1e9",
    "FREQ=DAILY;FREQ=SECONDLY",
    "FREQ=DAILY;",
    "FREQ=DAILY\nRRULE:FREQ=SECONDLY",
    "FREQ=DAILY\nRDATE:20260101T000000Z",
    "RSCALE=HEBREW;FREQ=DAILY",
    "freq=daily",
    "FREQ=DAILY;BYDAY=MO",
    "FREQ=WEEKLY;BYDAY=",
    "FREQ=WEEKLY;BYDAY=MO,MO",
    "FREQ=WEEKLY;BYDAY=1MO",
    "FREQ=MONTHLY;BYMONTHDAY=0",
    "FREQ=MONTHLY;BYMONTHDAY=32",
    "FREQ=MONTHLY;BYMONTHDAY=1,2,3",
    `FREQ=WEEKLY;BYDAY=${"MO,".repeat(1_000_000)}`,
  ]) {
    expect({ bomb: bomb.slice(0, 60), rule: parseRule(bomb) }).toEqual({
      bomb: bomb.slice(0, 60),
      rule: null,
    });
  }
  fc.assert(fc.property(rule, (one) => expect(parseRule(ruleText(one))).toEqual(one)));
});
