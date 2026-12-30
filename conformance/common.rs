//! 정답표를 읽고 답을 통째로 견준다.
use serde::de::{DeserializeSeed, Error, MapAccess, SeqAccess, Visitor};
use serde_json::Value as Json;
use std::{collections::HashSet, fmt, fs, path::Path};

pub type Check<T> = Result<T, Box<dyn std::error::Error>>;
pub const MAX_SAFE: i64 = 9_007_199_254_740_991;

// 객체를 만든 뒤에는 덮어쓴 속성을 찾을 수 없으므로 읽으면서 검사한다.
#[derive(Clone, Copy)]
struct Reader;

impl<'de> DeserializeSeed<'de> for Reader {
    type Value = Json;
    fn deserialize<D: serde::Deserializer<'de>>(self, d: D) -> Result<Json, D::Error> {
        d.deserialize_any(self)
    }
}

impl<'de> Visitor<'de> for Reader {
    type Value = Json;
    fn expecting(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("정답표의 JSON 값")
    }
    fn visit_map<M: MapAccess<'de>>(self, mut map: M) -> Result<Json, M::Error> {
        let mut object = serde_json::Map::new();
        while let Some(key) = map.next_key::<String>()? {
            if object.contains_key(&key) {
                return Err(M::Error::custom(format!("중복 속성 {key}")));
            }
            object.insert(key, map.next_value_seed(self)?);
        }
        Ok(Json::Object(object))
    }
    fn visit_seq<S: SeqAccess<'de>>(self, mut seq: S) -> Result<Json, S::Error> {
        let mut items = Vec::new();
        while let Some(item) = seq.next_element_seed(self)? {
            items.push(item);
        }
        Ok(Json::Array(items))
    }
    fn visit_unit<E: Error>(self) -> Result<Json, E> {
        Ok(Json::Null)
    }
    fn visit_bool<E: Error>(self, value: bool) -> Result<Json, E> {
        Ok(value.into())
    }
    fn visit_str<E: Error>(self, value: &str) -> Result<Json, E> {
        Ok(value.into())
    }
    fn visit_i64<E: Error>(self, value: i64) -> Result<Json, E> {
        if value.unsigned_abs() > MAX_SAFE as u64 {
            return Err(E::custom("안전한 정수 범위를 넘었다."));
        }
        Ok(value.into())
    }
    fn visit_u64<E: Error>(self, value: u64) -> Result<Json, E> {
        self.visit_i64(i64::try_from(value).map_err(E::custom)?)
    }
    fn visit_f64<E: Error>(self, value: f64) -> Result<Json, E> {
        if value.abs() > MAX_SAFE as f64 {
            return Err(E::custom("안전한 수 범위를 넘었다."));
        }
        Ok(value.into())
    }
}

pub fn fields(value: &Json, required: &[&str], optional: &[&str]) -> Check<()> {
    let object = value.as_object().ok_or("객체가 필요하다.")?;
    for key in object.keys() {
        if !required.contains(&key.as_str()) && !optional.contains(&key.as_str()) {
            return Err(format!("모르는 속성 {key}").into());
        }
    }
    for key in required {
        if !object.contains_key(*key) {
            return Err(format!("빠진 속성 {key}").into());
        }
    }
    Ok(())
}

pub fn array(value: &Json) -> Check<&[Json]> {
    value
        .as_array()
        .map(Vec::as_slice)
        .ok_or_else(|| "배열이 필요하다.".into())
}

pub fn string(value: &Json) -> Check<&str> {
    value.as_str().ok_or_else(|| "문자열이 필요하다.".into())
}

#[allow(dead_code)] // 파일 읽기에는 행과 열의 키가 없다.
pub fn keys<'a>(items: &'a Json, key: &str) -> Check<Vec<&'a str>> {
    let mut seen = HashSet::new();
    let mut keys = Vec::new();
    for item in array(items)? {
        let name = string(&item[key])?;
        if (key == "key" && name == "id") || !seen.insert(name) {
            return Err(format!("예약하거나 중복된 키 {name}").into());
        }
        keys.push(name);
    }
    Ok(keys)
}

#[allow(dead_code)] // 조회에는 정수를 지정하는 속성이 없다.
pub fn integer(value: &Json) -> Check<i64> {
    let number = value.as_f64().ok_or("수가 필요하다.")?;
    if number.fract() != 0.0 {
        return Err("정수가 필요하다.".into());
    }
    // 읽을 때 이미 안전 범위를 확인했다.
    Ok(number as i64)
}

#[allow(dead_code)] // 조회에서는 큰 실수를 쓰지 않는다.
pub fn large_float(value: &Json) -> Check<f64> {
    fields(value, &["float"], &[])?;
    let text = string(&value["float"])?;
    let number = text
        .parse::<serde_json::Number>()?
        .as_f64()
        .ok_or("실수가 필요하다.")?;
    if text.trim() != text || !number.is_finite() || number.abs() <= MAX_SAFE as f64 {
        return Err("안전 범위를 넘는 유한한 실수를 JSON 수의 문법으로 적어야 한다.".into());
    }
    Ok(number)
}

#[allow(dead_code)] // 조회에서는 큰 실수를 쓰지 않는다.
pub fn real(number: f64) -> Check<Json> {
    if !number.is_finite() {
        return Err("유한한 수가 필요하다.".into());
    }
    if number.abs() > MAX_SAFE as f64 {
        Ok(serde_json::json!({"float": number.to_string()}))
    } else {
        Ok(number.into())
    }
}

fn equal(a: &Json, b: &Json) -> bool {
    match (a, b) {
        (Json::Number(x), Json::Number(y)) => x.as_f64() == y.as_f64(),
        (Json::Array(x), Json::Array(y)) => {
            x.len() == y.len() && x.iter().zip(y).all(|(u, v)| equal(u, v))
        }
        (Json::Object(x), Json::Object(y)) => {
            x.len() == y.len() && x.iter().all(|(k, v)| y.get(k).is_some_and(|w| equal(v, w)))
        }
        _ => a == b,
    }
}

type Execute = fn(&Json, &Json, &mut Json) -> Check<Json>;

fn check(data: &Json, case: &Json, action: &str, execute: Execute) -> Check<()> {
    fields(case, &["name", "input", "action", "expect"], &[])?;
    if case["action"] != action {
        return Err("지원하지 않는 작업이다.".into());
    }
    let mut expected = case["expect"].clone();
    let actual = execute(data, &case["input"], &mut expected)?;
    if !equal(&actual, &expected) {
        return Err(format!("기대값 {expected}, 실제 값 {actual}").into());
    }
    Ok(())
}

fn run_file(path: &Path, action: &str, execute: Execute, failures: &mut Vec<String>) -> Check<()> {
    let bytes = fs::read(path)?;
    let mut reader = serde_json::Deserializer::from_slice(&bytes);
    let file = Reader.deserialize(&mut reader)?;
    reader.end()?;
    fields(&file, &["version", "description", "data", "cases"], &[])?;
    if file["version"].as_f64() != Some(1.0) {
        return Err("지원하지 않는 판이다.".into());
    }
    string(&file["description"])?;
    let cases = array(&file["cases"])?;
    if cases.is_empty() {
        return Err("사례가 없다.".into());
    }
    for (index, case) in cases.iter().enumerate() {
        let name = case["name"].as_str().unwrap_or("").trim();
        if name.is_empty() {
            failures.push(format!("{} [{index}] 이름이 없다.", path.display()));
        } else if let Err(error) = check(&file["data"], case, action, execute) {
            failures.push(format!("{} [{index}] {name}: {error}", path.display()));
        }
    }
    Ok(())
}

pub fn run(root: &str, engine: &str, action: &str, execute: Execute) -> Check<()> {
    let dir = Path::new(root).join("../../conformance").join(engine);
    let mut paths = fs::read_dir(dir)?
        .map(|entry| entry.map(|item| item.path()))
        .collect::<Result<Vec<_>, _>>()?;
    paths.retain(|path| path.extension().is_some_and(|ext| ext == "json"));
    paths.sort();
    if paths.is_empty() {
        return Err("정답표가 없다.".into());
    }
    let mut failures = Vec::new();
    for path in paths {
        if let Err(error) = run_file(&path, action, execute, &mut failures) {
            failures.push(format!("{}: {error}", path.display()));
        }
    }
    if failures.is_empty() {
        Ok(())
    } else {
        Err(failures.join("\n").into())
    }
}
