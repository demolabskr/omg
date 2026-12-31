import assert from "node:assert/strict";
import { test } from "node:test";
import { ServerSource } from "../src/sources.js";
import { readOptions } from "../src/options.js";
import { wireCalendar } from "../src/group-text.js";

import { connectQueries, queryRequest } from "../src/query-request.js";

const server = (options) => connectQueries(readOptions(options));
const echo = (request) => request;
const base = {
  columns: [{ key: "day", title: "날짜", type: "date" }, { key: "name", title: "이름" }],
  loadPage: echo, region: { timeZone: "Asia/Seoul" },
};
const date = { key: "day", op: "equals", value: "2026-07-02" };
const query = { search: "", filters: {}, condition: null, sort: [] };
const group = { by: ["name"], weekStart: 7, fiscalStart: "04-01", loadLeaves: echo };
const calendar = wireCalendar({ weekStart: 7, fiscalMonth: 4, fiscalDay: 1 }, base.region);

test("날짜를 견주지 않으면 묶기와 쪽 요청의 글자가 그대로다", () => {
  const options = server({ ...base, group });
  for (const condition of [null, { ...date, key: "name" }, { key: "day", op: "empty" }, { key: "day", op: "unreadable" }]) {
    const page = { requestId: 1, ...query, condition, page: 1, pageSize: 30 };
    for (const request of [page, { ...page, tree: { group: { by: [{ key: "name" }], calendar } } }]) {
      const before = JSON.stringify(request);
      assert.equal(JSON.stringify(options.loadPage(request)), before);
    }
  }
});

test("연결 함수마다 겹친 날짜 조건이 있을 때만 보낼 조회에 달력을 더한다", () => {
  const options = server({
    ...base, group, findCells: echo, aggregate: echo, verifySelection: echo, prepareExport: echo,
    startExport: echo, getExportStatus: echo, downloadExport: echo, jobs: { list: echo },
    printing: { check: echo, loadRows: echo, send: echo }, importing: { check: echo, apply: echo },
  });
  const { tree } = server({ ...base, tree: { loadChildren: echo, loadLeaves: echo } });
  const rules = [date, { ...date, op: "between", to: date.value }, { ...date, op: "onOrAfter" }, { ...date, op: "onOrBefore" }];
  for (const condition of [null, ...rules.map((rule) => ({ all: [{ any: [rule] }] }))]) {
    const original = Object.freeze({ ...query, condition });
    const expected = condition ? { ...original, calendar } : original;
    const nested = { query: original };
    assert.deepEqual(options.loadPage(original), expected);
    for (const call of [options.findCells, options.aggregate, options.verifySelection, options.prepareExport,
      options.printing.check, options.printing.loadRows, options.printing.send, options.group.tree.loadLeaves]) {
      assert.deepEqual(call(nested), { query: expected });
    }
    assert.deepEqual(options.importing.check({ scope: original }), { scope: expected });
    for (const call of [tree.loadChildren, tree.loadLeaves]) {
      const sent = call(nested).query;
      assert.deepEqual(sent.calendar, condition ? { ...calendar, weekStart: 1, fiscalMonth: 1 } : undefined);
    }
    assert.equal(Object.hasOwn(original, "calendar"), false);
  }
});

test("날짜 조건이 있을 때만 보관할 행의 열쇠에 달력을 넣는다", async () => {
  const options = readOptions({ ...base, loadPage: () => ({ rows: [] }) });
  const names = [];
  const cache = {
    read(name) { names.push(name); },
    write() {},
  };
  const source = new ServerSource(options, { cache, mask: echo, prepare: (request) => queryRequest(request, options) });
  const context = { signal: new AbortController().signal };
  for (const condition of [null, date]) {
    const request = { ...query, condition };
    await source.loadPage(request, context);
    options.region = { timeZone: "UTC" };
    await source.loadPage(request, context);
    options.region = base.region;
    assert.ok(!("calendar" in request));
  }
  assert.deepEqual(names.slice(0, 2), Array(2).fill(JSON.stringify([null, query])));
  assert.notEqual(names[2], names[3]);
});
