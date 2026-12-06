// The SessionClock rule (circuit C2) in plain TypeScript, so the app can say when the weekend caps start
// ("safe until") without hundreds of eth_calls. It mirrors contracts/src/libraries/MarketTime.sol and the
// reference rule in contracts/test/Base.t.sol; the keeper e2e test checks it against GuardRouter.marketStateAt.

export const SESSION = 0;
export const EXTENDED = 1;
export const CLOSING_SOON = 2;
export const CLOSED = 3;

const DAY = 86_400;
const SLOT = 1_800;

export interface DayFlags {
  holToday: boolean;
  holTomorrow: boolean;
  earlyClose: boolean;
}

/** HolidayCalendar.lookup(day), possibly cached. */
export type FlagsLookup = (day: number) => DayFlags | Promise<DayFlags>;

export const dayIndex = (ts: number) => Math.floor(ts / DAY);
/** 0 = Monday ... 6 = Sunday (1970-01-01 was a Thursday). */
export const dow = (day: number) => (day + 3) % 7;
export const slotOf = (ts: number) => Math.floor((ts % DAY) / SLOT);

export function daysFromCivil(y: number, m: number, d: number): number {
  if (m <= 2) y -= 1;
  const era = Math.floor(y / 400);
  const yoe = y - era * 400;
  const mp = m > 2 ? m - 3 : m + 9;
  const doy = Math.floor((153 * mp + 2) / 5) + d - 1;
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
  return era * 146097 + doe - 719468;
}

const firstSundayOnOrAfter = (day: number) => day + ((13 - dow(day)) % 7);

/** US daylight time: second Sunday of March 07:00 UTC to first Sunday of November 06:00 UTC. */
export function isUsDst(ts: number): boolean {
  const y = new Date(ts * 1000).getUTCFullYear();
  const start = (firstSundayOnOrAfter(daysFromCivil(y, 3, 1)) + 7) * DAY + 7 * 3600;
  const end = firstSundayOnOrAfter(daysFromCivil(y, 11, 1)) * DAY + 6 * 3600;
  return ts >= start && ts < end;
}

/** C2's answer for a timestamp, given that day's calendar flags. */
export function clockState(ts: number, f: DayFlags): number {
  const d = dow(dayIndex(ts));
  const slot = slotOf(ts);
  if (d >= 5 || f.holToday) return CLOSED;
  const dst = isUsDst(ts);
  const open = dst ? 27 : 29;
  const close = f.earlyClose ? (dst ? 34 : 36) : dst ? 40 : 42;
  if ((d === 4 || f.holTomorrow) && slot >= close - 4) return CLOSING_SOON;
  if (slot >= open && slot < close) return SESSION;
  return EXTENDED;
}

/** LeverageGuard applies the weekend caps in CLOSING_SOON and CLOSED. */
export const weekendCaps = (state: number) => state >= CLOSING_SOON;

/** Every closing-soon entry across consecutive UTC days, including separate holiday and Friday windows. */
export function closingSoonStarts(firstDay: number, flags: readonly DayFlags[]): number[] {
  const starts: number[] = [];
  let previous: number | undefined;
  for (let i = 0; i < flags.length; i++) {
    const midnight = (firstDay + i) * DAY;
    for (let ts = midnight; ts < midnight + DAY; ts += SLOT) {
      const state = clockState(ts, flags[i]);
      if (state === CLOSING_SOON && previous !== CLOSING_SOON) starts.push(ts);
      previous = state;
    }
  }
  return starts;
}

/**
 * The next 30-minute boundary at or after `from` where `pred(state)` holds, searching up to `days` ahead.
 * Returns undefined if none (for example, no weekday in the window).
 */
export async function nextWhere(
  from: number,
  lookup: FlagsLookup,
  pred: (state: number) => boolean,
  days = 10,
): Promise<{ ts: number; state: number } | undefined> {
  const cache = new Map<number, DayFlags>();
  const flags = async (day: number) => {
    let f = cache.get(day);
    if (!f) {
      f = await lookup(day);
      cache.set(day, f);
    }
    return f;
  };
  let ts = from;
  const s0 = clockState(ts, await flags(dayIndex(ts)));
  if (pred(s0)) return { ts, state: s0 };
  ts = Math.floor(from / SLOT) * SLOT + SLOT;
  const end = from + days * DAY;
  for (; ts <= end; ts += SLOT) {
    const s = clockState(ts, await flags(dayIndex(ts)));
    if (pred(s)) return { ts, state: s };
  }
  return undefined;
}
