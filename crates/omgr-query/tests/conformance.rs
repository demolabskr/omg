//! 공통 정답표로 조회 규칙을 확인한다.
use omgr_query::{Field, FieldType, Query, Rows, Table, Value, run};
use serde::Deserialize;
use std::collections::BTreeMap;
#[path = "../../../conformance/common.rs"]
mod common;

use common::{Check, fields, string};
use serde_json::{Value as Json, json};

#[test]
fn conformance() -> Check<()> {
    common::run(env!("CARGO_MANIFEST_DIR"), "query", "query", execute)
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Column {
    key: String,
    #[serde(rename = "type")]
    kind: FieldType,
}

// 빈 묶음도 한 겹으로 세고, 값이 null인 낱조건 속성도 묶음에는 허용하지 않는다.
fn check_groups(condition: &Json, depth: usize) -> Check<()> {
    for key in ["all", "any"] {
        if let Some(children) = condition.get(key) {
            fields(condition, &[key], &[])?;
            if depth >= 32 {
                return Err("조건 묶음은 32겹까지 적는다.".into());
            }
            for child in common::array(children)? {
                check_groups(child, depth + 1)?;
            }
        }
    }
    Ok(())
}

fn execute(data: &Json, input: &Json, _: &mut Json) -> Check<Json> {
    fields(data, &["columns", "rows"], &[])?;
    let mut keys = common::keys(&data["columns"], "key")?;
    keys.push("id");
    let ids = common::keys(&data["rows"], "id")?
        .into_iter()
        .map(str::to_owned)
        .collect();
    let columns: Vec<Column> = serde_json::from_value(data["columns"].clone())?;
    let definitions: Vec<_> = columns
        .into_iter()
        .map(|column| Field {
            key: column.key,
            kind: column.kind,
            searchable: column.kind == FieldType::Text,
            filterable: true,
            sortable: true,
            parents: BTreeMap::new(),
        })
        .collect();
    let mut values = vec![Vec::<Value>::new(); definitions.len()];
    for row in common::array(&data["rows"])? {
        fields(row, &keys, &[])?;
        for (column, field) in values.iter_mut().zip(&definitions) {
            column.push(serde_json::from_value(row[&field.key].clone())?);
        }
    }
    let table = Table::new(ids, values)?;
    fields(input, &["search", "filters", "condition", "sort"], &[])?;
    for sort in input["sort"].as_array().ok_or("정렬 배열이 필요하다.")? {
        fields(sort, &["key", "direction"], &[])?;
    }
    input["filters"]
        .as_object()
        .ok_or("필터 객체가 필요하다.")?;
    check_groups(&input["condition"], 0)?;
    let condition = serde_json::from_value::<Option<_>>(input["condition"].clone())?;
    let query = Query {
        search: string(&input["search"])?,
        filters: &serde_json::from_value(input["filters"].clone())?,
        condition: condition.as_ref(),
        sort: &serde_json::from_value::<Vec<_>>(input["sort"].clone())?,
        calendar: None,
    };
    Ok(match run(&table, &definitions, &query) {
        Ok(rows) => {
            json!({"result": rows.into_iter().map(|row| table.key(row)).collect::<Vec<_>>()})
        }
        Err(error) => json!({"error": {"code": "QUERY_INVALID", "path": error.path}}),
    })
}
