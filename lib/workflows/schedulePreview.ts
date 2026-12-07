// Pure helpers that turn a workflow's schedule settings into plain-language
// facts for the Review step: when the first post goes out, when the last one
// does, and how many posts that adds up to. No browser or server APIs besides
// Intl, so it can be unit-tested.

export const DAY_NAMES = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
] as const;

const SHORT_DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const SHORT_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const MONTHS_BY_DURATION: Record<string, number> = {
  "1_month": 1,
  "3_months": 3,
  "6_months": 6,
  "12_months": 12,
};

const DURATION_LABELS: Record<string, string> = {
  "1_month": "1 month",
  "3_months": "3 months",
  "6_months": "6 months",
  "12_months": "12 months",
  unlimited: "No end date",
  custom: "Custom date range",
};

// Safety cap so a bad input can never loop for long.
const MAX_SCAN_DAYS = 3700;

export type PreviewInput = {
  days: string[];
  times: string[];
  timezone: string;
  duration: string;
  customStart?: string | null;
  customEnd?: string | null;
  now?: Date;
};

export type PostMoment = { dateKey: string; time: string; label: string };

export type SchedulePreview = {
  first: PostMoment | null;
  last: PostMoment | null;
  /** null when the workflow has no end date */
  totalPosts: number | null;
  /** true when today is a posting day but every time today has already passed */
  skipsToday: boolean;
  durationLabel: string;
  daysLabel: string;
  timesLabel: string;
};

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

export function durationLabel(duration: string): string {
  return DURATION_LABELS[duration] ?? duration.replace(/_/g, " ");
}

/** "YYYY-MM-DD" and "HH:MM" for `now` in the given IANA timezone. */
export function zonedNow(now: Date, timezone: string): { dateKey: string; hhmm: string } {
  let tz = timezone;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
  } catch {
    tz = "UTC";
  }
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "00";
  return { dateKey: `${get("year")}-${get("month")}-${get("day")}`, hhmm: `${get("hour")}:${get("minute")}` };
}

function parseKey(key: string): Date {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(Date.UTC(y, (m || 1) - 1, d || 1));
}

function toKey(d: Date): string {
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

function addDays(key: string, n: number): string {
  const d = parseKey(key);
  d.setUTCDate(d.getUTCDate() + n);
  return toKey(d);
}

function addMonths(key: string, months: number): string {
  const d = parseKey(key);
  d.setUTCMonth(d.getUTCMonth() + months);
  return toKey(d);
}

export function formatMoment(dateKey: string, time: string): string {
  const d = parseKey(dateKey);
  return `${SHORT_DAYS[d.getUTCDay()]} ${d.getUTCDate()} ${SHORT_MONTHS[d.getUTCMonth()]}, ${time}`;
}

export function computePreview(input: PreviewInput): SchedulePreview {
  const now = input.now ?? new Date();
  const today = zonedNow(now, input.timezone);

  const daySet = new Set(input.days.map((d) => d.trim().toLowerCase()));
  const times = Array.from(new Set(input.times.filter((t) => /^\d{2}:\d{2}$/.test(t)))).sort();

  const start = input.customStart && input.customStart > today.dateKey ? input.customStart : today.dateKey;

  let end: string | null;
  if (input.duration === "unlimited") end = null;
  else if (input.duration === "custom") end = input.customEnd || null;
  else if (input.customEnd) end = input.customEnd;
  else end = addMonths(start, MONTHS_BY_DURATION[input.duration] ?? 1);

  const orderedDays = DAY_NAMES.filter((d) => daySet.has(d.toLowerCase())).map((d) => d.slice(0, 3));
  const base = {
    durationLabel: durationLabel(input.duration),
    daysLabel: orderedDays.length === 7 ? "Every day" : orderedDays.join(", "),
    timesLabel: times.join(", "),
  };

  if (daySet.size === 0 || times.length === 0) {
    return { first: null, last: null, totalPosts: end ? 0 : null, skipsToday: false, ...base };
  }

  const matches = (key: string) => daySet.has(DAY_NAMES[parseKey(key).getUTCDay()].toLowerCase());
  const isFuture = (key: string, t: string) => key > today.dateKey || (key === today.dateKey && t > today.hhmm);

  let first: PostMoment | null = null;
  for (let i = 0; i < MAX_SCAN_DAYS; i++) {
    const key = addDays(start, i);
    if (end && key > end) break;
    if (!matches(key)) continue;
    const t = times.find((x) => isFuture(key, x));
    if (t) {
      first = { dateKey: key, time: t, label: formatMoment(key, t) };
      break;
    }
  }

  let last: PostMoment | null = null;
  let total: number | null = null;
  if (end) {
    total = 0;
    for (let i = 0; i < MAX_SCAN_DAYS; i++) {
      const key = addDays(start, i);
      if (key > end) break;
      if (!matches(key)) continue;
      for (const t of times) {
        if (!isFuture(key, t)) continue;
        total += 1;
        last = { dateKey: key, time: t, label: formatMoment(key, t) };
      }
    }
  }

  const skipsToday =
    start === today.dateKey && matches(today.dateKey) && !times.some((t) => isFuture(today.dateKey, t));

  return { first, last, totalPosts: total, skipsToday, ...base };
}
