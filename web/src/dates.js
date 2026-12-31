// 조회와 같은 꼴로 날짜와 일시를 읽는다. 0~99년을 1900년대로 바꾸지 않는다.

export function utcDay(year, month, day) {
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  return date;
}

const ISO = /^(\d{4})-(\d{2})-(\d{2})(?:([T ])([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d)(?:\.(\d+))?)?([Zz]|([+-])([01]\d|2[0-3])(?::?([0-5]\d))?)?)?$/;

/** 시간대가 없으면 적힌 날짜와 시각을 그대로 쓰도록 세계시 기준으로 담는다. */
export function readDate(value) {
  if (typeof value === "number") {
    const millis = Math.trunc(value);
    if (!(millis >= firstMinute && millis < afterCalendar)) return null;
    value = new Date(millis).toISOString();
  }
  const parts = typeof value === "string" && ISO.exec(value);
  if (!parts) return null;
  const [, y, m, d, between, hour, minute, second, fraction, offset, sign, hours, minutes] = parts;
  const day = utcDay(Number(y), Number(m), Number(d));
  if (day.getUTCMonth() !== Number(m) - 1 || day.getUTCDate() !== Number(d)) return null;
  if (!between) return { day, date: day };

  const shift = sign ? (sign === "-" ? -1 : 1) * (Number(hours) * 60 + Number(minutes ?? 0)) : 0;
  const millis = Number((fraction ?? "").slice(0, 3).padEnd(3, "0"));
  const utc = day.getTime() + ((Number(hour) * 60 + Number(minute) - shift) * 60 + Number(second ?? 0)) * 1000 + millis;
  return { date: new Date(utc), utc, between, second, fraction, offset, shift };
}

/** 달력 안의 밀리초만 세계시 일시로 쓴다. */
export function dateValue(value) {
  return typeof value === "number" ? readDate(value)?.date.toISOString() ?? value : value;
}

// 국제화 도구가 기원전 1년으로 적는 해를 조회의 연도로 표시한다.
export function yearZero(format, parts) {
  const gregory = format.resolvedOptions().calendar === "gregory";
  return parts.map(({ type, value }) => gregory && type === "year" ? "0000" : value).join("");
}

const firstMinute = utcDay(0, 1, 1).getTime();
const afterCalendar = utcDay(10000, 1, 1).getTime();

/** 시간대로 옮긴 벽시계가 달력 밖이면 첫 분이나 마지막 분에 맞춘다. */
export function calendarTime(local) {
  return local >= afterCalendar ? afterCalendar - 60_000 : Math.max(firstMinute, local);
}

const iso = (date) => date.getUTCFullYear() > 9999 ? "9999-12-31" : date.toISOString().slice(0, 10);
const PARTS = { half: 6, quarter: 3, month: 1 };

/** 날짜 묶음의 처음과 마지막 날. 요일과 시는 한 기간이 아니므로 null이다. */
export function periodOf(unit, token, { weekStart = 1, fiscalMonth = 1, fiscalDay = 1 } = {}) {
  const [year, rest, date] = token.split("-");
  const first = Number(year);
  if (unit === "year") return [iso(utcDay(first, 1, 1)), iso(utcDay(first, 12, 31))];
  if (unit === "fiscal") return [first === 0 ? "0000-01-01" : iso(utcDay(first, fiscalMonth, fiscalDay)), iso(utcDay(first + 1, fiscalMonth, fiscalDay - 1))];
  if (Object.hasOwn(PARTS, unit)) {
    const size = PARTS[unit];
    const from = (Number(rest.replace(/^\D/, "")) - 1) * size + 1;
    return [iso(utcDay(first, from, 1)), iso(utcDay(first, from + size, 0))];
  }
  if (unit === "day") return [token, token];
  if (unit === "week") {
    const start = utcDay(first, Number(rest), Number(date));
    const length = token === "0000-01-01" ? (weekStart - start.getUTCDay() + 6) % 7 + 1 : 7;
    const end = new Date(start.getTime() + (length - 1) * 86_400_000);
    return [token, iso(end)];
  }
  return null;
}
