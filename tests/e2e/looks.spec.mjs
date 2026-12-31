// 테마의 등록과 상속, 언어팩과 지역별 표시.
import { expect, test } from "./fixtures.mjs";

test.beforeEach(async ({ page, server }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto(`${server}/two.html`);
  await page.evaluate(async () => {
    const omgr = await import("omg");
    document.body.replaceChildren();
    window.omgr = omgr;
    window.make = async (options = {}) => {
      const container = document.body.appendChild(document.createElement("div"));
      const grid = await omgr.createGrid(container, {
        columns: [{ key: "name", title: { ko: "이름", en: "Name" } }],
        rows: [{ key: "k1", name: "가" }, { key: "k2", name: "나" }],
        ...options,
      });
      while (grid.dataset.status !== "ready") await new Promise((resolve) => setTimeout(resolve, 10));
      return grid;
    };
    window.look = (grid) => {
      const style = getComputedStyle(grid);
      const read = (name) => style.getPropertyValue(name).trim();
      return { accent: read("--omgr-accent"), text: read("--omgr-text"), head: read("--omgr-head"), row: read("--omgr-row-height") };
    };
  });
});

test("상속해 색 하나만 바꾸고 클래스, API, JSON으로 바꾼다", async ({ page, server, demo }) => {
  await page.route("**/theme.json", (route) => route.fulfill({
    json: { name: "json-theme", extends: "our-dark", variables: { "--omgr-text": "rgb(1, 2, 3)" } },
  }));
  const result = await page.evaluate(async () => {
    const { registerTheme, loadTheme } = window.omgr;
    const grid = await window.make({ theme: "omgr-dark" });
    const other = await window.make({ theme: "omgr-dark" });
    const dark = window.look(grid);
    registerTheme("our-dark", { extends: "omgr-dark", mode: "dark", variables: { "--omgr-accent": "rgb(122, 162, 255)" } });
    grid.setTheme("our-dark");
    const inherited = window.look(grid);
    const untouched = window.look(other);

    // 순환은 거절하고 앞선 테마를 유지한다.
    registerTheme("child", { extends: "our-dark" });
    let refused = null;
    try {
      registerTheme("our-dark", { extends: "child" });
    } catch (error) {
      refused = [error.code, error.path];
    }
    const kept = window.look(grid);

    await loadTheme("./theme.json");
    grid.setTheme("json-theme");
    const json = window.look(grid);

    // 외부 CSS의 클래스는 기본 테마의 변수를 덮는다.
    const sheet = document.head.appendChild(document.createElement("style"));
    sheet.textContent = ".host-look { --omgr-head: rgb(9, 9, 9); }";
    grid.setTheme("omgr-dark");
    grid.classList.add("host-look");
    const classed = window.look(grid);
    const cleared = [grid.getAttribute("style")?.includes("--omgr-accent") ?? false, grid.dataset.omgrTheme, grid.dataset.omgrThemeName ?? null];
    return { dark, inherited, untouched, refused, kept, json, classed, cleared };
  });
  const { dark, inherited, untouched, refused, kept, json, classed, cleared } = result;
  expect(inherited).toEqual({ ...dark, accent: "rgb(122, 162, 255)" });
  expect(untouched).toEqual(dark);
  expect(refused).toEqual(["OPTION_INVALID", "theme.extends"]);
  expect(kept).toEqual(inherited);
  expect(json).toEqual({ ...inherited, text: "rgb(1, 2, 3)" });
  expect(classed).toEqual({ ...dark, head: "rgb(9, 9, 9)" });
  expect(cleared).toEqual([false, "omgr-dark", null]);
});

test("다시 등록하면 쓰는 표에 바로 반영하고 새 기본 테마는 밀도와 모양을 바꾼다", async ({ page, demo }) => {
  const result = await page.evaluate(async () => {
    const { registerTheme } = window.omgr;
    registerTheme("live", { variables: { "--omgr-accent": "rgb(1, 1, 1)" } });
    const grid = await window.make({ theme: "live", settings: { theme: ["live", "minimal"] } });
    const office = await window.make({ theme: "enterprise" });
    const minimal = await window.make({ theme: "minimal-dark" });
    const before = window.look(grid).accent;
    registerTheme("live", { variables: { "--omgr-accent": "rgb(2, 2, 2)" } });
    const after = window.look(grid).accent;
    grid.openSettings();
    const names = [...grid.querySelectorAll('select[data-focus="theme"] option')].map((option) => option.textContent);
    // 실행 중에 테마를 바꿔도 밀도는 그대로다.
    grid.setTheme("enterprise");
    const cell = (table) => getComputedStyle(table.querySelector("tbody td"));
    return {
      before, after, names,
      rows: [window.look(office).row, window.look(grid).row],
      line: cell(minimal).borderBottomColor,
      background: getComputedStyle(minimal).backgroundColor,
    };
  });
  expect(result).toEqual({
    before: "rgb(1, 1, 1)", after: "rgb(2, 2, 2)", names: ["live", "간결하게"],
    rows: ["30px", "38px"], line: "rgba(0, 0, 0, 0)", background: "rgb(23, 28, 33)",
  });
});

test("언어팩의 문구 하나를 재정의하고 시간대를 바꿔도 선택과 정렬이 남는다", async ({ page, demo }) => {
  await page.evaluate(async () => {
    window.omgr.registerLocale("ja", { extends: "en", messages: { reset: "リセット" }, name: "日本語" });
    window.grid = await window.make({
      columns: [
        { key: "name", title: { ko: "이름", en: "Name" } },
        { key: "amount", title: "금액", type: "number", format: { style: "currency", currency: "KRW" } },
        { key: "orderedAt", title: "주문 시각", type: "date", format: { date: "medium", time: "short" } },
        { key: "day", title: "주문일", type: "date", format: { date: "medium" } },
        { key: "paidAt", title: "결제 시각", type: "date", cell: "datetime" },
      ],
      rows: [
        { key: "k1", name: "가", amount: 900, orderedAt: "2026-02-02T23:30:00Z", day: "2026-02-02", paidAt: "2026-02-02T23:30:00Z" },
        { key: "k2", name: "나", amount: 10000, orderedAt: "잘못된 값", day: null, paidAt: null },
      ],
      region: { timeZone: "UTC" },
    });
    window.grid.setSort("amount", "desc");
    while (window.grid.dataset.status !== "ready") await new Promise((resolve) => setTimeout(resolve, 10));
    window.grid.toggleRow("k1");
  });
  const cells = (key) => page.locator(`omgr-grid tbody tr[data-key="${key}"] td:not(:has(input))`).allTextContents();
  const keys = () => page.locator("omgr-grid tbody tr[data-key]").evaluateAll((rows) => rows.map((row) => row.dataset.key));
  await expect.poll(keys).toEqual(["k2", "k1"]);
  expect((await cells("k1"))[1]).toBe("₩900");
  expect((await cells("k1"))[2]).toContain("2026. 2. 2.");
  expect((await cells("k2")).slice(2)).toEqual(["잘못된 값", "", ""]);

  await page.evaluate(() => {
    window.grid.setLocale("ja");
    window.grid.setRegion({ timeZone: "Asia/Seoul", number: "de-DE" });
  });
  await expect(page.locator("omgr-grid").getByRole("button", { name: "リセット" })).toBeVisible();
  await expect(page.locator("omgr-grid").getByRole("button", { name: "Search", exact: true })).toBeVisible();
  await expect(page.locator("omgr-grid thead")).toContainText("Name");
  await expect.poll(keys).toEqual(["k2", "k1"]);
  const shown = await cells("k1");
  expect(shown[1]).toContain("900");
  expect((await cells("k2"))[1]).toContain("10.000");
  // 날짜의 글자는 표의 언어(ja)를 따르고 시간대만 지역 설정을 따른다.
  expect(shown.slice(2)).toEqual(["2026/02/03 8:30", "2026/02/02", expect.stringContaining("2026/02/03")]);
  const state = await page.evaluate(() => {
    const { sorts, sort, selectedCount } = window.grid.getState();
    return { sort: sorts ?? sort, selected: selectedCount, checked: window.grid.querySelector('tr[data-key="k1"] input').checked };
  });
  expect(state.checked).toBe(true);
  expect(JSON.stringify(state.sort)).toContain("amount");
});

test("마크업에서 region과 객체 format을 JSON으로 쓴다", async ({ page, demo }) => {
  await page.evaluate(() => {
    window.omgr.register("looks.rows", async () => [{ key: "k1", amount: 1234.5 }]);
    document.body.innerHTML = `
      <omgr-grid load-rows="looks.rows" region='{"number":"de-DE","currency":"EUR"}'>
        <omgr-column key="amount" title="금액" type="number" format='{"style":"currency"}'></omgr-column>
      </omgr-grid>`;
  });
  await expect(page.locator("omgr-grid tbody tr[data-key] td").last()).toContainText("1.234,50");
});

test("일시 열과 일시 셀은 시차를 적용하고 읽지 못한 시각은 그대로 보인다", async ({ page }) => {
  const tails = ["T15:00-0330", "T15:00+09", "T15:00z", " 15:00+09:00", "T15:00+0900", "T24:00Z", "t15:00Z"];
  const expected = await page.evaluate(async (values) => {
    window.grid = await window.make({
      columns: [
        { key: "at", title: "접수", type: "date", format: { time: "short" } },
        { key: "copy", title: "확인", type: "date", cell: "datetime" },
      ],
      rows: values.map((value, i) => ({ key: "k" + i, at: value, copy: value })),
      locale: "ko", region: { timeZone: "UTC" },
    });
    const time = new Intl.DateTimeFormat("ko", { timeZone: "UTC", timeStyle: "short" });
    const full = new Intl.DateTimeFormat("ko", { timeZone: "UTC", dateStyle: "medium", timeStyle: "short" });
    return [18.5, 6, 15, 6, 6, null, null].map((hour, i) => {
      if (hour === null) return [values[i], values[i]];
      const at = Date.UTC(2026, 6, 1, 0, hour * 60);
      return [time.format(at), full.format(at)];
    });
  }, tails.map((tail) => "2026-07-01" + tail));
  for (const [i, shown] of expected.entries()) {
    await expect(page.locator(`omgr-grid tbody tr[data-key="k${i}"] td:not(:has(input))`)).toHaveText(shown);
  }
});

test("서울의 옛 일시를 그대로 확정하고 분을 고쳐 저장한다", async ({ page }) => {
  await page.evaluate(async () => {
    window.grid = await window.make({
      columns: [{ key: "at", title: "접수", type: "date", cell: "datetime", editable: true, editor: "datetime" }],
      rows: [{ key: "k1", at: "1900-01-01T15:32:30Z" }],
      locale: "ko", region: { timeZone: "Asia/Seoul" },
      editing: { when: "manual", save: async () => ({ results: [{ key: "k1", status: "saved" }] }) },
    });
    window.grid.editCell("k1", "at");
  });
  const input = page.locator("omgr-grid input.omgr-editor-input");
  await expect(input).toHaveValue("1900-01-01T23:59");
  await input.press("Enter");
  await expect(input).toHaveCount(0);
  expect(await page.evaluate(() => window.grid.getChanges())).toEqual([]);
  await page.evaluate(() => window.grid.editCell("k1", "at"));
  await input.fill("1900-01-02T00:01");
  await input.press("Enter");
  await expect.poll(() => page.evaluate(() => window.grid.getChanges()[0]?.values.at)).toBe("1900-01-01T15:34:00Z");
  const shown = new Intl.DateTimeFormat("ko", { timeZone: "UTC", dateStyle: "medium", timeStyle: "short" });
  await expect(page.locator('tr[data-key="k1"] td').last()).toHaveText(shown.format(Date.parse("1900-01-02T00:01Z")));
});

test("일시 편집기는 시만 적은 시차를 원래 꼴로 저장한다", async ({ page }) => {
  await page.evaluate(async () => {
    window.grid = await window.make({
      columns: [{ key: "at", title: "접수", type: "date", editable: true, editor: "datetime" }],
      rows: [{ key: "k1", at: "2026-07-01T15:00+09" }],
      locale: "ko", region: { timeZone: "UTC" },
      editing: { when: "manual", save: async () => ({ results: [{ key: "k1", status: "saved" }] }) },
    });
    window.grid.editCell("k1", "at");
  });
  const input = page.locator("omgr-grid input.omgr-editor-input");
  await expect(input).toHaveValue("2026-07-01T06:00");
  await input.fill("2026-07-01T07:30");
  await input.press("Enter");
  await expect.poll(() => page.evaluate(() => window.grid.getChanges()[0]?.values.at)).toBe("2026-07-01T16:30+09");
});

test.describe("브라우저가 서울 시간대일 때", () => {
  test.use({ timezoneId: "Asia/Seoul" });

  test("시간대가 빠진 일시는 세계시 표의 일시 열과 일시 셀에 적힌 시각으로 보인다", async ({ page }) => {
    await page.evaluate(async () => {
      const value = "2026-07-01T15:00";
      window.grid = await window.make({
        columns: [
          { key: "at", title: "접수", type: "date", format: { time: "short" } },
          { key: "copy", title: "확인", type: "date", cell: "datetime" },
        ],
        rows: [{ key: "k1", at: value, copy: value }],
        locale: "ko", region: { timeZone: "UTC" },
      });
    });
    await expect(page.locator('omgr-grid tbody tr[data-key="k1"] td:not(:has(input))')).toHaveText(["오후 3:00", "2026. 7. 1. 오후 3:00"]);
  });
});

test("달력 마지막 분을 그대로 확정하면 원래 일시가 남는다", async ({ page }) => {
  await page.evaluate(async () => {
    window.grid = await window.make({
      columns: [{ key: "at", title: "접수", type: "date", editable: true, editor: "datetime" }],
      rows: [{ key: "k1", at: "9999-12-31T23:59:59Z" }],
      locale: "ko", region: { timeZone: "Asia/Seoul" },
      editing: { when: "manual", save: async () => ({ results: [{ key: "k1", status: "saved" }] }) },
    });
    window.grid.editCell("k1", "at");
  });
  const input = page.locator("omgr-grid input.omgr-editor-input");
  await expect(input).toHaveValue("9999-12-31T23:59");
  await input.press("Enter");
  await expect(input).toHaveCount(0);
  expect(await page.evaluate(() => window.grid.getChanges())).toEqual([]);
});

test("달력 첫날의 일시와 날짜를 그대로 확정하면 변경이 없다", async ({ page }) => {
  await page.evaluate(async () => {
    window.grid = await window.make({
      columns: [
        { key: "at", title: "접수", type: "date", editable: true, editor: "datetime" },
        { key: "day", title: "날짜", type: "date", editable: true, editor: "date" },
      ],
      rows: [{ key: "k1", at: "0000-01-01T00:00+09:00", day: "0000-01-01" }],
      locale: "ko", region: { timeZone: "UTC" },
      editing: { when: "manual", save: async () => ({ results: [{ key: "k1", status: "saved" }] }) },
    });
  });
  const input = page.locator("omgr-grid input.omgr-editor-input");
  for (const [key, value] of [["at", "0000-01-01T00:00"], ["day", "0000-01-01"]]) {
    await page.evaluate((column) => window.grid.editCell("k1", column), key);
    await expect(input).toHaveAttribute("type", "text");
    await expect(input).toHaveValue(value);
    await input.press("Enter");
    await expect(input).toHaveCount(0);
    expect(await page.evaluate(() => window.grid.getChanges())).toEqual([]);
  }
});
