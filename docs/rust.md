# Rust 서버에서 쓰기

[안내서 목차](README.md)

브라우저가 쓰는 규칙을 서버에서도 그대로 쓴다. 서버와 브라우저가 같은 코드로 찾고, 정렬하고, 가리고, 파일을 만들므로 결과가 어긋나지 않는다. 서버가 Rust가 아니어도 OMG를 쓸 수 있다. 그때는 [자료 연결과 조회](data.md)의 규칙대로 답하면 된다.

| 크레이트 | 하는 일 |
|---|---|
| `omgr-query` | 검색, 조건, 정렬, 집계, 계층, 묶기, 피벗과 마스킹 |
| `omgr-file` | XLSX, CSV와 JSON 읽기, 검사, 비교와 쓰기 |
| `omgr-formula` | 수식 읽기와 계산 |

모두 DOM, 네트워크, 저장소와 시계를 쓰지 않는다. Rust 1.90 이상이 필요하다. crates.io에는 올리지 않으므로 커밋을 정해 가져온다.

```toml
[dependencies]
omgr-query = { git = "https://github.com/demolabskr/omg", rev = "<커밋>" }
```

## 조회

`Rows`를 자료에 구현하거나 `Table`에 담아 `run`에 넘긴다. 조건에 맞는 행의 순번을 정렬해 돌려주고, 쪽은 부르는 쪽이 나눈다.

```rust
use std::collections::BTreeMap;
use omgr_query::{Direction, Field, FieldType, Invalid, Query, Sort, Table, Value, run};

fn main() -> Result<(), Invalid> {
    let field = |key: &str, kind, searchable| Field {
        key: key.into(), kind, searchable, filterable: true, sortable: true, parents: BTreeMap::new(),
    };
    // 이 사용자가 볼 수 있는 열만 넣는다.
    let fields = [field("name", FieldType::Text, true), field("quantity", FieldType::Number, false)];
    let table = Table::new(
        vec!["A-001".into(), "A-002".into()],
        vec![
            vec![Value::Text("상자".into()), Value::Text("큰 상자".into())],
            vec![Value::Number(3.0), Value::Number(12.0)],
        ],
    )?;
    let sort = [Sort { key: "quantity".into(), direction: Direction::Desc }];
    let found = run(&table, &fields, &Query {
        search: "상자", filters: &BTreeMap::new(), condition: None, sort: &sort, calendar: None,
    })?;
    assert_eq!(found, [1, 0]);
    Ok(())
}
```

- 볼 수 없는 열은 `fields`에 넣지 않는다. 넣으면 결과 건수로 값을 짐작할 수 있다.
- `Condition`과 `Sort`는 요청의 JSON을 그대로 읽는다. 잘못된 조건은 `Invalid`의 `path`에 자리를 적는다. 값은 담지 않는다.
- `run`은 `filters`, `condition`, `sort`의 순서로 검사하고 처음 틀린 자리 하나만 알린다. 자리는 `condition.all[1].any[0].value`처럼 적고 배열은 0부터 센다.
- `text`, `select`, `org`, `user` 열의 유한한 수는 지수 없이 가장 짧게 적은 십진 표기로 비교한다. `-0`은 `"0"`이다. [날짜 열의 밀리초](data.md#날짜-조건)는 `ValueRef::Number`로 넘긴다. `Query.calendar`가 없으면 세계시 날짜로 비교한다. 날짜 열에서는 읽을 수 있는 수를 `YYYY-MM-DDTHH:mm:ss.sssZ`로 바꿔 문자 자리에 놓는다. 시간대를 옮기기 전의 표기다. 범위를 벗어난 수는 숫자 자리에 놓는다.
- 조건 JSON에 모르는 속성이 있거나 같은 속성이 두 번 나오거나 `op`가 문자열이 아니면 읽기를 거절한다. 빈 묶음도 한 겹으로 세어 32겹까지 읽고, 조회할 때는 [검색 조건](data.md#검색-조건)의 한도를 적용한다.
- 이름만 있는 값은 `"asc"`, `"duplicate"`처럼 문자열로 적는다. `{"asc":null}`은 거절한다. `{"top":3}`처럼 이름에 값이 딸리면 객체로 적는다.
- 가린 값은 `mask(rule, value)`로 만든다. 찾기와 정렬에도 가린 값을 넘긴다.
- 합계와 평균은 `Stats`, 계층은 `Tree`, 묶기는 `GroupView`, 피벗은 `Pivot`이 맡는다.

`omgr_query::Calendar`의 `offsets: Vec<(i64, i32)>`에 시작 분과 시차를 담는다. [서버 요청의 달력](grouping.md)에서 받은 `repeatFrom`은 `repeat_from: Option<i32>`에 담는다. 예를 들어 시차가 늘 9시간인 곳은 `let calendar = omgr_query::Calendar { offsets: vec![(0, 540)], ..Default::default() };`로 쓴다. 날짜 조건을 볼 때는 `Query.calendar`에 이 달력의 참조를 `Some(&calendar)`로 준다. 묶기에도 같은 달력을 쓴다.

[날짜 조건](data.md#날짜-조건)을 받는 서버는 조회에서 읽은 `calendar: Option<Calendar>`를 `calendar.as_ref()`로 빌려 `Query.calendar`에 준다. 달력이 잘못되면 `run`이 오류를 돌려준다.

## 파일

읽기는 `inspect` → `read` → `suggest` → `convert` → `compare` 순서다. 쓰기는 `write`와 `file_name`이다. 큰 파일은 `Splitter`로 나누고 `bundle`이 ZIP으로 묶는다. 모든 옵션과 결과는 `serde`로 읽고 쓰며 이름은 [파일 가져오기와 내보내기](files.md)의 옵션과 같다. 한도를 넘거나 손상된 파일은 `FileError`로 거절하고 오류에 셀 값을 담지 않는다.

## 수식

```rust
use omgr_formula::{Numeric, Sheet, Value};

fn main() -> Result<(), omgr_formula::ParseError> {
    let mut sheet = Sheet::default();
    for (key, title) in [("quantity", "수량"), ("price", "단가"), ("amount", "금액")] {
        sheet.set_column(key, title, Numeric::default());
    }
    sheet.add_row("order-1");
    sheet.set_value("order-1", "quantity", Value::Integer(3));
    sheet.set_value("order-1", "price", Value::Integer(2_000));
    sheet.set_column_formula("amount", Some("=quantity*[단가]"))?;
    sheet.recalculate();
    assert_eq!(sheet.value("order-1", "amount"), Some(Value::Integer(6_000)));
    Ok(())
}
```

식을 읽지 못하면 `ParseError`의 `kind`에 까닭을, `span`에 잘못된 범위를 원문 바이트 단위로 담는다.

## 예제 서버

[가상 주문 예제](../examples/orders/README.md)의 서버가 세 크레이트를 모두 쓴다. 권한 확인, 저장, 파일 작업과 실시간 연결을 어떻게 나눴는지 «바꿔 끼울 곳» 표에서 파일마다 확인한다.
