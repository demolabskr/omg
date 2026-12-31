//! 공통 정답표로 수식 규칙을 확인한다.
use common::{MAX_SAFE, array, keys};
use omgr_formula::{Decimal, ErrorCode, Numeric, ParseErrorKind, Rounding, Sheet, Value};
#[path = "../../conformance/common.rs"]
mod common;

use common::{Check, fields, string};
use serde_json::{Value as Json, json};

#[test]
fn conformance() -> Check<()> {
    common::run(env!("CARGO_MANIFEST_DIR"), "formula", execute)
}

fn numeric(column: &Json) -> Check<Numeric> {
    let Some(settings) = column.get("numeric") else {
        return Ok(Numeric::default());
    };
    fields(settings, &[], &["decimal", "digits", "rounding"])?;
    let mut numeric = Numeric::default();
    if let Some(decimal) = settings.get("decimal") {
        numeric.decimal = serde_json::from_value(decimal.clone())?;
    }
    if let Some(digits) = settings.get("digits") {
        numeric.digits = Some(i32::try_from(common::integer(digits)?)?);
    }
    if let Some(rounding) = settings.get("rounding") {
        numeric.rounding = match string(rounding)? {
            "halfUp" => Rounding::HalfUp,
            "halfEven" => Rounding::HalfEven,
            "up" => Rounding::Up,
            "down" => Rounding::Down,
            "ceiling" => Rounding::Ceiling,
            "floor" => Rounding::Floor,
            _ => return Err("모르는 반올림 방식이다.".into()),
        };
    }
    Ok(numeric)
}

fn decimal(text: &str) -> Check<Decimal> {
    let unsigned = text.strip_prefix('-').unwrap_or(text);
    let (whole, fraction) = unsigned.split_once('.').unwrap_or((unsigned, "0"));
    if whole.is_empty()
        || (whole.starts_with('0') && whole.len() > 1)
        || fraction.is_empty()
        || !whole
            .bytes()
            .chain(fraction.bytes())
            .all(|digit| digit.is_ascii_digit())
    {
        return Err("십진수 표기가 틀렸다.".into());
    }
    Decimal::parse(text).ok_or_else(|| "십진수 범위를 넘었다.".into())
}

fn problem(kind: &ParseErrorKind) -> Json {
    use ParseErrorKind::*;
    let mut error = json!({"code":"FORMULA_INVALID"});
    let name = match kind {
        Empty => "empty",
        TooLong { limit } | TooDeep { limit } | TooManyArguments { limit } => {
            error["detail"] = json!({"limit":limit});
            match kind {
                TooLong { .. } => "tooLong",
                TooDeep { .. } => "tooDeep",
                _ => "tooManyArguments",
            }
        }
        MissingValue => "missingValue",
        Unexpected => "unexpected",
        UnclosedParenthesis => "unclosedParenthesis",
        UnclosedQuote => "unclosedQuote",
        UnsupportedOperator => "unsupportedOperator",
        ArgumentCount {
            function,
            least,
            most,
        } => {
            error["detail"] = json!({"function":function.name(),"least":least});
            if let Some(maximum) = most {
                error["detail"]["most"] = json!(maximum);
            }
            "argumentCount"
        }
        Ambiguous { candidates } => {
            error["detail"] = json!({"candidates":candidates});
            "ambiguous"
        }
        UnevenRange => "unevenRange",
    };
    error["kind"] = json!(name);
    error
}

fn read_value(value: &Json) -> Check<Value> {
    Ok(match value {
        Json::Bool(b) => Value::Bool(*b),
        Json::String(text) => Value::text(text),
        Json::Number(n) => Value::number(n.as_f64().ok_or("유한한 수가 필요하다.")?),
        Json::Object(tags) if tags.len() == 1 => {
            if value["empty"] == true {
                Value::Empty
            } else if let Some(code) = value["error"].as_str() {
                let parsed = ErrorCode::parse(code);
                if matches!(parsed, ErrorCode::Custom(_)) {
                    return Err("모르는 수식 오류 코드다.".into());
                }
                Value::Error(parsed)
            } else if tags.contains_key("float") {
                Value::float(common::large_float(value)?)
            } else if let Some(text) = value["decimal"].as_str() {
                Value::Decimal(decimal(text)?)
            } else if let Some(text) = value["integer"].as_str() {
                let n = text.parse::<i64>()?;
                if n.unsigned_abs() <= MAX_SAFE as u64 || text != n.to_string() {
                    return Err("큰 정수 표기가 틀렸다.".into());
                }
                Value::Integer(n)
            } else {
                return Err("모르는 수식 값이다.".into());
            }
        }
        _ => return Err("셀 값의 형식이 틀렸다.".into()),
    })
}

fn write_value(value: Value) -> Check<Json> {
    Ok(match value {
        Value::Empty => json!({"empty":true}),
        Value::Bool(b) => json!(b),
        Value::Integer(n) if n.unsigned_abs() > MAX_SAFE as u64 => json!({"integer":n.to_string()}),
        Value::Integer(n) => json!(n),
        Value::Float(n) => common::real(n)?,
        Value::Decimal(n) => json!({"decimal":n.to_string()}),
        Value::Text(text) => json!(text.as_ref()),
        Value::Error(ErrorCode::Custom(_)) => return Err("모르는 수식 오류 코드다.".into()),
        Value::Error(code) => json!({"error":code.as_str()}),
    })
}

fn make_sheet(data: &Json) -> Check<Sheet> {
    fields(data, &["columns", "rows"], &[])?;
    let columns = keys(&data["columns"], "key")?;
    let rows = keys(&data["rows"], "id")?;
    let mut sheet = Sheet::default();
    for (key, column) in columns.iter().zip(array(&data["columns"])?) {
        fields(column, &["key", "title"], &["numeric"])?;
        sheet.set_column(key, string(&column["title"])?, numeric(column)?);
    }
    let mut names = columns.clone();
    names.push("id");
    for (id, row) in rows.iter().zip(array(&data["rows"])?) {
        fields(row, &names, &[])?;
        sheet.add_row(id);
        for key in &columns {
            sheet.set_value(id, key, read_value(&row[*key])?);
        }
    }
    Ok(sheet)
}

fn execute(action: &str, data: &Json, input: &Json, expected: &mut Json) -> Check<Json> {
    if action != "calculate" {
        return Err("지원하지 않는 작업이다.".into());
    }
    let mut sheet = make_sheet(data)?;
    fields(input, &["formulas", "cells"], &[])?;
    let formulas = array(&input["formulas"])?;
    let cells = array(&input["cells"])?;
    if cells.is_empty() {
        return Err("확인할 셀이 필요하다.".into());
    }
    for target in formulas {
        fields(target, &["column", "formula"], &["row"])?;
        string(&target["formula"])?;
    }
    for target in cells {
        fields(target, &["row", "column"], &[])?;
    }
    for target in formulas.iter().chain(cells) {
        if sheet.column(string(&target["column"])?).is_none()
            || target
                .get("row")
                .map(string)
                .transpose()?
                .is_some_and(|row| sheet.row(row).is_none())
        {
            return Err("없는 행이나 열을 지정했다.".into());
        }
    }
    // 엔진의 십진수는 끝의 0을 없앤다. 기대값도 같은 정확한 십진수로 읽는다.
    if let Some(result) = expected.get_mut("result") {
        for cell in result.as_array_mut().ok_or("셀 배열이 필요하다.")? {
            fields(cell, &["row", "column", "value"], &[])?;
            cell["value"] = write_value(read_value(&cell["value"])?)?;
        }
    }
    for target in formulas {
        let column = string(&target["column"])?;
        let text = string(&target["formula"])?;
        let applied = if let Some(row) = target.get("row") {
            sheet.set_formula(string(row)?, column, text, None)
        } else {
            sheet.set_column_formula(column, Some(text))
        };
        if let Err(error) = applied {
            let mut path = json!({"column":column});
            if let Some(row) = target.get("row") {
                path["row"] = row.clone();
            }
            let mut issue = problem(&error.kind);
            issue["path"] = path;
            issue["start"] = json!(error.span.start);
            issue["end"] = json!(error.span.end);
            return Ok(json!({"error":issue}));
        }
    }
    sheet.recalculate();
    let mut result = Vec::new();
    for target in cells {
        let mut cell = target.clone();
        let value = sheet
            .value(string(&target["row"])?, string(&target["column"])?)
            .ok_or("셀을 찾을 수 없다.")?;
        cell["value"] = write_value(value)?;
        result.push(cell);
    }
    Ok(json!({"result":result}))
}
