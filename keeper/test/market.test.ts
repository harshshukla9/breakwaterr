import { test } from "node:test";
import assert from "node:assert/strict";
import { CLOSED, CLOSING_SOON, clockState, closingSoonStarts, EXTENDED, isUsDst, nextWhere, SESSION, weekendCaps, type DayFlags } from "../../sdk/market.ts";

const utc = (y: number, m: number, d: number, h: number, mi = 0) => Date.UTC(y, m - 1, d, h, mi) / 1000;
const none: DayFlags = { holToday: false, holTomorrow: false, earlyClose: false };

// Thanksgiving week 2026: Thu 26 closed, Fri 27 early close
const cal = (day: number): DayFlags => {
  const d = (y: number, m: number, dd: number) => Math.floor(utc(y, m, dd, 0) / 86400);
  const closed = new Set([d(2026, 11, 26), d(2026, 12, 25)]);
  const early = new Set([d(2026, 11, 27), d(2026, 12, 24)]);
  return { holToday: closed.has(day), holTomorrow: closed.has(day + 1), earlyClose: early.has(day) };
};

test("clock states", () => {
  assert.equal(clockState(utc(2026, 11, 24, 15), none), SESSION, "Tue 15:00 UTC, standard time: 14:30 open");
  assert.equal(clockState(utc(2026, 11, 24, 14), none), EXTENDED, "before the open");
  assert.equal(clockState(utc(2026, 11, 24, 21), none), EXTENDED, "after a normal close");
  assert.equal(clockState(utc(2026, 11, 25, 19), cal(Math.floor(utc(2026, 11, 25, 0) / 86400))), CLOSING_SOON, "eve of Thanksgiving");
  assert.equal(clockState(utc(2026, 11, 25, 18, 30), cal(Math.floor(utc(2026, 11, 25, 0) / 86400))), SESSION);
  assert.equal(clockState(utc(2026, 11, 28, 12), none), CLOSED, "Saturday");
  assert.equal(clockState(utc(2026, 11, 20, 23, 30), none), CLOSING_SOON, "Friday evening stays CLOSING_SOON until midnight");
  assert.equal(clockState(utc(2026, 7, 10, 18), none), CLOSING_SOON, "Friday in daylight time: close 20:00 UTC");
  assert.equal(clockState(utc(2026, 7, 10, 17, 30), none), SESSION);
});

test("DST boundaries", () => {
  assert.equal(isUsDst(utc(2026, 3, 8, 6, 59)), false);
  assert.equal(isUsDst(utc(2026, 3, 8, 7)), true);
  assert.equal(isUsDst(utc(2026, 11, 1, 5, 59)), true);
  assert.equal(isUsDst(utc(2026, 11, 1, 6)), false);
});

test("weekly markers retain both Thanksgiving and early-close Friday risk windows", () => {
  const monday = utc(2026, 11, 23, 0) / 86400;
  const flags = Array.from({ length: 7 }, (_, i) => cal(monday + i));
  assert.deepEqual(closingSoonStarts(monday, flags), [utc(2026, 11, 25, 19), utc(2026, 11, 27, 16)]);
  assert.equal(clockState(utc(2026, 11, 27, 15), flags[4]), SESSION, "weekday rules return before Friday's second window");
});

test("weekly markers emit one Friday entry without duplicates in standard and daylight time", () => {
  const flags = Array.from({ length: 7 }, () => none);
  assert.deepEqual(closingSoonStarts(utc(2026, 11, 16, 0) / 86400, flags), [utc(2026, 11, 20, 19)]);
  assert.deepEqual(closingSoonStarts(utc(2026, 7, 6, 0) / 86400, flags), [utc(2026, 7, 10, 18)]);
});

test("next weekend-cap start", async () => {
  const r = await nextWhere(utc(2026, 11, 24, 15), cal, weekendCaps);
  assert.deepEqual(r, { ts: utc(2026, 11, 25, 19), state: CLOSING_SOON }, "Wednesday before Thanksgiving, 19:00 UTC");
  const now = await nextWhere(utc(2026, 11, 28, 12), cal, weekendCaps);
  assert.equal(now?.ts, utc(2026, 11, 28, 12), "already in weekend caps");
  const reopen = await nextWhere(utc(2026, 11, 28, 12), cal, (s) => !weekendCaps(s));
  assert.equal(reopen?.ts, utc(2026, 11, 30, 0), "Monday 00:00 UTC is EXTENDED");
  assert.equal(reopen?.state, EXTENDED);
  assert.equal(CLOSED, 3);
});
