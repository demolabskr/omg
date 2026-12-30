//! 공통 정답표로 파일 규칙을 확인한다.
use base64::{Engine, engine::general_purpose::STANDARD};
use omgr_file::{Cell, read};
#[path = "../../conformance/common.rs"]
mod common;

use common::{Check, fields, string};
use serde_json::{Value as Json, json};

#[test]
fn conformance() -> Check<()> {
    common::run(env!("CARGO_MANIFEST_DIR"), "file", execute)
}

fn content(source: &Json) -> Check<Option<Vec<u8>>> {
    if source.get("path").is_some() {
        return Err("곁에 둔 파일은 지원하지 않는다.".into());
    }
    match (source.get("text"), source.get("base64")) {
        (None, None) => Ok(None),
        (Some(text), None) => Ok(Some(string(text)?.as_bytes().to_vec())),
        (None, Some(encoded)) => Ok(Some(STANDARD.decode(string(encoded)?)?)),
        _ => Err("파일 내용은 한 가지로만 적는다.".into()),
    }
}

fn cell_value(cell: Cell) -> Check<Json> {
    Ok(match cell {
        Cell::Missing => json!({"missing":true}),
        Cell::Null => Json::Null,
        Cell::Text { value } => json!(value),
        Cell::Number { value, .. } => common::real(value)?,
        Cell::Bool { value } => json!(value),
        Cell::Date { value } => json!({"date":value}),
        Cell::Error { value } => json!({"error":value}),
        Cell::Unresolved => json!({"unresolved":true}),
    })
}

fn normalize_numbers(result: &mut Json) -> Check<()> {
    for row in result["rows"].as_array_mut().ok_or("행 배열이 필요하다.")? {
        for cell in row.as_array_mut().ok_or("셀 배열이 필요하다.")? {
            if cell.get("float").is_some() {
                *cell = common::real(common::large_float(cell)?)?;
            } else if cell.get("decimal").is_some() || cell.get("integer").is_some() {
                return Err("파일의 큰 수에는 float를 써야 한다.".into());
            }
        }
    }
    Ok(())
}

fn execute(action: &str, data: &Json, input: &Json, expected: &mut Json) -> Check<Json> {
    if action != "read" {
        return Err("지원하지 않는 작업이다.".into());
    }
    let sources = ["text", "base64", "path"];
    fields(data, &[], &sources)?;
    fields(
        input,
        &["format", "header"],
        &["text", "base64", "path", "encoding", "delimiter", "quote"],
    )?;
    fields(&input["header"], &["row"], &[])?;
    let row = u32::try_from(common::integer(&input["header"]["row"])?)?;
    if row == 0 {
        return Err("머리글 행은 1부터 센다.".into());
    }
    if let Some(result) = expected.get_mut("result") {
        normalize_numbers(result)?;
    }
    let shared = content(data)?;
    let bytes = content(input)?.or(shared).ok_or("파일 내용이 필요하다.")?;
    let mut options = json!({"format":input["format"],"header":{"row":row}});
    match string(&input["format"])? {
        "csv" => {
            let encoding = input
                .get("encoding")
                .map(string)
                .transpose()?
                .unwrap_or("utf-8");
            let delimiter = input
                .get("delimiter")
                .map(string)
                .transpose()?
                .unwrap_or(",");
            let quote = match input.get("quote") {
                None => true,
                Some(value) => value.as_bool().ok_or("quote는 참거짓이어야 한다.")?,
            };
            options["csv"] = json!({"encoding":encoding,"delimiter":delimiter,"quote":quote});
        }
        "xlsx"
            if ["encoding", "delimiter", "quote"]
                .iter()
                .all(|key| input.get(key).is_none()) => {}
        _ => return Err("지원하지 않는 파일 형식이나 CSV 설정이다.".into()),
    }
    let table = match read(
        &bytes,
        &serde_json::from_value(options)?,
        &Default::default(),
    ) {
        Ok(book) => book.table,
        Err(error) => return Ok(json!({"error":error})),
    };
    let mut rows = Vec::new();
    for row in table.rows {
        rows.push(
            row.cells
                .into_iter()
                .map(cell_value)
                .collect::<Check<Vec<_>>>()?,
        );
    }
    Ok(json!({"result":{"headers":table.headers,"rows":rows}}))
}
