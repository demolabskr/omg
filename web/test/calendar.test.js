import assert from "node:assert/strict";
import { test } from "node:test";
import { groupText, wireCalendar } from "../src/group-text.js";
import { formatValue, offsetsOf, wall } from "../src/region.js";
import { cellText } from "../src/cell-kinds.js";
import { focusOf, itemKey } from "../src/chart-model.js";
import { describe } from "../src/chips.js";
import { toCondition, toTree } from "../src/condition-model.js";
import { conditionOf } from "../src/pivot-model.js";
import { readDate } from "../src/dates.js";
import { valueRule } from "../src/commands.js";
import { inputText, readInput } from "../src/edit-values.js";
import { createEditor } from "../src/editors.js";

const minute = 60_000;
function start(year) {
  const date = new Date(0);
  return date.setUTCFullYear(year, 0, 1) / minute;
}
const shape = (year) => [new Date(start(year) * minute).getUTCDay(), start(year + 1) - start(year)].join("/");
function lookup({ offsets, repeatFrom }, at) {
  const year = new Date(at * minute).getUTCFullYear();
  if (year >= repeatFrom + 28) {
    let same = repeatFrom;
    while (same < repeatFrom + 28 && shape(same) !== shape(year)) same++;
    assert.ok(same < repeatFrom + 28);
    at += start(same) - start(year);
  }
  return (offsets.findLast(([from]) => from <= at) ?? offsets[0])[1];
}

function check(timeZone, full) {
  const calendar = wireCalendar({}, { timeZone });
  const clock = new Intl.DateTimeFormat("en", {
    timeZone, era: "short", year: "numeric", month: "numeric", day: "numeric", hourCycle: "h23", hour: "numeric", minute: "numeric",
  });
  function compare(at) {
    const parts = Object.fromEntries(clock.formatToParts(at * minute).map(({ type, value }) => [type, value]));
    const year = parts.era === "BC" ? 1 - Number(parts.year) : Number(parts.year);
    const local = new Date(0);
    local.setUTCFullYear(year, Number(parts.month) - 1, Number(parts.day));
    const offset = local.setUTCHours(Number(parts.hour), Number(parts.minute)) / minute - at;
    assert.equal(lookup(calendar, at), offset, timeZone + " " + new Date(at * minute).toISOString());
  }
  let seed = 43;
  if (full) {
    assert.ok(calendar.offsets.length > 0);
    if (calendar.repeatFrom !== undefined) {
      assert.ok(calendar.offsets.at(-1)[0] < start(calendar.repeatFrom + 28));
      compare(start(calendar.repeatFrom + 28) - 1);
      compare(start(calendar.repeatFrom + 28));
    }
  }
  for (const year of [0, 1, 1800, 1950, 2060, 2099, 2100, 2101, 2199, 2200, 2399, 2400, 5000, 9999]) {
    compare(start(year) + 190 * 1440);
  }
  for (let i = 0; i < (full ? 500 : 6); i++) {
    seed = (seed * 16807) % 2147483647;
    compare(start(0) + Math.floor(seed / 2147483647 * (start(10000) - start(0))));
  }
  if (full) {
    for (const [from] of calendar.offsets) {
      compare(from - 1);
      compare(from);
      compare(from + 1);
    }
  }
}

const named = ["Asia/Seoul", "America/New_York", "Europe/London", "Australia/Lord_Howe", "Africa/Casablanca", "Asia/Gaza", "America/Santiago", "Pacific/Apia"];
for (const zone of named) {
  test(zone + "의 옛 시차와 먼 미래의 시차", () => check(zone, true));
}
test("지원하는 시간대 전체에서 달력을 견준다", () => {
  for (const zone of Intl.supportedValuesOf("timeZone")) check(zone, false);
});

const brief = [
  ["Africa/Cairo", "2010-09-16"], ["America/Noronha", "2000-10-10"], ["Europe/Vienna", "1945-04-06"],
  ["Pacific/Honolulu", "1933-05-10"], ["Asia/Shanghai", "1949-05-10"], ["Pacific/Apia", "2011-12-31"],
];
for (const [timeZone, date] of brief) {
  test(timeZone + "의 짧은 변경과 날짜 변경선", () => {
    const at = Date.parse(date) / minute;
    const calendar = wireCalendar({}, { timeZone });
    assert.equal(lookup(calendar, at), Math.floor(wall(at * minute, timeZone) / minute) - at);
    assert.notEqual(lookup(calendar, at), lookup(calendar, at - 15 * 1440));
    if (timeZone === "Pacific/Apia") assert.equal(lookup(calendar, at + 1440) - lookup(calendar, at - 1440), 1440);
  });
}

function hideTemporal(t) {
  if (!globalThis.Temporal) return;
  const original = globalThis.Temporal;
  t.after(() => { globalThis.Temporal = original; });
  globalThis.Temporal = undefined;
}

test("전환 시각을 직접 읽지 않고 훑어도 시차 목록이 같다", async (t) => {
  const sample = Intl.supportedValuesOf("timeZone").filter((_, index) => index % 31 === 0);
  const zones = new Set([...named, ...brief.map(([zone]) => zone), ...sample]);
  const expected = new Map([...zones].map((zone) => [zone, offsetsOf(zone)]));
  hideTemporal(t);
  const scanned = await import("../src/region.js?scan");
  for (const zone of zones) {
    const calendar = scanned.offsetsOf(zone);
    assert.deepEqual(calendar, expected.get(zone), zone);
    for (const [from] of calendar.offsets) {
      for (const at of [from - 1, from]) {
        assert.equal(lookup(calendar, at), Math.floor(wall(at * minute, zone) / minute) - at, zone);
      }
    }
  }
});

const show = (value, timeZone) => formatValue({ kind: "date", time: "medium", timeZone }, value, { locale: "en-GB" });
test("서울의 자정과 표준시가 바뀌는 분에도 셀과 달력이 맞는다", () => {
  const timeZone = "Asia/Seoul";
  const calendar = wireCalendar({}, { timeZone });
  for (const value of ["1950-04-03T14:44Z", "1900-01-01T15:32:30Z", "1908-03-31T15:32:50Z"]) {
    const at = Math.floor(Date.parse(value) / minute);
    const date = new Date((at + lookup(calendar, at)) * minute).toISOString().slice(0, 10);
    assert.equal(formatValue({ kind: "date", date: "short", timeZone }, value, { locale: "sv" }), date);
  }
});
test("옛 시차를 분으로 내리고 원래 초를 보인다", () => {
  assert.equal(show("1900-01-01T00:00:08Z", "Asia/Seoul"), "08:27:08");
  assert.equal(show("1908-03-31T15:32:50Z", "Asia/Seoul"), "23:59:50");
  assert.equal(show("1908-03-31T15:33:00Z", "Asia/Seoul"), "00:03:00");
  assert.equal(show("1900-01-01T15:32:30Z", "Asia/Seoul"), "23:59:30");
  assert.equal(show("1880-01-01T05:00:59Z", "America/New_York"), "00:03:59");
});

test("옛 시각을 고치면 친 분과 저장한 값의 표시가 같다", () => {
  const editor = { kind: "datetime" };
  for (const [timeZone, before, after] of [
    ["Asia/Seoul", "1900-01-01T00:00:08Z", "1900-01-01T00:03:00Z"],
    ["Asia/Seoul", "1900-01-01T09:00+09:00", "1900-01-01T09:03+09:00"],
    ["America/New_York", "1880-01-01T13:24Z", "1880-01-01T13:27Z"],
  ]) {
    const context = { timeZone };
    const original = inputText(editor, before, context);
    assert.equal(original, before.slice(0, 11) + "08:27");
    const text = original.slice(0, 11) + "08:30";
    assert.deepEqual(readInput(editor, text, before, context), { value: after });
    assert.equal(show(after, timeZone), "08:30:00");
  }
});

test("서울의 옛 일시를 그대로 확정하면 원래 초와 시차를 지킨다", (t) => {
  const input = { setAttribute() {}, append() {}, validity: {} };
  globalThis.document = { createElement: () => input };
  t.after(() => { delete globalThis.document; });
  const opened = createEditor({
    editor: { kind: "datetime" }, column: { title: "접수" }, value: "1900-01-01T15:32:30Z",
    text: null, context: { timeZone: "Asia/Seoul" },
  });
  assert.equal(opened.raw(), "1900-01-01T23:59");
  assert.deepEqual(opened.read(), { same: true });
});

test("날짜 객체는 달력 밖의 해도 그대로 보인다", () => {
  const ctx = { locale: "en-US", region: { timeZone: "UTC" } };
  const value = new Date(Date.UTC(20000, 0, 1));
  assert.equal(formatValue({ kind: "date", date: "medium" }, value, ctx), "Jan 1, 20000");
  assert.equal(cellText({ cell: { kind: "date", dateStyle: "medium" } }, value, {}, ctx), "Jan 1, 20000");
});

test("글자와 선택 열에서 수의 십진 표기로 조건을 만든다", () => {
  for (const [value, text] of [[1e21, "1000000000000000000000"], [-1e-7, "-0.0000001"], [-0, "0"], [1001, "1001"]]) {
    for (const type of ["text", "select", "user", "org"]) {
      assert.equal(cellText({ type }, value, {}, {}), text);
      const column = { key: "v", title: "코드", type, options: [{ value: text, label: text }] };
      const columnsByKey = new Map([["v", column]]);
      const axis = { key: "v" };
      const chosen = { key: "v", op: "in", values: [text] };
      assert.equal(groupText(axis, text, { columnsByKey, cellContext: {} }), text);
      assert.deepEqual(focusOf([itemKey({ x: text })], { x: axis }, { columnsByKey }), chosen);
      assert.deepEqual(conditionOf([{ key: "v", values: [text] }], [column]), chosen);
      const rule = valueRule(column, value, {});
      assert.deepEqual(rule, type === "text" ? { key: "v", op: "equals", value: text } : chosen);
      assert.deepEqual(toCondition(toTree(rule, columnsByKey).root, columnsByKey).condition, rule);
      assert.equal(describe(rule, [column], (_, args) => args.value, "ko"), text);
    }
  }
});

test("밀리초로 준 일시를 글자로 준 일시와 같이 읽고 보여 준다", () => {
  const ctx = { locale: "en-US", region: { timeZone: "Asia/Seoul" } };
  const cell = (value) => cellText({ cell: { kind: "datetime", dateStyle: "medium" } }, value, {}, ctx);
  const formatted = (value) => formatValue({ kind: "date", date: "medium", time: "short" }, value, ctx);
  for (const value of [-62167219200000, -1.9, -0, 0.9, 54000000, 253402300799999]) {
    const iso = new Date(value).toISOString();
    assert.deepEqual(readDate(value), readDate(iso));
    assert.equal(cell(value), cell(iso));
    assert.equal(formatted(value), formatted(iso));
    for (const local of [true, false]) {
      const rule = (v) => valueRule({ key: "v", type: "date" }, v, { local, region: ctx.region });
      assert.deepEqual(rule(value), rule(iso));
    }
  }
  for (const value of [-62167219200001, 253402300800000, 1e16, Infinity, NaN]) {
    assert.equal(readDate(value), null);
    assert.equal(cell(value), String(value));
    assert.equal(formatted(value), null);
  }
});

test("밀리초를 그대로 확정하고 고치면 표의 시각을 수로 저장한다", (t) => {
  const context = { timeZone: "Asia/Seoul" };
  globalThis.document = { createElement: () => ({ setAttribute() {}, append() {}, validity: {} }) };
  t.after(() => { delete globalThis.document; });
  for (const kind of ["date", "datetime"]) {
    const editor = { kind };
    const value = 54001999.5;
    const opened = createEditor({ editor, column: { title: "접수" }, value, text: null, context });
    assert.equal(opened.raw(), kind === "date" ? "1970-01-02" : "1970-01-02T00:00");
    assert.deepEqual(opened.read(), { same: true });
    assert.deepEqual(readInput(editor, kind === "date" ? "1970-01-03" : "1970-01-03T01:00", value, context),
      { value: Date.UTC(1970, 0, 2, kind === "date" ? 15 : 16) });
  }
  assert.deepEqual(readInput({ kind: "datetime" }, "2026-03-08T02:30", 0, { timeZone: "America/New_York" }), { error: "gap" });
});

test("이 값과 같은 것은 표의 날짜를 쓴다", () => {
  const column = { key: "day", type: "date" };
  const pick = (value, zone = "Asia/Seoul") => valueRule(column, value, { local: true, region: { timeZone: zone } })?.value;
  assert.equal(pick("2026-07-01T23:30Z"), "2026-07-02");
  assert.equal(pick("2026-07-01T23:30"), "2026-07-01");
  assert.equal(pick("2026-07-01T99:99Z"), "2026-07-01");
  assert.equal(pick("2026-02-29"), undefined);
  assert.equal(pick("2026-07-011"), undefined);
  assert.equal(pick("9999-12-31T23:30Z"), "9999-12-31");
  assert.equal(pick("0000-01-01T00:00Z", "America/New_York"), "0000-01-01");
});

test("열의 시간대는 표시만 바꾸고 날짜 조건은 표의 시간대를 쓴다", () => {
  const value = "2026-07-01T16:00:00Z";
  const ctx = { locale: "sv", region: { timeZone: "Asia/Seoul" } };
  const column = { key: "day", type: "date", cell: { kind: "date", dateStyle: "short", timeZone: "UTC" } };
  assert.equal(cellText(column, value, {}, ctx), "2026-07-01");
  assert.equal(formatValue({ kind: "date", date: "short", timeZone: "UTC" }, value, ctx), "2026-07-01");
  assert.equal(valueRule(column, value, ctx).value, "2026-07-02");
});

test("서버에서도 이 값과 같은 것은 표의 날짜를 쓴다", () => {
  const column = { key: "day", type: "date" };
  const options = { local: false, region: { timeZone: "Asia/Seoul" } };
  assert.equal(valueRule(column, "2026-07-01T23:30Z", options).value, "2026-07-02");
  assert.equal(valueRule(column, Date.parse("2026-07-01T23:30Z"), options).value, "2026-07-02");
  assert.equal(valueRule(column, "2026-02-29", options), null);
});

test("한 구간에서 두 번 바뀌면 두 분의 시차를 각각 적는다", async (t) => {
  hideTemporal(t);
  const fake = await import("../src/region.js?double");
  const from = start(1800);
  const original = Intl.DateTimeFormat;
  t.after(() => { Intl.DateTimeFormat = original; });
  Intl.DateTimeFormat = class {
    format(instant) {
      const minuteAt = instant / minute;
      if (minuteAt < from || minuteAt >= from + 20000) return "GMT";
      return minuteAt < from + 10 ? "GMT" : minuteAt < from + 20 ? "GMT+01:00" : "GMT+02:00";
    }
  };
  assert.deepEqual(fake.offsetsOf("UTC").offsets.slice(1, 3), [[from + 10, 60], [from + 20, 120]]);
});
