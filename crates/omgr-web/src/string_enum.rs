//! 이름만 있는 열거형은 문자열로만 읽는다. 객체로 감싼 이름은 받지 않는다.

pub(crate) struct Name(pub(crate) String);

impl<'de> serde::Deserialize<'de> for Name {
    fn deserialize<D: serde::Deserializer<'de>>(input: D) -> Result<Self, D::Error> {
        String::deserialize(input)
            .map(Self)
            .map_err(|_| serde::de::Error::custom("이름은 문자열로 적습니다"))
    }
}

macro_rules! string_enum {
    (
        $(#[$attr:meta])*
        $vis:vis enum $ty:ident {
            $($(#[$variant:meta])* $item:ident => $name:literal,)+
        }
    ) => {
        $(#[$attr])*
        #[serde(try_from = "crate::string_enum::Name")]
        $vis enum $ty {
            $($(#[$variant])* #[serde(rename = $name)] $item,)+
        }

        impl TryFrom<$crate::string_enum::Name> for $ty {
            type Error = &'static str;

            fn try_from(name: $crate::string_enum::Name) -> Result<Self, &'static str> {
                match name.0.as_str() {
                    $($name => Ok(Self::$item),)+
                    _ => Err("알 수 없는 이름입니다"),
                }
            }
        }
    };
}

macro_rules! check_names {
    ($($ty:ident => $name:literal),+ $(,)?) => {
        #[cfg(test)]
        #[test]
        fn 이름은_문자열로만_읽는다() {
            $(
                assert!(serde_json::from_value::<$ty>(serde_json::json!($name)).is_ok());
                for value in [serde_json::json!(null), serde_json::json!([])] {
                    assert!(serde_json::from_value::<$ty>(serde_json::json!({ ($name): value })).is_err());
                }
            )+
        }
    };
}
