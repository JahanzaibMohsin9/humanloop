use cosmwasm_schema::{cw_serde, QueryResponses};
use cosmwasm_std::HexBinary;

pub use crate::state::{
    CertificateSnapshot, Config, ReleasePolicy, ReleaseRecord, ReleaseStatus,
};

#[cw_serde]
pub struct InstantiateMsg {
    pub humanloop_contract: String,
}

#[cw_serde]
pub enum ExecuteMsg {
    /// Register an AI model release candidate with its on-chain HumanLoop policy.
    RegisterRelease {
        release_id: String,
        model_name: String,
        candidate_hash: HexBinary,
        policy: ReleasePolicy,
    },
    /// Query HumanLoop's on-chain Certificate for `cid` and promote the release
    /// to `Approved` if and only if every policy invariant passes.
    EvaluateRelease {
        release_id: String,
        cid: u64,
    },
    /// Owner may revoke a pending or approved release candidate (irreversible).
    RevokeRelease {
        release_id: String,
    },
}

#[cw_serde]
#[derive(QueryResponses)]
pub enum QueryMsg {
    #[returns(Config)]
    Config {},
    #[returns(Option<ReleaseRecord>)]
    Release { release_id: String },
    #[returns(ReleasesResponse)]
    Releases {
        start_after: Option<String>,
        limit: Option<u32>,
    },
    /// Read-only preflight: queries HumanLoop's Certificate on-chain and returns
    /// every failing policy check without mutating state.
    #[returns(EligibilityResponse)]
    CheckEligibility {
        release_id: String,
        cid: u64,
    },
}

#[cw_serde]
pub struct ReleasesResponse {
    pub releases: Vec<ReleaseRecord>,
}

#[cw_serde]
pub struct EligibilityResponse {
    pub eligible: bool,
    pub failures: Vec<String>,
    pub certificate: Option<CertificateSnapshot>,
}

/// Subset of HumanLoop's QueryMsg used for cross-contract WasmQuery::Smart.
#[cw_serde]
pub enum HumanLoopQueryMsg {
    Certificate { cid: u64 },
}
