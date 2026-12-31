// 편집기의 글자와 저장할 값 사이의 변환, 셀의 규칙. DOM을 쓰지 않는다.

import { calendarTime, readDate } from "./dates.js";
import { intl, wall } from "./region.js";
import { plain } from "./sources.js";

const TIME = /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/;
/** 배정밀도로 정확히 담을 수 있는 유효 숫자 */
const DIGITS = 15;

/** 검증할 플러그인이 꺼진 자리. 확인하지 못한 값을 저장하지 않게 한다. */
export const UNAVAILABLE = () => {};

export const isEmpty = (value) => value === null || value === undefined || value === "" || (Array.isArray(value) && value.length === 0);

const wrong = (error) => ({ error });

// ── 숫자 ─────────────────────────────────────────────────────

function separators(locale) {
  const parts = intl(Intl.NumberFormat, locale, { useGrouping: true, minimumFractionDigits: 1 }).formatToParts(1234567.5);
  const find = (type, fallback) => parts.find((part) => part.type === type)?.value ?? fallback;
  return { group: find("group", ","), decimal: find("decimal", ".") };
}

let currencies = null;
/** `SKU`처럼 통화가 아닌 세 글자를 떼면 품목 코드가 숫자로 저장된다. */
function isCurrency(name) {
  currencies ??= new Set(Intl.supportedValuesOf?.("currency") ?? ["KRW", "USD", "EUR", "JPY", "CNY", "GBP"]);
  return currencies.has(name.toUpperCase());
}

/** 앞이나 뒤에 붙은 통화 기호와 이름을 뗀다. */
const withoutUnit = (text) => text
  .replace(/^([+-]?)\s*(?:[A-Za-z]{0,3}\p{Sc}|([A-Za-z]{3})(?![A-Za-z]))\s*/u, (all, sign, name) => (name && !isCurrency(name) ? all : sign))
  .replace(/\s*(?:\p{Sc}|원|(?<![A-Za-z])([A-Za-z]{3}))$/u, (all, name) => (name && !isCurrency(name) ? all : "")).trim();

/** 천 단위 구분은 제자리에 있을 때만 받는다. `loose`면 통화 기호와 괄호 음수도 읽는다. */
export function readNumber(text, locale, { loose = false } = {}) {
  let body = text.normalize("NFKC").replace(/[−–]/g, "-").trim();
  let { group, decimal } = separators(locale);
  if (/\s/.test(group)) group = " ";
  let negative = false;
  if (loose) {
    body = withoutUnit(body);
    const inside = /^\((.+)\)$/.exec(body);
    if (inside) {
      negative = true;
      body = withoutUnit(inside[1].trim());
    }
  }
  const sign = /^[+-]/.exec(body)?.[0] ?? "";
  if (sign) body = body.slice(1).trim();
  if (group === " ") body = body.replace(/\s/g, " ");
  else if (/\s/.test(body)) return wrong("number");
  const [whole, fraction = "", ...more] = body.split(decimal);
  if (more.length > 0 || (negative && sign)) return wrong("number");
  const groups = whole.split(group);
  if (groups.length > 1 && !(/^\d{1,3}$/.test(groups[0]) && /^\d{3}$/.test(groups.at(-1)) && groups.slice(1, -1).every((part) => /^\d{2,3}$/.test(part)))) return wrong("number");
  const digits = groups.join("");
  if (!/^\d*$/.test(digits) || !/^\d*$/.test(fraction) || digits + fraction === "") return wrong("number");
  // 더 긴 수는 저장하면서 끝자리가 바뀐다.
  if (`${digits}${fraction}`.replace(/^0+/, "").replace(fraction === "" ? /0+$/ : /$^/, "").length > DIGITS) return wrong("digits");
  const value = Number(`${digits || "0"}.${fraction || "0"}`);
  // 담을 수 있는 크기를 벗어났다.
  if (!Number.isFinite(value) || (value === 0 && /[1-9]/.test(digits + fraction))) return wrong("digits");
  return { value: (negative || sign === "-") && value !== 0 ? -value : value };
}

/** 십진수의 자리만 옮긴다. 0.07 * 100처럼 곱하면 끝자리가 틀어진다. */
function shift(value, places) {
  const moved = Number(`${value}e${places}`);
  return Number.isNaN(moved) ? value * 10 ** places : moved;
}

function numberText(value, locale) {
  const text = String(value);
  if (!/^-?\d+(\.\d+)?$/.test(text)) return text;
  return text.replace(".", separators(locale).decimal);
}

// ── 일시 ─────────────────────────────────────────────────────

/** 벽시계의 시각을 실제 시각으로 바꾼다. 시간대의 차이는 그 무렵의 것으로 한 번 더 맞춘다. */
function instantOf(target, timeZone) {
  let guess = target;
  for (let pass = 0; pass < 2; pass += 1) {
    guess += target - wall(guess, timeZone);
  }
  return guess;
}

const zoneOf = (timeZone) => timeZone ?? new Intl.DateTimeFormat().resolvedOptions().timeZone;

function localText(instant, timeZone) {
  return new Date(calendarTime(wall(instant, zoneOf(timeZone)))).toISOString().slice(0, 23);
}

/** 시간대가 적힌 일시는 화면에 보이는 시간대로 고치고 원래 표기로 돌려놓는다. */
function momentText(value, timeZone) {
  const parts = readDate(value);
  if (!parts) return "";
  if (parts.day) return value + "T00:00";
  if (!parts.offset) return value.slice(0, 16).replace(" ", "T");
  return localText(parts.utc, timeZone).slice(0, 16);
}

/** 자정이 없으면 그날에 들어선 첫 분을 찾는다. 하루를 통째로 건너뛰면 저장하지 않는다. */
function dayValue(day, timeZone) {
  const zone = zoneOf(timeZone);
  const target = day.getTime();
  let instant = instantOf(target, zone);
  if (wall(instant, zone) !== target) {
    const minute = 60_000;
    let low = target / minute - 1440;
    let high = target / minute + 1440;
    while (high - low > 1) {
      const middle = Math.floor((low + high) / 2);
      if (wall(middle * minute, zone) < target) low = middle;
      else high = middle;
    }
    instant = high * minute;
    if (wall(instant, zone) >= target + 86_400_000) return wrong("gap");
  }
  return readDate(instant) ? { value: instant } : wrong("date");
}

function momentValue(text, before, timeZone) {
  const numeric = typeof before === "number";
  const parts = numeric ? null : readDate(before);
  if (!numeric && !parts?.between) return { value: text };
  const tail = parts?.second ? ":00" : "";
  if (!numeric && !parts.offset) return { value: text.replace("T", parts.between) + tail };
  const zone = zoneOf(timeZone);
  const target = readDate(text).utc;
  const instant = instantOf(target, zone);
  // 서머타임이 시작될 때 건너뛰는 시각이다.
  if (wall(instant, zone) !== target) return wrong("gap");
  if (numeric) return readDate(instant) ? { value: instant } : wrong("date");
  const { between, offset, shift } = parts;
  const local = new Date(instant + shift * 60_000).toISOString();
  if (local.length !== 24) return wrong("date");
  return { value: `${local.slice(0, 10)}${between}${local.slice(11, 16)}${tail}${offset}` };
}

const isDay = (text) => Boolean(readDate(text)?.day);

// ── 편집기 ───────────────────────────────────────────────────

/** 편집기에 처음 넣을 글자. `context`는 `{ locale, timeZone }`이다. */
export function inputText(editor, value, { locale = "ko", timeZone = null } = {}) {
  const given = plain(value);
  if (given === null) return "";
  switch (editor.kind) {
    case "number":
    case "currency":
      return typeof given === "number" ? numberText(given, locale) : String(given);
    case "percent":
      return typeof given === "number" ? numberText(editor.stored === "number" ? given : shift(given, 2), locale) : String(given);
    case "date":
      if (typeof given === "number") return momentText(given, timeZone).slice(0, 10);
      return typeof given === "string" && isDay(given.slice(0, 10)) ? given.slice(0, 10) : "";
    case "datetime":
      return momentText(given, timeZone);
    case "time":
      return typeof given === "string" && TIME.test(given) ? given : "";
    default:
      return String(given);
  }
}

/** 친 글자를 저장할 값으로 바꾼다. 읽을 수 없으면 `{ error }`이고 값은 문구의 이름이다. */
export function readInput(editor, text, before, { locale = "ko", timeZone = null } = {}) {
  const { kind } = editor;
  if (kind === "text" || kind === "textarea") return { value: text === "" && (before === null || before === undefined) ? null : text };
  const trimmed = text.trim();
  if (trimmed === "") return { value: null };
  switch (kind) {
    case "number":
      return readNumber(trimmed, locale);
    case "currency":
      return readNumber(trimmed, locale, { loose: true });
    case "percent": {
      const read = readNumber(trimmed.replace(/[%％]$/, ""), locale);
      return read.error || editor.stored === "number" ? read : { value: shift(read.value, -2) };
    }
    case "date": {
      const day = readDate(trimmed)?.day;
      if (!day) return wrong("date");
      return typeof plain(before) === "number" ? dayValue(day, timeZone) : { value: trimmed };
    }
    case "datetime": {
      const parts = readDate(trimmed);
      if (!parts?.between || parts.offset) return wrong("date");
      return momentValue(trimmed.slice(0, 16).replace(" ", "T"), plain(before), timeZone);
    }
    case "time":
      return TIME.test(trimmed) ? { value: trimmed } : wrong("time");
    case "color":
      return /^#[0-9a-f]{6}$/i.test(trimmed) ? { value: trimmed.toLowerCase() } : wrong("color");
    default:
      return { value: text };
  }
}

// ── 규칙 ─────────────────────────────────────────────────────

/** 순서를 견줄 수 있는 값. 날짜는 같은 길이까지만 견준다. 둘 다 시간대가 있으면 실제 시각을 견준다. */
function beyond(value, limit, type, timeZone) {
  if (typeof limit === "number") return typeof value === "number" ? value - limit : 0;
  const right = readDate(limit);
  if (type === "date" && typeof value === "number") {
    const parts = readDate(value);
    if (!parts || !right) return 0;
    if (right.offset) return parts.utc - right.utc;
    value = localText(parts.utc, timeZone);
  }
  if (typeof value !== "string") return 0;
  const left = readDate(value);
  if (left?.offset && right?.offset) return left.utc - right.utc;
  const length = Math.min(value.length, limit.length);
  const [one, other] = [value.slice(0, length).replace(" ", "T"), limit.slice(0, length).replace(" ", "T")];
  return one < other ? -1 : one > other ? 1 : 0;
}

/**
 * 셀의 규칙을 차례로 보고 처음 어긋난 까닭을 돌려준다. 맞으면 null이다.
 * `taken(value)`는 같은 값이 다른 행에 있는지, `failed(error)`는 앱의 함수가 던진 오류를 알릴 곳이다.
 */
export function ruleProblem({ type, rules = {} }, value, row, { t, timeZone, taken = () => false, failed = () => {} }) {
  const say = (name, values) => rules.messages?.[name] ?? t(`rule.${name}`, values);
  if (isEmpty(value)) {
    if (rules.required) return say("required");
  } else {
    const length = typeof value === "string" ? [...value].length : Array.isArray(value) ? value.length : null;
    if (length !== null && length < (rules.minLength ?? 0)) return say("minLength", { count: rules.minLength });
    if (length !== null && length > (rules.maxLength ?? Infinity)) return say("maxLength", { count: rules.maxLength });
    if (rules.min !== undefined && beyond(value, rules.min, type, timeZone) < 0) return say("min", { limit: rules.min });
    if (rules.max !== undefined && beyond(value, rules.max, type, timeZone) > 0) return say("max", { limit: rules.max });
    if (rules.pattern && !rules.pattern.test(String(value))) return say("pattern");
    if (rules.unique && taken(value)) return say("unique");
  }
  if (!rules.validate) return null;
  if (rules.validate === UNAVAILABLE) return say("unavailable");
  try {
    const answer = rules.validate(value, row);
    return typeof answer === "string" && answer !== "" ? answer : null;
  } catch (error) {
    failed(error);
    return say("validate");
  }
}

/** 화면의 판이 받은 판보다 새것인지. 견줄 수 없는 판이면 아니라고 본다. */
export function isOlder(given, current) {
  if (typeof given === "number" && typeof current === "number") return given < current;
  if (typeof given === "string" && typeof current === "string" && given.length === current.length) return given < current;
  return false;
}
