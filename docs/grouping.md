# 행 묶기와 피벗

[안내서 목차](README.md)

같은 값, 기간이나 구간으로 행을 묶어 소계를 보고, 필드를 끌어 피벗을 만든다.

## 행 묶기

```ts
group: { by: ["region", { key: "ordered", unit: "quarter" }, { key: "amount", steps: { size: 100_000 } }], subtotal: "top", expanded: 1 },
columns: [
  { key: "amount", title: "금액", type: "number", rollup: "sum" },
  { key: "ordered", title: "주문일", type: "date", group: { unit: "month" } },
]
```

| 이름 | 내용 |
|---|---|
| `by` | 기준의 목록. 열 키나 `{ key, unit, steps, direction, order }`. 여덟 단계까지 |
| `unit` | `year`, `half`, `quarter`, `month`, `week`, `day`, `weekday`, `hour`, `fiscal` |
| `steps` | `"auto"`, `{ size, from }`, `{ edges }`, `{ parts }`, `{ percentile }`. 시작값은 넣고 끝값은 뺀다. |
| `subtotal` | `"top"`(기본), `"bottom"`, `"both"`, `"collapsed"`, `"none"` |
| `expanded` | 처음에 펼칠 단계. `true`면 모두 |
| `area`, `user` | 기준을 놓는 영역을 보일지, 사용자가 기준을 바꿀 수 있는지. 기본은 둘 다 `true` |
| `accordion` | 하나를 펼치면 형제를 접는다. |
| `weekStart`, `fiscalStart` | 주의 첫 요일(1이 월요일)과 회계연도의 첫날(`"04-01"`) |
| `loadLeaves` | 서버 처리 표에서 묶음 안의 행 키를 모두 돌려주는 함수. 없으면 받은 행만 고른다. |

- `columns[].rollup`은 집계의 이름이나 `{ kind }`다. `kind`에는 원본 값의 목록을 받아 값을 돌려주는 함수도 쓴다. 이름은 `sum`, `avg`, `min`, `max`, `count`, `rows`, `median`, `stdev`, `variance`, `stdevAll`, `varianceAll`, `distinct`, `duplicates`, `share`, `shareParent`, `first`, `last`다.
- `columns[].group`이 `false`면 그 열로 묶지 못한다. `{ order: ["wait", "done"] }`은 묶음의 순서다.
- `text`, `select`, `org`, `user` 열에서 수 `1001`과 글자 `"1001"`은 한 묶음이다. 수가 하나라도 든 묶음은 기본 순서에서 수의 자리에 놓는다. 피벗과 차트에도 같은 규칙을 쓴다. 소계의 `distinct`와 `duplicates`는 수와 글자를 서로 다른 값으로 센다.
- 날짜 열을 단위 없이(`unit: null`) 묶으면 밀리초와 같은 순간을 적은 글자는 서로 다른 묶음이 된다. 밀리초 묶음의 이름에는 원래 수를 쓴다.
- 계층형 자료(`tree`)와 함께 쓸 수 없다. 어느 쪽으로 펼칠지 정할 수 없다.
- 사용자는 머리글을 끌어 놓거나 열 메뉴에서 묶는다. 묶은 기준과 펼침은 상태와 저장한 보기에 들어간다.
- 메서드는 `setGroup(by)`, `getGroup()`과 계층 표의 `expandAll`, `collapseAll`이고 이벤트는 `group`이다.
- 서버 처리 표는 조회 요청의 `tree`에 기준, 펼침과 집계를 싣고, 응답은 보이는 줄과 `nodes`, `above`를 준다. Rust 서버는 `omgr-query`의 `GroupView`로 답한다.
- 묶기 요청의 `tree.group.calendar`와 피벗 요청의 `plan.calendar`에 표의 달력을 싣는다. `offsets`의 각 쌍은 1970-01-01 00:00 UTC부터 센 시작 분과 UTC보다 앞선 분이다. 시작 분은 음수도 되며 작은 것부터 적는다. 첫 시작 전에는 첫 시차를 쓴다.
- [날짜 조건](data.md#날짜-조건)을 풀 때는 조회의 `calendar`를 쓴다. 묶기와 피벗의 집계 기준은 각각 `tree.group.calendar`와 `plan.calendar`로 정한다.
- `repeatFrom`이 있으면 그해부터 28년간의 시차를 되풀이한다. 그 뒤의 세계시 날짜는 1월 1일의 요일과 윤년 여부가 같은 해를 그 28년 안에서 처음부터 찾아 같은 월·일·시·분의 시차를 쓴다. `repeatFrom`이 없으면 마지막 시차가 이어진다.

여러 값을 고르는 열로 묶으면 고른 순서와 관계없이 같은 조합끼리 묶는다.

## 피벗

```ts
const pivot = await createPivot(container, {
  fields: [{ key: "region", title: "지역" }, { key: "ordered", title: "주문일", type: "date" }, { key: "amount", title: "금액", type: "number" }],
  rows,                                   // 또는 loadRows, loadPivot
  pivot: { rows: ["region"], columns: [{ key: "ordered", unit: "quarter" }], values: ["amount", { key: null }] },
  detail: "modal",
});
```

| 이름 | 내용 |
|---|---|
| `fields[].pivot` | `{ areas, kinds }`. 놓을 수 있는 영역과 쓸 수 있는 집계 |
| `pivot` | `rows`, `columns`, `values`, `filters`, `calculated`, `totals`. `{ key: null }`은 원본 행의 수다. |
| `calculated` | `{ id, title, expr, mode, format }`. `after`(기본)는 집계한 값으로 `[amount:sum] / [:rows]`처럼, `row`는 행마다 `[price] * [quantity]`처럼 계산한다. |
| `detail` | `modal`(기본), `page`, `replace`, `below`, `event`나 `{ open, href, grid }`. `null`이면 원본을 열지 않는다. |
| `panel` | `true`는 단추로 열고 `"open"`은 펴 둔다. `false`면 사용자가 구성을 바꾸지 못한다. |
| `views` | 구성을 저장하고 나눈다. 같은 `storage`의 표 보기와 섞이지 않는다. |
| `limits` | 행 5,000과 열 200. 넘으면 일부만 보이지 않고 조건을 좁히라고 알린다. |

- 결과는 안쪽의 `omgr-grid`가 보인다. 정렬, 복사, 열 고정, 내보내기와 셀 집계는 표와 같다.
- 메서드는 `getState`, `setState`, `setPivot`, `swap`, `reset`, `refresh`, `setRows`, `togglePanel`, `setLocale`, `setTheme`, `on`, `destroy`이고 이벤트는 `change`, `detail`, `view`, `error`다.
- `loadPivot({ query, plan })`은 `{ rows, columns, cells, total }`을 준다. `fields`로 볼 수 있는 필드를, `detail: false`로 원본을 볼 수 없음을 알린다. 원본 행은 담지 않는다.
- `loadDetail({ query, plan, spot, page, pageSize, sort, within })`은 그 자리의 원본 한 쪽을 준다. `query`는 피벗의 조회, `within`은 원본 표에서 더 좁힌 조회다. 두 조회의 [날짜 조건](data.md#날짜-조건)은 각각의 달력으로 푼다. 서버는 원본을 볼 권한을 여기서 다시 확인해야 한다.
- `detail: { open: "page", href }`는 다른 화면으로 옮긴다. 그 화면은 `createPivotDetail`로 원본을 보이고, 뒤로 오면 피벗의 구성, 펼침과 고른 셀이 돌아온다. 그사이 자료가 바뀌었으면 알린다.
- 저장한 보기에는 구성만 있고 집계한 값은 없다.

피벗에서는 `checkboxes: false`로 행을 고르는 칸을 뺄 수 있다. 표에도 쓰지만 `renderExpanded`와는 함께 쓸 수 없다.

## 화면에서 이렇게 동작한다

- 묶음의 줄은 어디를 눌러도 펼쳐진다. 키보드는 `Enter`와 좌우 화살표다.
- 묶음의 체크박스는 그 안의 원본 행을 모두 고른다. 건수, 총계와 내보내기도 원본 행만 센다.
- 날짜 열을 고르면 월로 묶는다. [밀리초로 준 일시](data.md#날짜-조건)도 표의 시간대로 옮겨 시와 날짜를 구한다. 범위 밖의 수는 빈 묶음에 넣는다. 날짜 뒤의 시각이나 시차를 [날짜 조건](data.md#날짜-조건)의 표기대로 읽을 수 없으면 적힌 날짜로 묶는다. 시(`hour`)로 묶을 때만 시각이 없는 값과 함께 빈 묶음에 넣는다. 날짜도 읽을 수 없으면 어느 단위에서나 빈 묶음에 넣는다.
- 주의 첫날이 `0000-01-01`보다 이르면 `0000-01-01`을, 회계연도의 시작 연도가 0보다 작으면 `0000`을 묶음 이름과 순서에 쓴다. 같은 이름이 된 회계연도는 한데 묶는다.
- 숫자 구간을 나누면 숫자가 아닌 값도 빈 묶음에 넣는다. 단위와 구간을 모두 생략하면 빈 값만 빈 묶음에 넣는다.
- 피벗의 원본은 묶음의 경로(`spot`)로 찾는다. 날짜 단위나 숫자 구간의 빈 묶음에는 [`empty`와 `unreadable`](data.md#검색-조건)에 해당하는 행이 모두 들어간다.
- 피벗의 숫자를 한 번 누르거나 `Enter`를 치면 원본을 연다.
- 원본을 볼 권한이 없으면 누를 수 있는 모양을 빼고, 눌러도 이벤트를 내지 않고 까닭을 알린다.
- 피벗에서 자료가 없는 자리는 비우고 계산할 수 없는 값은 `–`로 적는다.
- 저장한 구성에 지금 볼 수 없는 필드가 있으면 빼고 무엇을 뺐는지 알린다.
