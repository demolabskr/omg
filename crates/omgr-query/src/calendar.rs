//! 날짜와 시각의 묶음. 달력만 쓰고 시간대 자료는 쓰지 않는다.

use std::borrow::Cow;

use serde::{Deserialize, Serialize};

use crate::matcher::stored_date;

string_enum! {
    #[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, Serialize)]
    pub enum Unit {
        Year => "year",
        Half => "half",
        Quarter => "quarter",
        Month => "month",
        Week => "week",
        Day => "day",
        /// 월요일이 1이고 일요일이 7이다.
        Weekday => "weekday",
        /// 하루 가운데의 시. 0부터 23까지다.
        Hour => "hour",
        /// 시작하는 달이 든 해로 적는 회계연도.
        Fiscal => "fiscal",
    }
}

check_names!(Unit => "year");

#[derive(Clone, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Calendar {
    /// 한 주를 시작하는 요일. 월요일이 1이다.
    pub week_start: u8,
    /// 회계연도를 시작하는 달과 날.
    pub fiscal_month: u8,
    pub fiscal_day: u8,
    /// 시간대가 적힌 값을 옮길 곳: `(시작하는 때, 협정 세계시보다 앞선 분)`. 때는 1970년부터 센 분이다.
    /// 서머타임처럼 차이가 바뀌는 곳은 바뀔 때마다 하나씩 적는다. 비어 있으면 적힌 시각을 그대로 쓴다.
    pub offsets: Vec<(i64, i32)>,
    /// 이 해부터 28년 동안의 시차를 첫날의 요일과 윤년 여부가 같은 해에 되풀이한다.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub repeat_from: Option<i32>,
}

impl Default for Calendar {
    fn default() -> Self {
        Self {
            week_start: 1,
            fiscal_month: 1,
            fiscal_day: 1,
            offsets: Vec::new(),
            repeat_from: None,
        }
    }
}

const DAY: i64 = 24 * 60;

/// 날짜 열의 밀리초를 시간대가 적힌 원문과 같은 꼴로 만든다.
pub(crate) fn timestamp(value: f64) -> Option<String> {
    let millis = value.trunc();
    if !(-62_167_219_200_000.0..=253_402_300_799_999.0).contains(&millis) {
        return None;
    }
    let millis = millis as i64;
    let date = written(millis.div_euclid(DAY * 60_000));
    let time = millis.rem_euclid(DAY * 60_000);
    let hour = time / 3_600_000;
    let minute = time / 60_000 % 60;
    let second = time / 1000 % 60;
    let fraction = time % 1000;
    Some(format!(
        "{date}T{hour:02}:{minute:02}:{second:02}.{fraction:03}Z"
    ))
}

fn start(year: i64) -> i64 {
    days(year, 1, 1) * DAY
}

fn shape(year: i64) -> (i64, i64) {
    let first = days(year, 1, 1);
    (weekday(first), days(year + 1, 1, 1) - first)
}

impl Calendar {
    pub(crate) fn is_valid(&self) -> bool {
        (1..=7).contains(&self.week_start)
            && (1..=12).contains(&self.fiscal_month)
            && (1..=28).contains(&self.fiscal_day)
            && self
                .offsets
                .iter()
                .all(|(_, offset)| (-1440..=1440).contains(offset))
            && self.offsets.windows(2).all(|pair| pair[0].0 < pair[1].0)
            && self.repeat_from.is_none_or(|year| {
                let first = i64::from(year);
                (0..=9972).contains(&year)
                    && (first..first + 28).all(|y| y % 100 != 0 || y % 400 == 0)
                    && self
                        .offsets
                        .last()
                        .is_some_and(|&(at, _)| at < start(first + 28))
            })
    }

    /// 그 값이 든 묶음의 표기와 순서. 읽을 수 없으면 `None`이다.
    pub(crate) fn part(&self, text: &str, unit: Unit) -> Option<(String, i64)> {
        let (serial, hour) = self.read(text)?;
        let (year, month, day) = civil(serial);
        let numbered = |name: &str, size: i64| {
            let part = (month - 1) / size;
            (
                format!("{year:04}-{name}{}", part + 1),
                year * (12 / size) + part,
            )
        };
        Some(match unit {
            Unit::Year => (format!("{year:04}"), year),
            Unit::Half => numbered("H", 6),
            Unit::Quarter => numbered("Q", 3),
            Unit::Month => (format!("{year:04}-{month:02}"), year * 12 + month),
            Unit::Week => {
                let start = serial - (weekday(serial) - i64::from(self.week_start)).rem_euclid(7);
                let start = start.max(days(0, 1, 1));
                (written(start), start)
            }
            Unit::Day => (written(serial), serial),
            Unit::Weekday => {
                let day = weekday(serial);
                let place = (day - i64::from(self.week_start)).rem_euclid(7);
                (day.to_string(), place)
            }
            Unit::Hour => {
                let hour = hour?;
                (format!("{hour:02}"), hour)
            }
            Unit::Fiscal => {
                let start = (i64::from(self.fiscal_month), i64::from(self.fiscal_day));
                let year = (year - i64::from((month, day) < start)).max(0);
                (format!("{year:04}"), year)
            }
        })
    }

    /// 시간대가 적힌 값을 옮긴 날짜(`YYYY-MM-DD`). 시각을 읽을 수 없으면 적힌 날짜를 쓴다.
    pub(crate) fn date<'a>(&self, text: &'a str) -> Option<Cow<'a, str>> {
        let date = stored_date(text)?;
        if text.len() == date.len() {
            return Some(Cow::Borrowed(date));
        }
        Some(
            self.read(text)
                .map_or(Cow::Borrowed(date), |(days, _)| Cow::Owned(written(days))),
        )
    }

    /// 그때의 차이. 적힌 첫 때보다 앞이면 첫 차이를 쓴다.
    fn offset(&self, minutes: i64) -> Option<i64> {
        let minutes = self.repeated(minutes);
        let after = self.offsets.partition_point(|(from, _)| *from <= minutes);
        self.offsets
            .get(after.saturating_sub(1))
            .map(|(_, offset)| i64::from(*offset))
    }

    fn repeated(&self, minutes: i64) -> i64 {
        let Some(first) = self.repeat_from.map(i64::from) else {
            return minutes;
        };
        if minutes < start(first + 28) {
            return minutes;
        }
        // 원래 시차를 빼면 세계시는 10000년 첫날까지 갈 수 있다.
        let (year, _, _) = civil(minutes.div_euclid(DAY));
        let target = shape(year);
        match (first..first + 28).find(|&candidate| shape(candidate) == target) {
            Some(same) => minutes - start(year) + start(same),
            None => minutes,
        }
    }

    /// 1970-01-01부터 센 날과 시. 시각이 적혀 있지 않으면 시가 없다.
    fn read(&self, text: &str) -> Option<(i64, Option<i64>)> {
        let date = stored_date(text)?;
        let mut parts = date.split('-').map(|part| part.parse::<i64>().ok());
        let day = days(parts.next()??, parts.next()??, parts.next()??);
        let rest = &text[date.len()..];
        let Some((hour, minute, zone)) = clock(rest) else {
            return Some((day, None));
        };
        let written = day * DAY + hour * 60 + minute;
        let minutes = zone
            .and_then(|zone| Some(written - zone + self.offset(written - zone)?))
            .unwrap_or(written)
            .clamp(days(0, 1, 1) * DAY, (days(9999, 12, 31) + 1) * DAY - 1);
        Some((
            minutes.div_euclid(DAY),
            Some(minutes.rem_euclid(DAY).div_euclid(60)),
        ))
    }
}

fn clock(rest: &str) -> Option<(i64, i64, Option<i64>)> {
    let time = rest.strip_prefix(['T', ' '])?;
    let (hour, minute) = (two(time, 0)?, two(time, 3)?);
    if hour > 23 || minute > 59 || time.as_bytes().get(2) != Some(&b':') {
        return None;
    }
    Some((hour, minute, zone(time.get(5..)?)?))
}

fn two(text: &str, at: usize) -> Option<i64> {
    let part = text.get(at..at + 2)?;
    part.bytes()
        .all(|byte| byte.is_ascii_digit())
        .then(|| part.parse().ok())?
}

/// 분 뒤에 적힌 초와 시간대. 시간대가 없으면 `Some(None)`, 읽을 수 없으면 `None`이다.
fn zone(rest: &str) -> Option<Option<i64>> {
    let mut rest = rest;
    if let Some(seconds) = rest.strip_prefix(':') {
        if two(seconds, 0)? > 59 {
            return None;
        }
        rest = seconds.get(2..)?;
        if let Some(fraction) = rest.strip_prefix('.') {
            rest = fraction.trim_start_matches(|letter: char| letter.is_ascii_digit());
            if rest.len() == fraction.len() {
                return None;
            }
        }
    }
    let sign = match rest.as_bytes().first() {
        None => return Some(None),
        Some(b'Z' | b'z') if rest.len() == 1 => return Some(Some(0)),
        Some(b'+') => 1,
        Some(b'-') => -1,
        _ => return None,
    };
    let hours = two(rest, 1)?;
    let minutes = match rest.get(3..)? {
        "" => 0,
        tail if tail.len() == 2 => two(tail, 0)?,
        tail if tail.len() == 3 && tail.starts_with(':') => two(tail, 1)?,
        _ => return None,
    };
    (hours <= 23 && minutes <= 59).then_some(Some(sign * (hours * 60 + minutes)))
}

/// 월요일이 1이다.
fn weekday(days: i64) -> i64 {
    (days + 3).rem_euclid(7) + 1
}

fn written(days: i64) -> String {
    let (year, month, day) = civil(days);
    format!("{year:04}-{month:02}-{day:02}")
}

/// 그레고리력의 날짜를 1970-01-01부터 센 날로 바꾼다. 3월을 한 해의 처음으로 두면 윤일이 끝에 온다.
fn days(year: i64, month: i64, day: i64) -> i64 {
    let year = if month <= 2 { year - 1 } else { year };
    let era = year.div_euclid(400);
    let of_era = year.rem_euclid(400);
    let of_year = (153 * ((month + 9) % 12) + 2) / 5 + day - 1;
    era * 146_097 + of_era * 365 + of_era / 4 - of_era / 100 + of_year - 719_468
}

fn civil(days: i64) -> (i64, i64, i64) {
    let shifted = days + 719_468;
    let era = shifted.div_euclid(146_097);
    let of_era = shifted.rem_euclid(146_097);
    let year = (of_era - of_era / 1_460 + of_era / 36_524 - of_era / 146_096) / 365;
    let of_year = of_era - (365 * year + year / 4 - year / 100);
    let part = (5 * of_year + 2) / 153;
    let day = of_year - (153 * part + 2) / 5 + 1;
    let month = if part < 10 { part + 3 } else { part - 9 };
    (year + era * 400 + i64::from(month <= 2), month, day)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn 첫날의_요일과_윤년이_같은_해를_고른다() -> Result<(), serde_json::Error> {
        let calendar = Calendar {
            repeat_from: Some(2000),
            offsets: vec![
                (0, 0),
                (start(2000), 180),
                (start(2001), 0),
                (start(2003), 120),
                (start(2004), 0),
                (start(2010), 60),
                (start(2011), 0),
                (start(2027), 60),
                (start(2028) - DAY, 0),
            ],
            ..Calendar::default()
        };
        assert_eq!(serde_json::to_value(&calendar)?["repeatFrom"], 2000);
        assert!(
            serde_json::to_value(Calendar::default())?
                .get("repeatFrom")
                .is_none()
        );
        assert!(calendar.is_valid());
        for (year, shift) in [
            (2000, 180),
            (2027, 60),
            (2028, 180),
            (2100, 60),
            (2200, 120),
            (2400, 180),
            (9999, 60),
            (10000, 180),
        ] {
            assert_eq!(calendar.offset(days(year, 1, 1) * DAY), Some(shift));
        }
        assert_eq!(calendar.offset(start(2028) - 1), Some(0));
        let text = "2100-01-03T23:30Z";
        for (unit, expected) in [
            (Unit::Day, "2100-01-04"),
            (Unit::Week, "2100-01-04"),
            (Unit::Hour, "00"),
            (Unit::Weekday, "1"),
        ] {
            assert_eq!(part(text, unit, &calendar).as_deref(), Some(expected));
        }
        assert_eq!(
            part("9999-12-31T23:59-01", Unit::Hour, &calendar).as_deref(),
            Some("23")
        );
        Ok(())
    }

    #[test]
    fn 되풀이할_해와_목록을_검사한다() {
        for (year, offsets, valid) in [
            (-1, vec![(0, 0)], false),
            (0, vec![(-2_000_000_000, 0)], true),
            (2073, vec![(0, 0)], false),
            (2100, vec![(0, 0)], false),
            (9972, vec![(0, 0)], true),
            (9973, vec![(0, 0)], false),
            (2000, vec![], false),
            (2000, vec![(days(2028, 1, 1) * DAY, 0)], false),
        ] {
            let calendar = Calendar {
                repeat_from: Some(year),
                offsets,
                ..Calendar::default()
            };
            assert_eq!(calendar.is_valid(), valid, "{year}");
        }
    }

    fn part(text: &str, unit: Unit, calendar: &Calendar) -> Option<String> {
        calendar.part(text, unit).map(|(name, _)| name)
    }

    #[test]
    fn 아홉_가지_단위의_경계() {
        let plain = Calendar::default();
        for (text, unit, wanted) in [
            ("2026-12-31", Unit::Year, "2026"),
            ("2027-01-01", Unit::Year, "2027"),
            ("2026-06-30", Unit::Half, "2026-H1"),
            ("2026-07-01", Unit::Half, "2026-H2"),
            ("2026-03-31", Unit::Quarter, "2026-Q1"),
            ("2026-04-01", Unit::Quarter, "2026-Q2"),
            ("2024-02-29", Unit::Month, "2024-02"),
            ("2026-12-27", Unit::Week, "2026-12-21"),
            ("2026-12-28", Unit::Week, "2026-12-28"),
            ("2027-01-03", Unit::Week, "2026-12-28"),
            ("2026-12-24T23:59:59", Unit::Day, "2026-12-24"),
            ("2026-12-24", Unit::Weekday, "4"),
            ("1969-12-31", Unit::Weekday, "3"),
            ("2026-12-24 09:05", Unit::Hour, "09"),
        ] {
            assert_eq!(part(text, unit, &plain).as_deref(), Some(wanted), "{text}");
        }
        assert_eq!(part("2026-12-24", Unit::Hour, &plain), None);
        assert_eq!(part("2026-02-30", Unit::Day, &plain), None);
        assert_eq!(part("어제", Unit::Day, &plain), None);
    }

    #[test]
    fn 주와_회계연도의_시작을_바꾼다() {
        let own = Calendar {
            week_start: 7,
            fiscal_month: 4,
            ..Calendar::default()
        };
        assert_eq!(
            part("2026-12-27", Unit::Week, &own).as_deref(),
            Some("2026-12-27")
        );
        assert_eq!(
            part("2026-03-31", Unit::Fiscal, &own).as_deref(),
            Some("2025")
        );
        assert_eq!(
            part("2026-04-01", Unit::Fiscal, &own).as_deref(),
            Some("2026")
        );
        let order = |text| own.part(text, Unit::Weekday).map(|(_, order)| order);
        assert_eq!(
            (order("2026-12-27"), order("2026-12-28")),
            (Some(0), Some(1))
        );
    }

    #[test]
    fn 시간대가_적힌_값만_옮긴다() {
        let seoul = Calendar {
            offsets: vec![(0, 540)],
            ..Calendar::default()
        };
        for (text, wanted) in [
            ("2026-12-31T15:00:00Z", "2027-01-01"),
            ("2026-12-31T14:59:59.999Z", "2026-12-31"),
            ("2026-12-31T23:30:00-05:00", "2027-01-01"),
            ("2026-12-31T23:30:00", "2026-12-31"),
        ] {
            assert_eq!(
                part(text, Unit::Day, &seoul).as_deref(),
                Some(wanted),
                "{text}"
            );
        }
        assert_eq!(
            part("2026-12-31T15:00Z", Unit::Hour, &seoul).as_deref(),
            Some("00")
        );
    }

    #[test]
    fn 초와_시차를_읽으면_날짜_조건과_묶기에_같은_때를_쓴다() {
        let calendar = Calendar {
            offsets: vec![(0, 540)],
            ..Calendar::default()
        };
        for (time, day, hour) in [
            ("15:00", "01", "15"),
            ("15:00Z", "02", "00"),
            ("15:00z", "02", "00"),
            ("15:00:00Z", "02", "00"),
            ("15:00:59.9Z", "02", "00"),
            ("15:00:00.123456789+09:00", "01", "15"),
            ("15:00-0330", "02", "03"),
            ("15:00+09", "01", "15"),
            ("15:00:00", "01", "15"),
            ("15:00-00:00", "02", "00"),
            ("15:00+23:59", "01", "00"),
            ("15:00-23:59", "02", "23"),
        ] {
            let text = format!("2026-07-01T{time}");
            let date = format!("2026-07-{day}");
            assert_eq!(
                calendar.date(&text).as_deref(),
                Some(date.as_str()),
                "{time}"
            );
            assert_eq!(part(&text, Unit::Day, &calendar), Some(date), "{time}");
            assert_eq!(
                part(&text, Unit::Hour, &calendar).as_deref(),
                Some(hour),
                "{time}"
            );
        }
    }

    #[test]
    fn 시각을_읽지_못하면_적힌_날짜로_견주고_시만_비운다() {
        let calendar = Calendar {
            offsets: vec![(0, 540)],
            ..Calendar::default()
        };
        for time in [
            "15:00-99:99",
            "15:00-24:00",
            "15:00+24:00",
            "15:00+00:60",
            "15:00+09:",
            "15:00+0:0:00",
            "15:00+09:0",
            "15:00+090",
            "15:00+09:00:00",
            "15:00:99Z",
            "15:00:60Z",
            "15:001..:Z",
            "15:00:Z",
            "15:00:5Z",
            "15:00:00.Z",
            "15:00.5Z",
            "15:00::00Z",
            "23:30:99",
            "15:00:00.１Z",
            "15:00:０１Z",
        ] {
            let text = format!("2026-07-01T{time}");
            assert_eq!(
                calendar.date(&text).as_deref(),
                Some("2026-07-01"),
                "{time}"
            );
            assert_eq!(
                part(&text, Unit::Day, &calendar).as_deref(),
                Some("2026-07-01"),
                "{time}"
            );
            assert_eq!(calendar.part(&text, Unit::Hour), None, "{time}");
        }
    }

    #[test]
    fn 밀리초의_소수와_달력_양_끝을_읽는다() {
        for (value, text) in [
            (-62_167_219_200_000.5, "0000-01-01T00:00:00.000Z"),
            (-1.9, "1969-12-31T23:59:59.999Z"),
            (-0.9, "1970-01-01T00:00:00.000Z"),
            (253_402_300_799_999.5, "9999-12-31T23:59:59.999Z"),
        ] {
            assert_eq!(timestamp(value).as_deref(), Some(text));
        }
        for value in [
            -62_167_219_200_001.0,
            253_402_300_800_000.0,
            f64::NAN,
            f64::INFINITY,
        ] {
            assert_eq!(timestamp(value), None);
        }
    }

    #[test]
    fn 달력으로_옮긴_분을_첫_분과_마지막_분_사이로_고정한다() {
        for (offset, texts, date, hour, minute) in [
            (
                -300,
                [
                    "0000-01-01T05:00Z",
                    "0000-01-01T04:59Z",
                    "0000-01-01T00:00+23:00",
                ],
                "0000-01-01",
                "00",
                "00",
            ),
            (
                540,
                [
                    "9999-12-31T14:59Z",
                    "9999-12-31T15:00Z",
                    "9999-12-31T23:59-20:00",
                ],
                "9999-12-31",
                "23",
                "59",
            ),
        ] {
            let calendar = Calendar {
                offsets: vec![(0, offset)],
                ..Calendar::default()
            };
            for text in texts {
                assert_eq!(calendar.date(text).as_deref(), Some(date), "{text}");
                assert_eq!(
                    calendar.read(text),
                    calendar.read(&format!("{date}T{hour}:{minute}"))
                );
                for (unit, wanted) in [
                    (Unit::Day, date),
                    (Unit::Year, &date[..4]),
                    (Unit::Hour, hour),
                ] {
                    assert_eq!(
                        part(text, unit, &calendar).as_deref(),
                        Some(wanted),
                        "{text}"
                    );
                }
            }
        }
    }

    #[test]
    fn 서머타임이_바뀌는_때를_따른다() {
        // 뉴욕은 2026-03-08 07:00Z에 -300분에서 -240분이 된다.
        let turn = days(2026, 3, 8) * DAY + 7 * 60;
        let york = Calendar {
            offsets: vec![(0, -300), (turn, -240)],
            ..Calendar::default()
        };
        for (text, wanted) in [("2026-03-08T06:59Z", "01"), ("2026-03-08T07:00Z", "03")] {
            assert_eq!(part(text, Unit::Hour, &york).as_deref(), Some(wanted));
        }
    }

    #[test]
    fn 날짜와_센_날이_서로_바뀐다() {
        for day in (-800_000..800_000).step_by(97) {
            let (year, month, of_month) = civil(day);
            assert_eq!(days(year, month, of_month), day);
        }
    }

    #[test]
    fn 주와_회계연도의_시작은_첫날과_첫해보다_앞서지_않는다() {
        let calendar = Calendar {
            fiscal_month: 4,
            ..Calendar::default()
        };
        for text in ["0000-01-01", "0000-01-01T00:00Z", "0000-01-02"] {
            assert_eq!(
                calendar.part(text, Unit::Week),
                Some(("0000-01-01".into(), days(0, 1, 1)))
            );
            assert_eq!(calendar.part(text, Unit::Fiscal), Some(("0000".into(), 0)));
        }
        assert_eq!(
            calendar.part("0000-04-01", Unit::Fiscal),
            calendar.part("0000-01-01", Unit::Fiscal)
        );
        for unit in [
            Unit::Year,
            Unit::Half,
            Unit::Quarter,
            Unit::Month,
            Unit::Week,
            Unit::Day,
            Unit::Fiscal,
        ] {
            assert!(
                calendar
                    .part("9999-12-31", unit)
                    .is_some_and(|(name, _)| name.starts_with("9999"))
            );
        }
    }
}
