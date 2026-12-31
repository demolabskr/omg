//! 공통 정답표로 조회 규칙을 확인한다.
use omgr_query::{
    Calendar, Condition, Field, FieldType, Query, Rows, Table, Value, highlight, run,
};
use serde::Deserialize;
use std::collections::BTreeMap;
#[path = "../../conformance/common.rs"]
mod common;

use common::{Check, fields, string};
use serde_json::{Value as Json, json};

#[test]
fn conformance() -> Check<()> {
    common::run(env!("CARGO_MANIFEST_DIR"), "query", execute)
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Column {
    key: String,
    #[serde(rename = "type")]
    kind: FieldType,
    #[serde(default, deserialize_with = "searchable")]
    searchable: Option<bool>,
    #[serde(default = "enabled")]
    filterable: bool,
    #[serde(default = "enabled")]
    sortable: bool,
    #[serde(default)]
    parents: BTreeMap<String, String>,
}

fn enabled() -> bool {
    true
}

fn searchable<'de, D: serde::Deserializer<'de>>(reader: D) -> Result<Option<bool>, D::Error> {
    bool::deserialize(reader).map(Some)
}

impl Column {
    fn field(self) -> Field {
        Field {
            key: self.key,
            kind: self.kind,
            searchable: self.searchable.unwrap_or(self.kind == FieldType::Text),
            filterable: self.filterable,
            sortable: self.sortable,
            parents: self.parents,
        }
    }
}

// 빈 묶음도 한 겹으로 세고, 값이 null인 낱조건 속성도 묶음에는 허용하지 않는다.
fn check_groups(condition: &mut Json, depth: usize) -> Check<()> {
    for key in ["all", "any"] {
        if let Some(children) = condition.get_mut(key) {
            if depth >= 32 {
                return Err("조건 묶음은 32겹까지 적는다.".into());
            }
            for child in children.as_array_mut().ok_or("묶음 배열이 필요하다.")? {
                check_groups(child, depth + 1)?;
            }
            fields(condition, &[key], &[])?;
            return Ok(());
        }
    }
    if let Some(op) = condition.get("op") {
        string(op)?;
    }
    for name in ["value", "to"] {
        if let Some(value) = condition.get_mut(name) {
            decode_number(value)?;
        }
    }
    Ok(())
}

fn query(data: &Json, input: &Json) -> Check<Json> {
    fields(data, &["columns", "rows"], &[])?;
    let mut keys = common::keys(&data["columns"], "key")?;
    keys.push("id");
    let ids = common::keys(&data["rows"], "id")?
        .into_iter()
        .map(str::to_owned)
        .collect();
    for column in common::array(&data["columns"])? {
        string(&column["type"])?;
        if column.get("parents").is_some() && column["type"] != "org" {
            return Err("조직 열에만 상위 항목을 적는다.".into());
        }
    }
    let columns: Vec<Column> = serde_json::from_value(data["columns"].clone())?;
    let definitions: Vec<_> = columns.into_iter().map(Column::field).collect();
    let mut values = vec![Vec::<Value>::new(); definitions.len()];
    for row in common::array(&data["rows"])? {
        fields(row, &keys, &[])?;
        for (column, field) in values.iter_mut().zip(&definitions) {
            let mut cell = row[&field.key].clone();
            decode_number(&mut cell)?;
            column.push(serde_json::from_value(cell)?);
        }
    }
    let table = Table::new(ids, values)?;
    fields(
        input,
        &["search", "filters", "condition", "sort"],
        &["calendar"],
    )?;
    for sort in input["sort"].as_array().ok_or("정렬 배열이 필요하다.")? {
        fields(sort, &["key", "direction"], &[])?;
        string(&sort["direction"])?;
    }
    input["filters"]
        .as_object()
        .ok_or("필터 객체가 필요하다.")?;
    let condition = if input["condition"].is_null() {
        None
    } else {
        Some(condition(input)?)
    };
    let calendar = input.get("calendar").map(calendar).transpose()?;
    let query = Query {
        search: string(&input["search"])?,
        filters: &serde_json::from_value(input["filters"].clone())?,
        condition: condition.as_ref(),
        sort: &serde_json::from_value::<Vec<_>>(input["sort"].clone())?,
        calendar: calendar.as_ref(),
    };
    Ok(match run(&table, &definitions, &query) {
        Ok(rows) => {
            json!({"result": rows.into_iter().map(|row| table.key(row)).collect::<Vec<_>>()})
        }
        Err(error) => json!({"error": {"code": "QUERY_INVALID", "path": error.path}}),
    })
}

fn decode_number(value: &mut Json) -> Check<()> {
    if value.is_object() {
        *value = Json::from(common::large_float(value)?);
    }
    Ok(())
}

fn condition(input: &Json) -> Check<Condition> {
    let mut value = input["condition"].clone();
    check_groups(&mut value, 0)?;
    Ok(serde_json::from_value(value)?)
}

fn calendar(value: &Json) -> Check<Calendar> {
    fields(value, &["offsets"], &["repeatFrom"])?;
    let mut offsets = Vec::new();
    for pair in common::array(&value["offsets"])? {
        let [start, offset] = common::array(pair)? else {
            return Err("시작과 차이가 필요하다.".into());
        };
        let start = common::integer(start)?;
        let offset = common::integer(offset)?;
        if !(-1440..=1440).contains(&offset)
            || offsets
                .last()
                .is_some_and(|&(previous, _)| previous >= start)
        {
            return Err("시작은 증가해야 하고 차이는 하루 이내여야 한다.".into());
        }
        offsets.push((start, i32::try_from(offset)?));
    }
    Ok(Calendar {
        offsets,
        repeat_from: value
            .get("repeatFrom")
            .map(common::integer)
            .transpose()?
            .map(i32::try_from)
            .transpose()?,
        ..Calendar::default()
    })
}

fn execute(action: &str, data: &Json, input: &Json, expected: &mut Json) -> Check<Json> {
    if action == "query" {
        return query(data, input);
    }
    fields(data, &[], &[])?;
    let result = match action {
        "highlight" => {
            fields(input, &["text", "search"], &[])?;
            json!(highlight(
                string(&input["text"])?,
                string(&input["search"])?
            ))
        }
        "readCondition" => {
            fields(input, &["text"], &[])?;
            let Ok(read) = serde_json::from_str::<Condition>(string(&input["text"])?) else {
                return Ok(json!({"error":{"code":"QUERY_INVALID"}}));
            };
            json!(read)
        }
        "normalize" | "keys" => {
            fields(input, &["condition"], &[])?;
            let tree = condition(input)?;
            if action == "keys" {
                json!(tree.keys())
            } else {
                json!(tree.normalize())
            }
        }
        "remove" => {
            fields(input, &["condition", "path"], &[])?;
            let path = common::array(&input["path"])?
                .iter()
                .map(|index| Ok(usize::try_from(common::integer(index)?)?))
                .collect::<Check<Vec<_>>>()?;
            json!(condition(input)?.remove(&path))
        }
        _ => return Err("지원하지 않는 작업이다.".into()),
    };
    if matches!(action, "readCondition" | "normalize" | "remove")
        && let Some(answer) = expected.get_mut("result")
    {
        check_groups(answer, 0)?;
    }
    Ok(json!({"result":result}))
}
