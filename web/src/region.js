// 지역 설정과 객체 `format`의 표시. 화면에 의존하지 않는 함수만 둔다. 원래 값은 바꾸지 않는다.

import { calendarTime, readDate, utcDay, yearZero } from "./dates.js";
import { OmgrError } from "./core.js";

const STYLES = ["full", "long", "medium", "short"];
const NUMBER_STYLES = ["decimal", "currency", "percent", "unit"];
const DATE_KEYS = ["date", "time", "timeZone"];
const NUMBER_KEYS = [
  "style", "currency", "currencyDisplay", "currencySign", "unit", "unitDisplay", "notation", "compactDisplay", "signDisplay",
  "useGrouping", "minimumIntegerDigits", "minimumFractionDigits", "maximumFractionDigits",
];
const CURRENCY = /^[A-Z]{3}$/i;
const NUMERIC = /^[+-]?\d+(\.\d+)?$/;

function check(condition, path) {
  if (!condition) throw new OmgrError("OPTION_INVALID", path);
}

const isObject = (value) => typeof value === "object" && value !== null && !Array.isArray(value);

const formatters = new Map();

/** Intl 객체는 만드는 비용이 커서 언어와 설정별로 한 번만 만든다. */
export function intl(Type, locale, options) {
  const key = `${Type.name}|${locale}|${JSON.stringify(options)}`;
  let found = formatters.get(key);
  if (!found) formatters.set(key, found = new Type(locale, options));
  return found;
}

function accepts(run) {
  try {
    run();
    return true;
  } catch {
    return false;
  }
}

const isTimeZone = (value) => typeof value === "string" && accepts(() => intl(Intl.DateTimeFormat, "en", { timeZone: value }));

/** `{ timeZone, number, currency }`. 모두 생략할 수 있고 `null`은 빈 설정이다. */
export function readRegion(region) {
  if (region === null) return {};
  check(isObject(region), "region");
  for (const key of Object.keys(region)) check(["timeZone", "number", "currency"].includes(key), `region.${key}`);
  const { timeZone, number, currency } = region;
  check(timeZone === undefined || isTimeZone(timeZone), "region.timeZone");
  check(number === undefined || (typeof number === "string" && accepts(() => Intl.getCanonicalLocales(number))), "region.number");
  check(currency === undefined || (typeof currency === "string" && CURRENCY.test(currency)), "region.currency");
  return {
    ...(timeZone !== undefined && { timeZone }),
    ...(number !== undefined && { number }),
    ...(currency !== undefined && { currency: currency.toUpperCase() }),
  };
}

/** 열의 객체 `format`. `date`, `time`, `timeZone`이 있으면 날짜이고 그 밖은 숫자다. 빈 객체는 열의 종류를 따른다. */
export function readValueFormat(format, type, path) {
  check(isObject(format), path);
  const keys = Object.keys(format);
  const date = keys.length === 0 ? type === "date" : keys.some((key) => DATE_KEYS.includes(key));
  for (const key of keys) check((date ? DATE_KEYS : NUMBER_KEYS).includes(key), `${path}.${key}`);
  if (date) {
    for (const name of ["date", "time"]) check(format[name] === undefined || STYLES.includes(format[name]), `${path}.${name}`);
    check(format.timeZone === undefined || isTimeZone(format.timeZone), `${path}.timeZone`);
    return { ...format, kind: "date" };
  }
  const { style = "decimal", currency, unit } = format;
  check(NUMBER_STYLES.includes(style), `${path}.style`);
  check(currency === undefined || (typeof currency === "string" && CURRENCY.test(currency)), `${path}.currency`);
  check(style !== "unit" || typeof unit === "string", `${path}.unit`);
  // 통화는 지역 설정에서 올 수 있으므로 형식 검사에는 아무 통화나 넣는다.
  check(accepts(() => new Intl.NumberFormat("en", { ...format, style, currency: currency ?? "USD" })), path);
  return { ...format, style, kind: "number" };
}

function formatNumber({ kind, ...options }, value, locale, region) {
  const numeric = Number.isFinite(value) || typeof value === "bigint" || (typeof value === "string" && NUMERIC.test(value));
  if (!numeric) return null;
  if (options.style === "currency") {
    options.currency ??= region.currency;
    if (!options.currency) return null;
  }
  return intl(Intl.NumberFormat, region.number ?? locale, options).format(value);
}

/** 그 시간대의 벽시계 숫자를 세계시 기준으로 담는다. 저장할 때는 달력 밖인지도 검사한다. */
export function wall(instant, timeZone) {
  const first = Math.floor(Number(instant) / 60_000) * 60_000;
  return Number(instant) + Math.floor(offsetSeconds(zoneClock(timeZone), first) / 60) * 60_000;
}

const zoneClock = (timeZone) => intl(Intl.DateTimeFormat, "en", { timeZone, timeZoneName: "longOffset" });

// 영어 longOffset의 끝은 GMT 또는 GMT±HH:mm[:ss]다. 음수도 초까지 읽은 뒤 분으로 내린다.
function offsetSeconds(clock, instant) {
  const text = clock.format(instant);
  const sign = text.lastIndexOf("GMT") + 3;
  if (sign === text.length) return 0;
  const hours = Number(text.slice(sign + 1, sign + 3));
  const minutes = hours * 60 + Number(text.slice(sign + 4, sign + 6));
  const seconds = text.length > sign + 6 ? Number(text.slice(sign + 7)) : 0;
  return (text[sign] === "-" ? -1 : 1) * (minutes * 60 + seconds);
}

export function dateText(parsed, locale, options, timeZone) {
  const zone = parsed.offset ? timeZone : "UTC";
  const styles = { ...options };
  if (zone) styles.timeZone = zone;
  if (!parsed.offset && (styles.timeStyle === "long" || styles.timeStyle === "full")) {
    styles.timeStyle = "medium";
  }
  const format = intl(Intl.DateTimeFormat, locale, styles);
  const { date } = parsed;
  let instant = date.getTime();
  let zero = false;
  if (date.getUTCFullYear() < 1973 || date.getUTCFullYear() >= 9999) {
    const clock = zone === "UTC" ? null : zoneClock(zone);
    const first = Math.floor(instant / 60_000) * 60_000;
    const seconds = clock ? offsetSeconds(clock, first) : 0;
    const limited = calendarTime(instant + Math.floor(seconds / 60) * 60_000);
    // 원래 시간대 이름을 유지하면서 초 단위 시차만 걷어 낸다.
    const moved = limited - seconds * 1000;
    if (clock && (moved !== instant || instant !== first) && offsetSeconds(clock, moved) !== seconds) {
      // 시차가 분 도중에 뛰어 실제로는 없는 벽시각이다.
      const name = format.formatToParts(first).find(({ type }) => type === "timeZoneName");
      const utc = intl(Intl.DateTimeFormat, locale, { ...styles, timeZone: "UTC" });
      const parts = utc.formatToParts(limited).map((part) => part.type === "timeZoneName" && name ? name : part);
      return new Date(limited).getUTCFullYear() === 0 ? yearZero(utc, parts) : parts.map(({ value }) => value).join("");
    }
    instant = moved;
    zero = new Date(limited).getUTCFullYear() === 0;
  }
  return zero ? yearZero(format, format.formatToParts(instant)) : format.format(instant);
}

function formatDate({ date, time, timeZone }, value, locale, region) {
  const zone = timeZone ?? region.timeZone;
  const options = {
    ...((date || !time) && { dateStyle: date ?? "medium" }),
    ...(time && { timeStyle: time }),
  };
  if (typeof value === "string" || typeof value === "number") {
    const parsed = readDate(value);
    if (!parsed || (parsed.day && time && !date)) return null;
    if (parsed.day) delete options.timeStyle;
    return dateText(parsed, locale, options, zone);
  }
  if (!(value instanceof Date)) return null;
  const at = new Date(value);
  if (Number.isNaN(at.getTime())) return null;
  return intl(Intl.DateTimeFormat, locale, { ...options, ...(zone && { timeZone: zone }) }).format(at);
}

/** 빈 값은 빈 글자다. 그 형식으로 읽을 수 없는 값은 `null`이며 부르는 쪽이 원래 글자를 보인다. */
export function formatValue(format, value, { locale, region = {} }) {
  if (value === null || value === undefined || value === "") return "";
  return (format.kind === "date" ? formatDate : formatNumber)(format, value, locale, region);
}

const zones = new Map();

/** 그 시간대(없으면 브라우저의 시간대)가 협정 세계시보다 앞선 분. 바뀌는 때마다 `[1970년부터 센 분, 차이]`를 적는다. */
export function offsetsOf(timeZone = new Intl.DateTimeFormat().resolvedOptions().timeZone) {
  const kept = zones.get(timeZone);
  if (kept) return kept;
  const clock = zoneClock(timeZone);
  const at = (minute) => Math.floor(offsetSeconds(clock, minute * 60_000) / 60);
  const calendar = buildOffsets(timeZone, at);
  zones.set(timeZone, calendar);
  return calendar;
}

const january = (year) => Date.UTC(year, 0) / 60_000;
const yearOf = (minute) => new Date(minute * 60_000).getUTCFullYear();

function shape(year) {
  const leap = january(year + 1) - january(year) === 366 * 1440;
  return new Date(Date.UTC(year, 0)).getUTCDay() + (leap ? 7 : 0);
}

function buildOffsets(timeZone, at) {
  // 첫 변화는 1800년대다. 원래 시차를 빼면 세계시는 전날까지 갈 수 있다.
  const earliest = utcDay(0, 1, 1).getTime() / 60_000 - 1440;
  let from = january(1800);
  if (at(earliest) !== at(from) || at(january(1000)) !== at(from)) from = earliest;
  const offsets = [[from, at(from)]];
  if (/^[+-]/.test(timeZone)) return { offsets };
  // 전환 시각을 직접 읽을 수 있으면 분 중간의 변화는 다음 분부터 싣는다.
  const temporal = globalThis.Temporal;
  let point = temporal?.ZonedDateTime?.prototype.getTimeZoneTransition
    ? temporal.Instant.fromEpochMilliseconds(from * 60_000).toZonedDateTimeISO(timeZone) : null;
  for (const repeatFrom of [2038, 2101]) {
    const end = january(repeatFrom + 28);
    if (point) {
      while (point) {
        const next = point.getTimeZoneTransition("next");
        if (!next || next.epochMilliseconds >= end * 60_000) break;
        const minute = Math.ceil(next.epochMilliseconds / 60_000);
        const offset = at(minute);
        if (minute < end && offset !== offsets.at(-1)[1]) offsets.push([minute, offset]);
        point = next;
      }
    } else {
      scan(offsets, at, from, end);
    }
    const changes = offsets.slice(1).filter(([minute]) => minute >= january(repeatFrom));
    if (matches(at, repeatFrom, changes, offsets.at(-1)[1])) {
      return changes.length ? { offsets, repeatFrom } : { offsets };
    }
    from = end;
  }
  return { offsets };
}

// 가장 짧은 두 변화 사이(6일 23시간)보다 좁게 훑고 바뀌는 첫 분만 이분 탐색한다.
function scan(offsets, at, from, end) {
  const step = 6 * 1440 + 22 * 60;
  for (let low = from; low < end - 1;) {
    let high = Math.min(low + step, end - 1);
    const previous = offsets.at(-1)[1];
    const offset = at(high);
    if (offset !== previous) {
      while (high - low > 1) {
        const middle = Math.floor((low + high) / 2);
        if (at(middle) === previous) low = middle;
        else high = middle;
      }
      offsets.push([high, at(high)]);
    }
    low = high;
  }
}

function matches(at, first, changes, last) {
  const years = new Map();
  for (let year = first; year < first + 28; year++) {
    if (!years.has(shape(year))) years.set(shape(year), year);
  }
  for (const year of [first + 28, first + 29, 2099, 2100, 2101, 2199, 2200, 2201, 2399, 2400, 2401, 5000, 9999]) {
    if (year < first + 28) continue;
    const same = years.get(shape(year));
    const start = january(year);
    const source = january(same);
    if (at(start) !== last || at(start + 182 * 1440) !== at(source + 182 * 1440)) return false;
    for (const [minute, offset] of changes) {
      if (yearOf(minute) !== same) continue;
      const target = start + (minute - source);
      if (at(target) !== offset || at(target - 1) === offset) return false;
    }
  }
  return true;
}
