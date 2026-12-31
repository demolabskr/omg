import assert from "node:assert/strict";
import { test } from "node:test";
import { inputText, isOlder, readInput, readNumber, ruleProblem } from "../src/edit-values.js";
import { readClip } from "../src/paste-values.js";

const number = (text, locale = "ko", options) => {
  const { value, error } = readNumber(text, locale, options);
  return error ?? value;
};

test("숫자는 지역의 구분 기호로 읽고 자리가 틀린 구분은 거절한다", () => {
  assert.deepEqual(["1,234.5", "-3", "+7", ".5", "１２", "−4"].map((text) => number(text)), [1234.5, -3, 7, 0.5, 12, -4]);
  assert.deepEqual(["1,23", "12a", "1.2.3", "--1", "", "1,2345"].map((text) => number(text)), Array(6).fill("number"));
  assert.equal(number("1.234,5", "de"), 1234.5);
  assert.equal(number("1 234,5", "fr"), 1234.5);
  assert.equal(number("12,34,567", "hi"), 1234567);
});

test("정확히 담을 수 없는 긴 숫자는 받지 않는다", () => {
  assert.equal(number("123456789012345"), 123456789012345);
  assert.equal(number("1234567890123456"), "digits");
  assert.equal(number("1000000000000000000"), 1e18);
  assert.equal(number("0.1234567890123456"), "digits");
});

test("금액은 통화 기호와 괄호 음수를 읽는다", () => {
  assert.deepEqual(["₩1,200", "1,200원", "(₩500)", "USD 30", "-$4"].map((text) => number(text, "ko", { loose: true })), [1200, 1200, -500, 30, -4]);
  assert.equal(number("(-5)", "ko", { loose: true }), "number");
  assert.equal(number("₩5"), "number");
  assert.deepEqual(["US$1,500", "-₩ 1,500", "₩-3", "1 500,5 €"].map((text, index) => number(text, index === 3 ? "fr" : "ko", { loose: true })), [1500, -1500, -3, 1500.5]);
});

test("숫자 사이에 낀 빈칸과 기호를 지워 다른 수로 읽지 않는다", () => {
  assert.equal(number("1 2"), "number");
  assert.deepEqual(["1$2", "1 2", "1원2", "₩1 000"].map((text) => number(text, "ko", { loose: true })), Array(4).fill("number"));
  assert.equal(number(`1${"0".repeat(309)}`), "digits");
  assert.equal(number(`0.${"0".repeat(330)}1`), "digits");
  assert.equal(number("0.000"), 0);
});

test("백분율은 끝자리를 틀지 않고 비율로 저장한다", () => {
  const ratio = { kind: "percent", stored: "ratio" };
  assert.equal(inputText(ratio, 0.07), "7");
  assert.equal(inputText(ratio, 0.125), "12.5");
  assert.deepEqual(readInput(ratio, "12.5%", 0.1), { value: 0.125 });
  assert.deepEqual(readInput(ratio, "0.07", null), { value: 0.0007 });
  assert.deepEqual(readInput({ kind: "percent", stored: "number" }, "12.5", null), { value: 12.5 });
});

test("일시는 원래 표기와 시간대를 지킨다", () => {
  const editor = { kind: "datetime" };
  const seoul = { timeZone: "Asia/Seoul" };
  assert.equal(inputText(editor, "2027-01-01T00:30:00Z", seoul), "2027-01-01T09:30");
  assert.deepEqual(readInput(editor, "2027-01-01T10:00", "2027-01-01T00:30:00Z", seoul), { value: "2027-01-01T01:00:00Z" });
  assert.deepEqual(readInput(editor, "2027-01-01T10:00", "2027-01-01T09:30:00+09:00", seoul), { value: "2027-01-01T10:00:00+09:00" });
  assert.deepEqual(readInput(editor, "2027-01-01T10:00", "2027-01-01 09:30", seoul), { value: "2027-01-01 10:00" });
  assert.deepEqual(readInput(editor, "2027-01-01T10:00", null, seoul), { value: "2027-01-01T10:00" });
  assert.deepEqual(readInput(editor, "2027-01-01T10:00:42.123", null, seoul), { value: "2027-01-01T10:00" });
  // 서머타임이 시작될 때 건너뛰는 시각이다.
  assert.deepEqual(readInput(editor, "2027-03-14T02:30", "2027-01-01T00:00Z", { timeZone: "America/New_York" }), { error: "gap" });
  const rules = { min: "2027-01-01T01:00Z" };
  const problem = (value) => ruleProblem({ rules }, value, {}, { t: (key) => key });
  assert.deepEqual([problem("2027-01-01T09:30+09:00"), problem("2027-01-01T10:00+09:00")], ["rule.min", null]);
  // 여름 시간이 시작한 뒤의 시각이다.
  assert.deepEqual(readInput(editor, "2027-07-01T12:00", "2027-01-01T00:00Z", { timeZone: "America/New_York" }), { value: "2027-07-01T16:00Z" });
});

test("일시를 고칠 때 범위를 벗어난 시차는 다시 붙이지 않는다", () => {
  const editor = { kind: "datetime" };
  for (const offset of ["-99:99", "-24:00", "+24:00", "+00:60", "+2460"]) {
    const before = `2027-01-01T09:30${offset}`;
    assert.equal(inputText(editor, before), "");
    assert.deepEqual(readInput(editor, "2027-01-01T10:00", before), { value: "2027-01-01T10:00" });
  }
});

test("일시의 시각이 잘못되면 빈칸으로 보이고 고칠 때 초와 시차를 다시 붙이지 않는다", () => {
  const editor = { kind: "datetime" };
  for (const time of ["15:00:99", "15:00:60", "99:99", "24:00", "15:00:5", "15:60"]) {
    const before = `2026-08-07T${time}Z`;
    assert.equal(inputText(editor, before), "");
    assert.deepEqual(readInput(editor, "2026-08-07T16:00", before), { value: "2026-08-07T16:00" });
    assert.deepEqual(readInput(editor, before.slice(0, -1), null), { error: "date" });
  }
});

test("일시는 초와 소수 초가 있어도 분까지 보이고 고칠 때 원래 표기를 지킨다", () => {
  const editor = { kind: "datetime" };
  const seoul = { timeZone: "Asia/Seoul" };
  for (const [before, shown, value] of [
    ["2027-01-01T00:00Z", "2027-01-01T09:00", "2027-01-01T01:00Z"],
    ["2027-01-01 09:30:00+09:00", "2027-01-01T09:30", "2027-01-01 10:00:00+09:00"],
    ["2027-01-01T09:30:15.250-0330", "2027-01-01T22:00", "2026-12-31T21:30:00-0330"],
    ["2027-01-01T23:59:59.9", "2027-01-01T23:59", "2027-01-01T10:00:00"],
  ]) {
    assert.equal(inputText(editor, before, seoul), shown);
    assert.deepEqual(readInput(editor, "2027-01-01T10:00", before, seoul), { value });
  }
});

test("날짜, 시각과 색은 정해진 모양만 받고 빈칸은 값을 지운다", () => {
  assert.deepEqual(readInput({ kind: "date" }, "2027-02-28", null), { value: "2027-02-28" });
  assert.deepEqual(readInput({ kind: "date" }, "2027-02-30", null), { error: "date" });
  assert.deepEqual(readInput({ kind: "time" }, "24:00", null), { error: "time" });
  assert.deepEqual(readInput({ kind: "color" }, "#1F5FA8", null), { value: "#1f5fa8" });
  for (const kind of ["number", "currency", "percent", "date", "datetime", "time", "color"]) assert.deepEqual(readInput({ kind }, " ", 1), { value: null });
  assert.deepEqual([readInput({ kind: "text" }, "", null), readInput({ kind: "text" }, "", "가")], [{ value: null }, { value: "" }]);
});

test("규칙을 차례로 보고 처음 어긋난 까닭만 알린다", () => {
  const t = (name, values) => [name, ...Object.values(values ?? {})].join(" ");
  const problem = (rules, value, extra) => ruleProblem({ rules }, value, {}, { t, ...extra });
  assert.equal(problem({ required: true }, ""), "rule.required");
  assert.equal(problem({ required: true, messages: { required: "품목을 적어 주세요." } }, null), "품목을 적어 주세요.");
  assert.equal(problem({ min: 3, minLength: 2 }, null), null);
  assert.equal(problem({ maxLength: 2 }, "가나다"), "rule.maxLength 2");
  assert.equal(problem({ min: 1, max: 9 }, 10), "rule.max 9");
  assert.equal(problem({ min: "2027-01-02" }, "2027-01-01T23:00"), "rule.min 2027-01-02");
  assert.equal(problem({ max: "2027-01-02" }, "2027-01-02T23:00"), null);
  assert.equal(problem({ pattern: /^[A-Z]+$/u }, "a"), "rule.pattern");
  assert.equal(problem({ unique: true }, "a", { taken: (value) => value === "a" }), "rule.unique");
  assert.equal(problem({ validate: () => "안 됩니다." }, "a"), "안 됩니다.");
});

test("규칙 함수가 던지면 통과시키지 않고 알린다", () => {
  const errors = [];
  const rules = { validate: () => { throw new Error("고장"); } };
  assert.equal(ruleProblem({ rules }, "a", {}, { t: (name) => name, failed: (error) => errors.push(error.message) }), "rule.validate");
  assert.deepEqual(errors, ["고장"]);
});

test("견줄 수 있는 판만 앞뒤를 가린다", () => {
  assert.deepEqual([isOlder(1, 2), isOlder(2, 2), isOlder("a1", "a2"), isOlder("a10", "a9"), isOlder("1", 2)], [true, false, true, false, false]);
});

test("통화 이름이 아닌 세 글자는 숫자에서 떼지 않는다", () => {
  const loose = (text) => number(text, "ko", { loose: true });
  // 파일을 읽는 `values.rs`의 `codes_are_not_amounts`와 같은 입력이다.
  assert.deepEqual(["SKU007", "ABC123", "123BOX", "1200 BOX"].map(loose), Array(4).fill("number"));
  assert.deepEqual(["₩1,200", "1,200원", "KRW 1200", "1200 krw", "USD1,200", "US$1,200", "-USD 1,200", "(1,200 EUR)"].map(loose), [1200, 1200, 1200, 1200, 1200, 1200, -1200, -1200]);
});

test("일시의 시차와 구분자를 지키고 실제 시각으로 최솟값을 검사한다", () => {
  const editor = { kind: "datetime" };
  const zone = { timeZone: "UTC" };
  for (const [tail, shown, saved] of [
    ["T15:00+09", "06:00", "T15:30+09"],
    [" 15:00-0330", "18:30", " 03:00-0330"],
    ["T15:00z", "15:00", "T06:30z"],
    [" 15:00:59.123456+0900", "06:00", " 15:30:00+0900"],
    ["T23:59:59.9+23:59", "00:00", "T06:29:00+23:59"],
  ]) {
    const before = "2026-07-01" + tail;
    assert.equal(inputText(editor, before, zone), "2026-07-01T" + shown);
    const day = tail.includes("+23:59") ? "2026-07-02" : "2026-07-01";
    assert.deepEqual(readInput(editor, "2026-07-01T06:30", before, zone), { value: day + saved });
  }
  const rules = { min: "2026-07-01T07:00Z" };
  assert.equal(ruleProblem({ rules }, "2026-07-01T15:00+09", {}, { t: (key) => key }), "rule.min");
});

test("소문자 t와 잘못 적은 시각은 고친 값에 붙이지 않는다", () => {
  const editor = { kind: "datetime" };
  for (const tail of ["t15:00Z", "T1:00", "T15:0", "T15:00+9", "T15:00+09:0", "T15:00+０９", "T15:00:00.１Z", "  15:00", "T15:00+24"]) {
    const before = "2026-07-01" + tail;
    assert.equal(inputText(editor, before), "");
    assert.deepEqual(readInput(editor, "2026-07-01T06:30", before), { value: "2026-07-01T06:30" });
  }
});

test("일시 편집기는 달력 양 끝의 분을 보이고 범위 밖의 날짜를 막는다", () => {
  const editor = { kind: "datetime" };
  const seoul = { timeZone: "Asia/Seoul" };
  const utc = { timeZone: "UTC" };
  const last = "9999-12-31T23:59:59Z";
  assert.equal(inputText(editor, last, seoul), "9999-12-31T23:59");
  assert.equal(inputText(editor, "0000-01-01T00:00+09:00", utc), "0000-01-01T00:00");
  assert.deepEqual(readInput(editor, "9999-12-31T23:58", last, seoul), { value: "9999-12-31T14:58:00Z" });
  const before = "9999-12-31T19:30+09:00";
  const saved = { value: "9999-12-31T20:00+09:00" };
  assert.deepEqual(readInput(editor, "9999-12-31T20:00", before, seoul), saved);
  assert.deepEqual(readClip({ editor }, "9999-12-31T20:00", { before, ...seoul }), saved);
  const york = { timeZone: "America/New_York" };
  for (const [clock, savedClock] of [["00:00", "00:01"], ["04:56", "04:57"]]) {
    const text = "0000-01-01T" + clock;
    const original = "0000-01-02T12:00-04:56";
    const saved = { value: "0000-01-01T" + savedClock + "-04:56" };
    assert.deepEqual(readInput(editor, text, original, york), saved);
    assert.deepEqual(readClip({ editor }, text, { before: original, ...york }), saved);
  }
  assert.deepEqual(readInput(editor, "0000-01-01T00:00", "0000-01-02T00:00-12:00", utc), { error: "date" });
  assert.deepEqual(readInput(editor, "9999-12-31T23:58", "9999-12-31T22:00+09", utc), { error: "date" });
  assert.deepEqual(readInput(editor, "9999-12-30T23:58", last, seoul), { value: "9999-12-30T14:58:00Z" });
});

test("날짜의 아래끝과 위끝은 밀리초를 셀의 시각으로, 시간대가 적힌 한계는 실제 순간으로 견준다", () => {
  const problem = (rules, value, timeZone = "Asia/Seoul") => ruleProblem({ type: "date", rules }, value, {}, { t: (key) => key, timeZone });
  const july = { min: "2026-07-01", max: "2026-07-31" };
  assert.equal(problem(july, Date.UTC(2026, 5, 30, 15)), null);
  assert.equal(problem(july, Date.UTC(2026, 6, 31, 15)), "rule.max");
  assert.equal(problem({ max: "2026-07-01" }, Date.UTC(2026, 6, 2, 1), "America/New_York"), null);
  assert.equal(problem({ min: "2026-07-01T09:00" }, Date.UTC(2026, 6, 1, 1)), null);
  assert.equal(problem({ max: "1970-01-01T09:00+09" }, 1), "rule.max");
  assert.equal(problem({ min: "2026-01-01" }, Date.UTC(2020, 0)), "rule.min");
  assert.equal(problem({ max: "1970-01-01" }, 1), null);
  assert.equal(ruleProblem({ type: "number", rules: { max: 1 } }, 2, {}, { t: (key) => key }), "rule.max");
});

test("붙여넣기와 찾아 바꾸기는 날짜를 열의 시간대로 읽는다", () => {
  const column = { editor: { kind: "date" } };
  for (const [timeZone, hour] of [["Asia/Seoul", -9], ["America/New_York", 5]]) {
    assert.deepEqual(readClip(column, "2026-01-01", { before: 0, timeZone }), { value: Date.UTC(2026, 0, 1, hour) });
  }
});

test("자정을 건너뛴 날은 첫 시각으로 저장하고 일시 편집기는 건너뛴 시각을 거절한다", () => {
  for (const [timeZone, day, first] of [
    ["Africa/Cairo", "2026-04-24", "2026-04-23T22:00Z"],
    ["America/Santiago", "2026-09-06", "2026-09-06T04:00Z"],
    ["Asia/Beirut", "2026-03-29", "2026-03-28T22:00Z"],
  ]) {
    const editor = { kind: "date" };
    const { value } = readInput(editor, day, 0, { timeZone });
    assert.equal(value, Date.parse(first));
    assert.equal(inputText(editor, value, { timeZone }), day);
    assert.deepEqual(readInput({ kind: "datetime" }, day + "T00:00", 0, { timeZone }), { error: "gap" });
  }
});
