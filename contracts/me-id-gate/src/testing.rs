//! A querier that answers `/metaearth.did.Query/Did` the way ME testnet does,
//! for unit tests of contracts that use this crate. Enable with
//! `me-id-gate = { ..., features = ["testing"] }` in `[dev-dependencies]`.

use std::collections::BTreeMap;
use std::marker::PhantomData;

use cosmwasm_std::testing::{MockApi, MockQuerier, MockStorage};
use cosmwasm_std::{
    from_json, Binary, ContractResult, CustomQuery, Empty, OwnedDeps, Querier, QuerierResult,
    QueryRequest, SystemError, SystemResult,
};
use serde::de::DeserializeOwned;

use crate::{KycLevel, DID_NOT_FOUND, DID_QUERY_PATH};

#[derive(Clone, Debug)]
struct MockDid {
    did: String,
    canonical: String,
    active: bool,
    level: KycLevel,
}

pub struct MeIdMockQuerier<C: CustomQuery + DeserializeOwned = Empty> {
    pub base: MockQuerier<C>,
    by_address: BTreeMap<String, MockDid>,
    failure: Option<String>,
}

impl<C: CustomQuery + DeserializeOwned> Default for MeIdMockQuerier<C> {
    fn default() -> Self {
        Self {
            base: MockQuerier::new(&[]),
            by_address: BTreeMap::new(),
            failure: None,
        }
    }
}

impl<C: CustomQuery + DeserializeOwned> MeIdMockQuerier<C> {
    /// An ACTIVE DID whose canonical address is `address`.
    pub fn with_human(mut self, address: &str, did: &str, level: KycLevel) -> Self {
        self.set_did(address, did, address, level, true);
        self
    }

    /// Full control, including stale mappings (`address != canonical`) and
    /// inactive DIDs.
    pub fn set_did(
        &mut self,
        address: &str,
        did: &str,
        canonical: &str,
        level: KycLevel,
        active: bool,
    ) {
        self.by_address.insert(
            address.to_string(),
            MockDid {
                did: did.to_string(),
                canonical: canonical.to_string(),
                active,
                level,
            },
        );
    }

    /// Simulates re-KYC: the DID moves to `new_address`; `old_address` keeps a
    /// stale mapping that still reports ACTIVE (the real chain behaviour).
    pub fn rekyc(&mut self, old_address: &str, new_address: &str) {
        let mut d = self.by_address[old_address].clone();
        d.canonical = new_address.to_string();
        self.by_address.insert(old_address.to_string(), d.clone());
        self.by_address.insert(new_address.to_string(), d);
    }

    pub fn remove(&mut self, address: &str) {
        self.by_address.remove(address);
    }

    /// Makes every DID query fail with `msg` (an infrastructure error).
    pub fn fail_with(&mut self, msg: Option<&str>) {
        self.failure = msg.map(str::to_string);
    }

    fn handle_did(&self, data: &Binary) -> QuerierResult {
        if let Some(msg) = &self.failure {
            return SystemResult::Ok(ContractResult::Err(msg.clone()));
        }
        let Some(address) = decode_query_did(data) else {
            return SystemResult::Ok(ContractResult::Err("codespace: sdk, code: 2".into()));
        };
        match self.by_address.get(&address) {
            None => SystemResult::Ok(ContractResult::Err(DID_NOT_FOUND.into())),
            Some(d) => {
                let level = [
                    "KYC_LEVEL_NONE",
                    "KYC_LEVEL_ONE",
                    "KYC_LEVEL_TWO",
                    "KYC_LEVEL_THREE",
                    "KYC_LEVEL_FOUR",
                    "KYC_LEVEL_FIVE",
                ][d.level.as_u8() as usize];
                let status = if d.active {
                    "DID_STATUS_ACTIVE"
                } else {
                    "DID_STATUS_INACTIVE"
                };
                // Same shape as the chain, including the escaped placeholder
                // pubkey that many faucet DIDs share.
                let json = format!(
                    r#"{{"info":{{"did":"{}","address":"{}","pubkey":"{{\"@type\":\"/cosmos.crypto.secp256k1.PubKey\",\"key\":\"Ailp9DM5SFsgZ+AJES0nD5dfO+tNHibjihSi1FjKFlYV\"}}","status":"{}","regionId":"me_earth","kycLevel":"{}","sub_account":""}}}}"#,
                    d.did, d.canonical, status, level
                );
                SystemResult::Ok(ContractResult::Ok(Binary::from(json.into_bytes())))
            }
        }
    }
}

impl<C: CustomQuery + DeserializeOwned> Querier for MeIdMockQuerier<C> {
    fn raw_query(&self, bin_request: &[u8]) -> QuerierResult {
        let request: QueryRequest<C> = match from_json(bin_request) {
            Ok(r) => r,
            Err(e) => {
                return SystemResult::Err(SystemError::InvalidRequest {
                    error: e.to_string(),
                    request: bin_request.into(),
                })
            }
        };
        match &request {
            QueryRequest::Stargate { path, data } if path == DID_QUERY_PATH => self.handle_did(data),
            _ => self.base.handle_query(&request),
        }
    }
}

/// Mock deps whose querier understands ME ID queries.
pub fn mock_dependencies_with_me_id(
) -> OwnedDeps<MockStorage, MockApi, MeIdMockQuerier<Empty>, Empty> {
    OwnedDeps {
        storage: MockStorage::default(),
        api: MockApi::default(),
        querier: MeIdMockQuerier::default(),
        custom_query_type: PhantomData,
    }
}

fn decode_query_did(data: &[u8]) -> Option<String> {
    if data.first() != Some(&0x0a) {
        return None;
    }
    let mut len: usize = 0;
    let mut shift = 0;
    let mut i = 1;
    loop {
        let b = *data.get(i)?;
        len |= ((b & 0x7f) as usize) << shift;
        i += 1;
        if b & 0x80 == 0 {
            break;
        }
        shift += 7;
        if shift > 28 {
            return None;
        }
    }
    let bytes = data.get(i..i + len)?;
    String::from_utf8(bytes.to_vec()).ok()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        query_did, require_active_canonical, require_human, DidStatus, GateError, KycLevel,
    };
    use cosmwasm_std::QuerierWrapper;

    const ALICE: &str = "me1alice";
    const ALICE_NEW: &str = "me1alicenew";
    const BOB: &str = "me1bob";
    const CAROL: &str = "me1carol";

    fn querier() -> MeIdMockQuerier {
        let mut q = MeIdMockQuerier::default()
            .with_human(ALICE, "1001", KycLevel::Two)
            .with_human(BOB, "1002", KycLevel::One);
        q.set_did(CAROL, "1003", CAROL, KycLevel::Two, false);
        q
    }

    #[test]
    fn query_did_roundtrip_through_json() {
        let q = querier();
        let w = QuerierWrapper::<Empty>::new(&q);
        let r = query_did(&w, ALICE).unwrap().unwrap();
        assert_eq!(r.did, "1001");
        assert_eq!(r.status, DidStatus::Active);
        assert_eq!(query_did(&w, "me1nobody").unwrap(), None);
    }

    #[test]
    fn require_human_paths() {
        let mut q = querier();
        {
            let w = QuerierWrapper::<Empty>::new(&q);
            assert_eq!(require_human(&w, ALICE, KycLevel::Two).unwrap().did, "1001");
            assert_eq!(
                require_human(&w, BOB, KycLevel::Two),
                Err(GateError::KycTooLow { have: 1, need: 2 })
            );
            assert!(require_human(&w, BOB, KycLevel::One).is_ok());
            assert_eq!(
                require_human(&w, CAROL, KycLevel::One),
                Err(GateError::Inactive { did: "1003".into() })
            );
            assert_eq!(
                require_human(&w, "me1nobody", KycLevel::One),
                Err(GateError::NotVerified {
                    address: "me1nobody".into()
                })
            );
        }

        // Re-KYC: the old address still maps to an ACTIVE DID but is stale.
        q.rekyc(ALICE, ALICE_NEW);
        let w = QuerierWrapper::<Empty>::new(&q);
        assert_eq!(
            require_human(&w, ALICE, KycLevel::Two),
            Err(GateError::StaleAddress {
                did: "1001".into(),
                address: ALICE.into(),
                canonical: ALICE_NEW.into()
            })
        );
        assert!(require_human(&w, ALICE_NEW, KycLevel::Two).is_ok());
        assert!(require_active_canonical(&w, ALICE_NEW).is_ok());
    }

    #[test]
    fn infra_errors_fail_closed() {
        let mut q = querier();
        q.fail_with(Some("codespace: sdk, code: 18"));
        let w = QuerierWrapper::<Empty>::new(&q);
        assert!(matches!(
            require_human(&w, ALICE, KycLevel::One),
            Err(GateError::QueryFailed(_))
        ));
    }
}
