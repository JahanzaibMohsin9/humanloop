use cosmwasm_schema::cw_serde;
use cosmwasm_std::{
    from_json, to_json_vec, Binary, ContractResult, CustomQuery, QuerierWrapper, QueryRequest,
    SystemResult,
};
use serde::Deserialize;

use crate::GateError;

/// Whitelisted Stargate query path for ME ID lookups by address.
pub const DID_QUERY_PATH: &str = "/metaearth.did.Query/Did";

/// wasmd redacts module errors to `codespace: <space>, code: <n>`.
/// x/did code 111 means "no DID for this address".
pub const DID_NOT_FOUND: &str = "codespace: did, code: 111";

/// `metaearth.did.KycLevel`. On the testnet faucet, "Real-Person
/// Verification" issues `One` and "Advanced Verification" issues `Two`.
#[cw_serde]
#[derive(Copy, Eq, PartialOrd, Ord)]
pub enum KycLevel {
    None,
    One,
    Two,
    Three,
    Four,
    Five,
}

impl KycLevel {
    pub fn as_u8(self) -> u8 {
        match self {
            KycLevel::None => 0,
            KycLevel::One => 1,
            KycLevel::Two => 2,
            KycLevel::Three => 3,
            KycLevel::Four => 4,
            KycLevel::Five => 5,
        }
    }

    pub fn from_u8(n: u8) -> Option<Self> {
        Some(match n {
            0 => KycLevel::None,
            1 => KycLevel::One,
            2 => KycLevel::Two,
            3 => KycLevel::Three,
            4 => KycLevel::Four,
            5 => KycLevel::Five,
            _ => return None,
        })
    }

    fn from_name(s: &str) -> Option<Self> {
        Some(match s {
            "KYC_LEVEL_NONE" => KycLevel::None,
            "KYC_LEVEL_ONE" => KycLevel::One,
            "KYC_LEVEL_TWO" => KycLevel::Two,
            "KYC_LEVEL_THREE" => KycLevel::Three,
            "KYC_LEVEL_FOUR" => KycLevel::Four,
            "KYC_LEVEL_FIVE" => KycLevel::Five,
            _ => return None,
        })
    }
}

/// `metaearth.did.DidStatus`.
#[cw_serde]
#[derive(Copy, Eq)]
pub enum DidStatus {
    Inactive,
    Active,
}

/// A decoded `metaearth.did.DidInfo`. `pubkey` is deliberately not exposed:
/// it is issuer-supplied, not bound to the address, and many faucet DIDs share
/// one placeholder key.
#[cw_serde]
pub struct DidRecord {
    pub did: String,
    /// The DID's **canonical** address. May differ from the queried address
    /// if the person re-did KYC with a new wallet (stale mapping).
    pub address: String,
    pub status: DidStatus,
    pub kyc_level: KycLevel,
    pub sub_account: String,
}

/// Looks up the ME ID for `address`.
///
/// * `Ok(Some(record))`: a DID record exists (it may still be inactive, stale
///   or below your floor, so use [`require_human`] for gating).
/// * `Ok(None)`: no ME ID (x/did code 111).
/// * `Err(_)`: any other failure. Callers must fail closed.
pub fn query_did<C: CustomQuery>(
    querier: &QuerierWrapper<C>,
    address: &str,
) -> Result<Option<DidRecord>, GateError> {
    let request: QueryRequest<C> = QueryRequest::Stargate {
        path: DID_QUERY_PATH.to_string(),
        data: encode_query_did(address),
    };
    let raw = to_json_vec(&request)?;
    match querier.raw_query(&raw) {
        SystemResult::Err(err) => Err(GateError::QueryFailed(err.to_string())),
        SystemResult::Ok(ContractResult::Err(msg)) => {
            if msg.trim_end().ends_with(DID_NOT_FOUND) {
                Ok(None)
            } else {
                Err(GateError::QueryFailed(msg))
            }
        }
        SystemResult::Ok(ContractResult::Ok(bin)) => parse_did_response(&bin),
    }
}

/// Gate for joining: the address must hold an **ACTIVE** ME ID at **level ≥
/// `min_level`** and be that DID's **canonical** address.
pub fn require_human<C: CustomQuery>(
    querier: &QuerierWrapper<C>,
    address: &str,
    min_level: KycLevel,
) -> Result<DidRecord, GateError> {
    let record = require_active_canonical(querier, address)?;
    if record.kyc_level < min_level {
        return Err(GateError::KycTooLow {
            have: record.kyc_level.as_u8(),
            need: min_level.as_u8(),
        });
    }
    Ok(record)
}

/// Like [`require_human`] without the level check (used for payouts, which
/// must not depend on a level that could change mid-campaign).
pub fn require_active_canonical<C: CustomQuery>(
    querier: &QuerierWrapper<C>,
    address: &str,
) -> Result<DidRecord, GateError> {
    let record = query_did(querier, address)?.ok_or_else(|| GateError::NotVerified {
        address: address.to_string(),
    })?;
    if record.status != DidStatus::Active {
        return Err(GateError::Inactive { did: record.did });
    }
    if record.address != address {
        return Err(GateError::StaleAddress {
            did: record.did,
            address: address.to_string(),
            canonical: record.address,
        });
    }
    Ok(record)
}

/// Protobuf encoding of `metaearth.did.QueryDid { string address = 1; }`.
pub(crate) fn encode_query_did(address: &str) -> Binary {
    let bytes = address.as_bytes();
    let mut out = Vec::with_capacity(bytes.len() + 6);
    out.push(0x0a); // field 1, wire type 2 (length-delimited)
    let mut len = bytes.len();
    loop {
        let byte = (len & 0x7f) as u8;
        len >>= 7;
        if len == 0 {
            out.push(byte);
            break;
        }
        out.push(byte | 0x80);
    }
    out.extend_from_slice(bytes);
    Binary::from(out)
}

// ── JSON decoding ───────────────────────────────────────────────────────────
// wasmd returns whitelisted Stargate responses as proto-JSON (OrigName, string
// enums). Defaults may be omitted, and gogoproto custom enum names carry
// trailing spaces in me-hub, so names are trimmed and numbers are accepted.

#[derive(Deserialize)]
struct RawResponse {
    info: RawInfo,
}

#[derive(Deserialize)]
struct RawInfo {
    #[serde(default)]
    did: String,
    #[serde(default)]
    address: String,
    #[serde(default)]
    status: Option<RawEnum>,
    #[serde(default, rename = "kycLevel")]
    kyc_level: Option<RawEnum>,
    #[serde(default)]
    sub_account: String,
}

/// A proto enum as either its name or its number.
///
/// Hand-written on purpose: wasmd rejects any float instruction at upload
/// ("Float operator detected"). `#[serde(untagged)]`, and any visitor that
/// falls back to serde's default `visit_*` methods, reach
/// `invalid_type(Unexpected::..)`, whose `Display` formats floats. Every method
/// `deserialize_any` can call is therefore overridden with a static error.
enum RawEnum {
    Num(u8),
    Name(String),
}

impl<'de> Deserialize<'de> for RawEnum {
    fn deserialize<D: serde::Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        struct V;
        impl<'de> serde::de::Visitor<'de> for V {
            type Value = RawEnum;
            fn expecting(&self, f: &mut core::fmt::Formatter) -> core::fmt::Result {
                f.write_str("an enum name or number")
            }
            fn visit_u64<E: serde::de::Error>(self, v: u64) -> Result<RawEnum, E> {
                u8::try_from(v)
                    .map(RawEnum::Num)
                    .map_err(|_| E::custom("enum number out of range"))
            }
            fn visit_i64<E: serde::de::Error>(self, _: i64) -> Result<RawEnum, E> {
                Err(E::custom("negative enum number"))
            }
            fn visit_str<E: serde::de::Error>(self, v: &str) -> Result<RawEnum, E> {
                Ok(RawEnum::Name(v.to_string()))
            }
            fn visit_bool<E: serde::de::Error>(self, _: bool) -> Result<RawEnum, E> {
                Err(E::custom(NOT_ENUM))
            }
            fn visit_unit<E: serde::de::Error>(self) -> Result<RawEnum, E> {
                Err(E::custom(NOT_ENUM))
            }
            fn visit_none<E: serde::de::Error>(self) -> Result<RawEnum, E> {
                Err(E::custom(NOT_ENUM))
            }
            fn visit_seq<A: serde::de::SeqAccess<'de>>(self, _: A) -> Result<RawEnum, A::Error> {
                Err(serde::de::Error::custom(NOT_ENUM))
            }
            fn visit_map<A: serde::de::MapAccess<'de>>(self, _: A) -> Result<RawEnum, A::Error> {
                Err(serde::de::Error::custom(NOT_ENUM))
            }
        }
        const NOT_ENUM: &str = "expected an enum name or number";
        d.deserialize_any(V)
    }
}

pub(crate) fn parse_did_response(bin: &[u8]) -> Result<Option<DidRecord>, GateError> {
    let raw: RawResponse = from_json(bin)?;
    let info = raw.info;
    if info.did.is_empty() || info.address.is_empty() {
        return Ok(None);
    }

    let status = match &info.status {
        None => DidStatus::Inactive,
        Some(RawEnum::Num(0)) => DidStatus::Inactive,
        Some(RawEnum::Num(1)) => DidStatus::Active,
        Some(RawEnum::Name(s)) if s.trim() == "DID_STATUS_INACTIVE" => DidStatus::Inactive,
        Some(RawEnum::Name(s)) if s.trim() == "DID_STATUS_ACTIVE" => DidStatus::Active,
        Some(other) => return Err(unknown("status", other)),
    };

    let kyc_level = match &info.kyc_level {
        None => KycLevel::None,
        Some(RawEnum::Num(n)) => {
            KycLevel::from_u8(*n).ok_or_else(|| unknown("kycLevel", &RawEnum::Num(*n)))?
        }
        Some(RawEnum::Name(s)) => KycLevel::from_name(s.trim())
            .ok_or_else(|| unknown("kycLevel", &RawEnum::Name(s.clone())))?,
    };

    Ok(Some(DidRecord {
        did: info.did,
        address: info.address,
        status,
        kyc_level,
        sub_account: info.sub_account,
    }))
}

fn unknown(field: &str, value: &RawEnum) -> GateError {
    GateError::UnknownEnum {
        field: field.to_string(),
        value: match value {
            RawEnum::Num(n) => n.to_string(),
            RawEnum::Name(s) => s.clone(),
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Verbatim response for a faucet-issued DID (LCD, 2026-11-20). The
    /// Stargate path uses the same proto-JSON marshaller.
    const LIVE: &str = r#"{"info":{"did":"2611136395150","address":"me1hwag486ykndxf0er3e9g2yrszkyqcpj00zracl","pubkey":"{\"@type\":\"/cosmos.crypto.secp256k1.PubKey\",\"key\":\"Ailp9DM5SFsgZ+AJES0nD5dfO+tNHibjihSi1FjKFlYV\"}","status":"DID_STATUS_ACTIVE","regionId":"me_earth","kycLevel":"KYC_LEVEL_ONE","sub_account":""}}"#;

    #[test]
    fn parses_live_response() {
        let r = parse_did_response(LIVE.as_bytes()).unwrap().unwrap();
        assert_eq!(r.did, "2611136395150");
        assert_eq!(r.address, "me1hwag486ykndxf0er3e9g2yrszkyqcpj00zracl");
        assert_eq!(r.status, DidStatus::Active);
        assert_eq!(r.kyc_level, KycLevel::One);
    }

    #[test]
    fn accepts_numeric_and_padded_enums_and_missing_defaults() {
        let numeric = r#"{"info":{"did":"1","address":"me1x","status":1,"kycLevel":2}}"#;
        let r = parse_did_response(numeric.as_bytes()).unwrap().unwrap();
        assert_eq!((r.status, r.kyc_level), (DidStatus::Active, KycLevel::Two));

        let padded = r#"{"info":{"did":"1","address":"me1x","status":"DID_STATUS_ACTIVE","kycLevel":"KYC_LEVEL_ONE "}}"#;
        let r = parse_did_response(padded.as_bytes()).unwrap().unwrap();
        assert_eq!(r.kyc_level, KycLevel::One);

        let defaults = r#"{"info":{"did":"1","address":"me1x"}}"#;
        let r = parse_did_response(defaults.as_bytes()).unwrap().unwrap();
        assert_eq!((r.status, r.kyc_level), (DidStatus::Inactive, KycLevel::None));
    }

    #[test]
    fn unknown_enum_fails_closed() {
        let bad = r#"{"info":{"did":"1","address":"me1x","status":"DID_STATUS_ACTIVE","kycLevel":"KYC_LEVEL_NINE"}}"#;
        assert!(matches!(
            parse_did_response(bad.as_bytes()),
            Err(GateError::UnknownEnum { .. })
        ));
    }

    #[test]
    fn empty_info_is_not_found() {
        let empty = r#"{"info":{"did":"","address":""}}"#;
        assert_eq!(parse_did_response(empty.as_bytes()).unwrap(), None);
    }

    #[test]
    fn encodes_query_did_protobuf() {
        let addr = "me1hwag486ykndxf0er3e9g2yrszkyqcpj00zracl"; // 41 bytes
        let enc = encode_query_did(addr);
        assert_eq!(enc[0], 0x0a);
        assert_eq!(enc[1], 41);
        assert_eq!(&enc[2..], addr.as_bytes());

        let long = "a".repeat(200); // needs a 2-byte varint
        let enc = encode_query_did(&long);
        assert_eq!(&enc[..3], &[0x0a, 0xc8, 0x01]);
    }

    #[test]
    fn level_ordering() {
        assert!(KycLevel::One < KycLevel::Two);
        assert_eq!(KycLevel::from_u8(2), Some(KycLevel::Two));
        assert_eq!(KycLevel::from_u8(9), None);
    }
}
