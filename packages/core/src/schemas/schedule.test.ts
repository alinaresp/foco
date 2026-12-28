import { expect, test } from "bun:test";
import { cronText, parseCron, type Schedule } from "./schedule";

test("automations.rejects-bad-cron: solo una hora fija de unos días; ida y vuelta", () => {
  const good: [string, Schedule][] = [
    ["0 9 * * *", { minute: 0, hour: 9, weekdays: [], monthDay: null }],
    ["30 17 * * 1,5,0", { minute: 30, hour: 17, weekdays: [1, 5, 0], monthDay: null }],
    ["5 0 31 * *", { minute: 5, hour: 0, weekdays: [], monthDay: 31 }],
    ["59 23 L * *", { minute: 59, hour: 23, weekdays: [], monthDay: "L" }],
  ];
  for (const [text, schedule] of good) {
    expect(parseCron(text)).toEqual(schedule);
    expect(cronText(schedule)).toBe(text);
  }
  for (const text of [
    "",
    "* * * * *",
    "*/5 9 * * *",
    "0 * * * *",
    "0,30 9 * * *",
    "0 9-17 * * *",
    "0 0 9 * * *",
    "@hourly",
    "H H * * *",
    "60 9 * * *",
    "0 24 * * *",
    "0 9 0 * *",
    "0 9 32 * *",
    "0 9 1 * 1",
    "0 9 * 2 *",
    "0 9 * * 7",
    "0 9 * * 1,1",
    "0 9 * * 5,1",
    "0 9 * * 1L",
    "09 9 * * *",
    " 0 9 * * *",
    "0 9 * * *\n",
    "0 9 * * ".concat("1,".repeat(5_000)),
  ]) {
    expect(parseCron(text), text.slice(0, 40)).toBeNull();
  }
});
