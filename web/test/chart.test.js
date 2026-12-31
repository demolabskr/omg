// 차트의 구성, 자료 변환과 고른 항목의 조건
import assert from "node:assert/strict";
import { test } from "node:test";
import { canNarrow, chartData, chartPlan, fixSteps, focusOf, itemKey, OTHERS, periodOf, picksOf, Slots, stepAt, stepsOf } from "../src/chart-model.js";
import { chartOption, inkOn } from "../src/chart-option.js";
import { normalize } from "../src/condition-model.js";
import { groupText } from "../src/group-text.js";
import { chartMessages } from "../src/messages-charts.js";
import { createTranslator, MESSAGES } from "../src/messages.js";
import { fillChart, readChart, readChartOptions, saveChart } from "../src/options-chart.js";
import { readOptions } from "../src/options.js";

const { columns, ...options } = readOptions({
  rows: [], rowKey: "id", locale: "ko",
  columns: [{ key: "region", title: "지역" }, { key: "kind", title: "분류" }, { key: "day", title: "날짜", type: "date" }, { key: "amount", title: "금액", type: "number" }, { key: "secret", title: "비밀", mask: "phone" }],
});
const columnsByKey = new Map(columns.map((column) => [column.key, column]));
const t = createTranslator(MESSAGES.ko, "ko");
const view = { t, say: createTranslator(chartMessages.ko, "ko"), options, columnsByKey, calculated: [], cellContext: { format: (_, value) => String(value) } };
const context = { columnsByKey, calendar: { fiscalMonth: 4, fiscalDay: 1 } };
const engine = { init() {} };
const heading = (...path) => ({ path, leaf: path.length > 0 });

test("구성에서 잘못된 곳을 알리고 저장한 구성에서는 그것만 뺀다", () => {
  for (const [given, path] of [
    [{ type: "radar" }, "chart.type"], [{ x: "none" }, "chart.x.key"], [{ x: "secret" }, "chart.x.key"], [{ values: [{ key: "region", kind: "sum" }] }, "chart.values[0].kind"],
    [{ colors: { 서울: "red" } }, "chart.colors"], [{ series: "kind", values: ["amount", { key: "amount", kind: "avg" }] }, "chart.series"], [{ values: Array(5).fill("amount") }, "chart.values"],
  ]) assert.throws(() => readChart(given, columns), { code: "OPTION_INVALID", path }, JSON.stringify(given));
  const lost = [];
  const kept = readChart({ type: "line", x: "gone", series: "kind", values: ["amount"] }, columns, { lost });
  assert.deepEqual([kept.type, kept.x, kept.series.key, kept.values[0].kind, lost], ["line", null, "kind", "sum", ["x"]]);
});

test("서버가 자료를 가진 표에는 집계할 함수가 있어야 한다", () => {
  const given = { engine, x: "region" };
  assert.throws(() => readChartOptions(given, columns, { local: false, pivot: false }), { path: "load" });
  assert.throws(() => readChartOptions({ x: "region" }, columns, { local: true, pivot: false }), { path: "engine" });
  assert.throws(() => readChartOptions({ ...given, refresh: 200 }, columns, { local: true, pivot: false }), { path: "refresh" });
  assert.equal(readChartOptions({ ...given, load: async () => {} }, columns, { local: false, pivot: false }).chart.place, "top");
});

test("축과 값을 정하지 않으면 표에서 고르고 묶음을 따를 수 있다", () => {
  const blank = readChart({}, columns);
  const filled = fillChart(blank, columns);
  assert.deepEqual([filled.x.key, filled.values], ["day", [{ key: null, kind: "rows", format: null }]]);
  const by = [{ key: "region" }, { key: "kind" }];
  assert.deepEqual(fillChart({ ...blank, data: "group" }, columns, by).series, by[1]);
  // 원형은 계열로 나누지 않고, 볼 수 없는 열로 묶은 기준은 쓰지 않는다.
  assert.equal(fillChart({ ...blank, type: "pie", data: "group" }, columns, by).series, null);
  assert.equal(fillChart({ ...blank, type: "donut", x: by[0], series: by[1] }, columns).series, null);
  assert.deepEqual(fillChart({ ...blank, data: "group" }, columns.filter(({ key }) => key !== "region"), by).x, by[1]);
});

test("공유하는 구성에는 자료의 값이 든 이름과 고른 셀을 넣지 않는다", () => {
  const chart = readChart({ colors: { 서울: "#112233" }, data: "cells", cells: { keys: ["a"], columns: ["amount"] } }, columns);
  const own = saveChart(chart);
  assert.deepEqual([own.cells, own.data, own.colors], [undefined, "result", { 서울: "#112233" }]);
  assert.deepEqual(saveChart(chart, { shared: true }).colors, {});
});

test("집계 결과를 순서대로 놓고 계열이 많으면 기타로 모은다", () => {
  const chart = readChart({ x: "region", series: "kind", values: ["amount"], order: "desc" }, columns);
  const kinds = Array.from({ length: 10 }, (_, at) => `k${at}`);
  const result = { rows: [heading("가"), heading("나"), heading()], columns: [...kinds.map((kind) => heading(kind)), heading()], cells: [[...kinds.map(() => [1]), [10]], [...kinds.map((_, at) => (at === 0 ? [] : [2])), [18]], [[]]] };
  const data = chartData(chart, result, view);
  assert.deepEqual(data.categories.map(({ text }) => text), ["나", "가"]);
  assert.equal(data.series.length, 8);
  assert.deepEqual([data.series[7].token, data.series[7].values, data.series[7].text], [OTHERS, [6, 3], "기타 3개"]);
  assert.equal(data.series[0].values[0], null, "자료가 없는 자리는 0이 아니다");
  // 평균은 더할 수 없으므로 모으지 않고 뺀 것을 알린다.
  const averages = chartData({ ...chart, values: [{ key: "amount", kind: "avg", format: null }] }, result, view);
  assert.deepEqual([averages.series.length, averages.omitted.series], [8, 2]);
});

test("원형은 음수를 빼고 알리며 작은 조각을 모은다", () => {
  const chart = readChart({ type: "pie", x: "region", values: ["amount"] }, columns);
  const values = [-5, 0, 9, 8, 7, 6, 5, 4, 3, 2, 1];
  const data = chartData(chart, { rows: values.map((_, at) => heading(`r${at}`)), columns: [heading()], cells: values.map((value) => [[value]]) }, view);
  assert.equal(data.omitted.negative, 1);
  assert.deepEqual(data.series[0].values, [9, 8, 7, 6, 5, 4, 3, 3]);
  assert.equal(data.categories.at(-1).token, OTHERS);
});

test("고른 항목을 더하고 뺀 합집합을 조건으로 바꾸고 다시 항목으로 푼다", () => {
  const chart = { x: { key: "region" }, series: null };
  const keys = (...names) => names.map((x) => itemKey({ x }));
  assert.equal(focusOf([], chart, context), null);
  assert.deepEqual(focusOf(keys("서울", "부산"), chart, context), { key: "region", op: "in", values: ["서울", "부산"] });
  assert.deepEqual(focusOf(keys("서울", null), chart, context), { any: [{ key: "region", op: "in", values: ["서울"] }, { key: "region", op: "empty" }] });
  assert.equal(focusOf(keys(OTHERS), chart, context), null);
  const all = keys("서울", "부산", "대구", null);
  for (const picked of [keys("서울"), keys("부산", "서울"), keys("서울", null)]) assert.deepEqual(picksOf(focusOf(picked, chart, context), all, chart, context).sort(), [...picked].sort());
  const split = { x: { key: "day", unit: "month" }, series: { key: "kind" } };
  const pairs = ["2026-01", "2026-02"].flatMap((x) => ["가", "나", null].map((series) => itemKey({ x, series })));
  const picked = [pairs[0], pairs[1], pairs[5]];
  const focus = focusOf(picked, split, context);
  assert.deepEqual(focus.any[0], { all: [{ key: "day", op: "between", value: "2026-01-01", to: "2026-01-31" }, { key: "kind", op: "in", values: ["가", "나"] }] });
  assert.deepEqual(picksOf(focus, pairs, split, context), picked);
  // 표의 다른 조건이면 고른 항목이 아니다.
  assert.deepEqual(picksOf({ key: "region", op: "equals", value: "서울" }, all, chart, context), []);
});

test("단위와 구간이 있는 축에서만 빈 묶음에 읽지 못한 값을 더한다", () => {
  const pick = (x, token) => focusOf([itemKey({ x: token })], { x }, context);
  for (const x of [{ key: "day", unit: "day" }, { key: "amount", steps: { size: 10 } }]) {
    const { key } = x;
    assert.deepEqual(pick(x, null), { any: [{ key, op: "empty" }, { key, op: "unreadable" }] });
    assert.deepEqual(pick({ key }, null), { key, op: "empty" });
    assert.equal(pick({ key }, "abc"), null);
  }
  const steps = { key: "amount", steps: { percentile: 4 } };
  assert.deepEqual(pick(steps, ".."), { key: "amount", op: "gte", value: -Number.MAX_VALUE });
  const chart = { x: steps };
  const keys = [itemKey({ x: null }), itemKey({ x: ".." })];
  assert.deepEqual(picksOf(pick(steps, null), keys, chart, context), [keys[0]]);
  assert.equal(pick({ key: "amount" }, "012"), null);
  const split = { x: { key: "region" }, series: steps };
  const pair = itemKey({ x: "서울", series: null });
  const focus = focusOf([pair], split, context);
  assert.deepEqual(focus, { all: [{ key: "region", op: "in", values: ["서울"] }, pick(steps, null)] });
  assert.deepEqual(picksOf(focus, [pair], split, context), [pair]);
  assert.equal(pick({ key: "day" }, "2026-07-01T12:00"), null);
  assert.deepEqual(pick({ key: "amount" }, "0"), { key: "amount", op: "equals", value: 0 });
});

test("날짜 묶음과 숫자 구간의 양 끝", () => {
  const { calendar } = context;
  assert.deepEqual(periodOf("month", "2024-02"), ["2024-02-01", "2024-02-29"]);
  assert.deepEqual(periodOf("quarter", "2026-Q4"), ["2026-10-01", "2026-12-31"]);
  assert.deepEqual(periodOf("half", "2026-H2"), ["2026-07-01", "2026-12-31"]);
  assert.deepEqual(periodOf("week", "2025-12-29"), ["2025-12-29", "2026-01-04"]);
  assert.deepEqual(periodOf("fiscal", "2025", calendar), ["2025-04-01", "2026-03-31"]);
  assert.equal(periodOf("weekday", "1"), null);
  assert.equal(canNarrow({ key: "day", unit: "weekday" }, columnsByKey.get("day")), false);
  const steps = { x: { key: "amount", steps: { size: 10 } }, series: null };
  assert.deepEqual(focusOf([itemKey({ x: "10..20" })], steps, context), { all: [{ key: "amount", op: "gte", value: 10 }, { key: "amount", op: "lt", value: 20 }] });
  assert.deepEqual(fixSteps({ key: "amount", steps: { parts: 3 } }, ["..5", "5..9", "9..", null]).steps, { edges: [5, 9] });
});

test("계열이 줄었다 늘어도 남은 계열의 색 자리는 그대로다", () => {
  const slots = new Slots();
  assert.deepEqual(slots.assign(["가", "나", "다"]), [0, 1, 2]);
  assert.deepEqual(slots.assign(["다"]), [2]);
  assert.deepEqual(slots.assign(["나", "다"]), [1, 2]);
});

test("그리는 옵션에 축은 하나이고 고른 항목만 또렷하다", () => {
  const chart = readChart({ x: "region", values: ["amount"] }, columns);
  assert.deepEqual(chartPlan(chart, { calendar: {}, items: 5 }).limits, { rows: 5, columns: 100 });
  const data = chartData(chart, { rows: [heading("가"), heading("나")], columns: [heading()], cells: [[[3]], [[-1]]] }, view);
  const look = { text: "#111111", muted: "#555555", line: "#dddddd", background: "#ffffff", font: "sans", size: 12 };
  const made = chartOption(chart, data, { colors: ["#257de0"], look, locale: "ko", width: 400, height: 200, picked: new Set([itemKey({ x: "가" })]), linked: new Set([itemKey({ x: "나" })]) });
  assert.ok(!Array.isArray(made.yAxis));
  const [one, two] = made.series[0].data;
  assert.deepEqual([one.itemStyle.opacity, two.itemStyle.opacity, two.itemStyle.borderColor], [undefined, 0.28, "#111111"]);
  assert.deepEqual([inkOn("#ffffff"), inkOn("#000000")], ["#191919", "#ffffff"]);
});

test("두 언어의 차트 문구 키가 같다", () => {
  assert.deepEqual(Object.keys(chartMessages.en).sort(), Object.keys(chartMessages.ko).sort());
});

test("더할 수 없는 값의 원형은 계열의 첫 값이 아니라 전체의 값을 쓰고, 가장 큰 값은 마지막 구간에 든다", () => {
  const chart = readChart({ type: "pie", x: "region", series: "kind", values: [{ key: "amount", kind: "avg" }] }, columns);
  const result = { rows: [heading("a"), heading("b")], columns: [heading(), heading("x"), heading("y")], cells: [[[5], [1], [9]], [[5], [9], [1]]] };
  assert.deepEqual(chartData(chart, result, view).series[0].values, [5, 5]);
  const steps = stepsOf([0.1, 0.1 + 0.2]);
  assert.equal(stepAt(steps, 0.1 + 0.2), steps.length - 1);
  assert.equal(stepAt([], 1), -1);
});

test("아주 큰 값도 구간을 나누기를 끝내고 다른 값을 다른 색으로 칠한다", () => {
  const large = [1e12, 1e12 + 1, 1e12 + 2];
  const steps = stepsOf(large);
  assert.equal(new Set(large.map((value) => stepAt(steps, value))).size, 3);
  assert.ok(stepsOf([1e15, 1e15 + 0.125]).every(({ from, to }) => from < to));
  assert.ok(stepsOf([-9e15, 9e15]).length > 1);
  // 작은 수의 경계는 짧게 적는다.
  assert.deepEqual(stepsOf([0.1, 0.5]).map(({ from }) => from), [0.1, 0.2, 0.3, 0.4]);
});

test("달력 양 끝과 두 자리 해의 묶음을 누르면 그 기간을 고른다", () => {
  for (const [year, next] of [["0000", "0001"], ["0099", "0100"], ["9999", null]]) {
    const last = year + "-12-31";
    assert.deepEqual(periodOf("year", year), [year + "-01-01", last]);
    assert.deepEqual(periodOf("half", year + "-H2"), [year + "-07-01", last]);
    assert.deepEqual(periodOf("quarter", year + "-Q4"), [year + "-10-01", last]);
    assert.deepEqual(periodOf("month", year + "-12"), [year + "-12-01", last]);
    assert.deepEqual(periodOf("day", last), [last, last]);
    assert.deepEqual(periodOf("week", year + "-12-28"), [year + "-12-28", next ? next + "-01-03" : last]);
    assert.deepEqual(periodOf("fiscal", year, { fiscalMonth: 3, fiscalDay: 15 }), [
      year === "0000" ? "0000-01-01" : year + "-03-15", next ? next + "-03-14" : last,
    ]);
  }
});

test("첫 주의 이름과 조건은 다음 주 직전까지만 가리킨다", () => {
  const token = "0000-01-01";
  const by = { key: "day", unit: "week" };
  for (const [weekStart, end] of [[1, "02"], [7, "01"], [6, "07"]]) {
    const calendar = { weekStart };
    assert.deepEqual(periodOf("week", token, calendar), [token, "0000-01-" + end]);
    const name = groupText(by, token, { ...view, options: { locale: "en", group: { calendar } } });
    assert.match(name, /0000/);
    assert.match(name, new RegExp("\\b" + Number(end) + "\\b"));
  }
  assert.match(groupText({ ...by, unit: "year" }, "0099", view), /^99/);
  assert.doesNotMatch(groupText(by, "9999-12-27", view), /10000/);
});

test("0000년과 0001년에 걸친 주는 첫날의 연도만 0000으로 적는다", () => {
  const by = { key: "day", unit: "week" };
  for (const locale of ["ko", "en"]) {
    const ordinary = groupText(by, "2025-12-29", { ...view, options: { locale } });
    for (const [weekStart, first, last] of [[7, 31, 6], [6, 30, 5], [2, 26, 1]]) {
      const name = groupText(by, `0000-12-${first}`, { ...view, options: { locale }, calendar: { weekStart } });
      const expected = locale === "ko"
        ? ordinary.replace("2025년 12월 29일", `0000년 12월 ${first}일`).replace("2026년 1월 4일", `1년 1월 ${last}일`)
        : ordinary.replace("December 29, 2025", `December ${first}, 0000`).replace("January 4, 2026", `January ${last}, 1`);
      assert.equal(name, expected);
    }
  }
});

test("불기 묶음은 0000년의 연도를 불기로 적는다", () => {
  const thai = { ...view, options: { locale: "th" } };
  assert.match(groupText({ key: "at", unit: "day" }, "0000-03-01", thai), /543/);
  assert.match(groupText({ key: "at", unit: "week" }, "0000-03-01", thai), /543/);
});

test("정리한 조건에서 빈 묶음과 숫자 구간을 되찾는다", () => {
  const month = { key: "day", unit: "month" };
  const steps = { key: "amount", steps: { size: 10 } };
  const region = { key: "region" };
  for (const [x, series, token] of [
    [month, null, "2026-07"], [region, month, "2026-07"], [region, steps, "10..20"], [steps, month, "2026-07"],
  ]) {
    const chart = { x, series };
    const keys = [null, token].map((value) => itemKey(series ? { x: x === steps ? "10..20" : "서울", series: value } : { x: value }));
    for (const picked of [[keys[0]], [keys[1]], keys]) {
      const focus = focusOf(picked, chart, context);
      const clean = normalize(focus);
      assert.deepEqual(picksOf(clean, keys, chart, context), picked);
      assert.deepEqual(focus, clean);
    }
  }
});

test("숫자 축은 지수 없이 적은 수만 조건으로 쓴다", () => {
  const pick = (x) => focusOf([itemKey({ x })], { x: { key: "amount" } }, context);
  for (const [token, value] of [["0.0000001", 1e-7], ["1000000000000000000000", 1e21], ["-5", -5], ["0.5", 0.5]]) {
    assert.deepEqual(pick(token), { key: "amount", op: "equals", value });
  }
  for (const token of ["012", "1.50", "abc", "-0", "1e21", "1e-7"]) assert.equal(pick(token), null);
});
