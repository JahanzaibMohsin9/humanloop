use cosmwasm_schema::cw_serde;
use cosmwasm_std::{Addr, HexBinary};
use cw_storage_plus::{Item, Map};
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

#[cw_serde]
pub struct Config {
    /// Immutable address of the HumanLoop marketplace contract queried on-chain.
    pub humanloop_contract: Addr,
}

#[cw_serde]
pub struct ReleasePolicy {
    /// Minimum distinct verified ME IDs with credited labels.
    pub min_unique_humans: u64,
    /// Minimum paid non-gold labels.
    pub min_labels: u64,
    /// Minimum ME ID KYC level required by the campaign (1 = Real-Person, 2 = Advanced).
    pub min_kyc_level: u8,
    /// Maximum allowed rejection rate in basis points (0..=10000).
    pub max_rejection_rate_bps: u64,
    /// Anti-concentration cap: max share of labels from any single human, in bps (1..=10000).
    pub max_single_human_share_bps: u64,
    /// Require the requester to have revealed and verified the hidden gold set on-chain.
    pub require_gold_revealed: bool,
    /// Reject campaigns that were force-closed after grace without normal requester closure.
    pub require_not_force_closed: bool,
    /// Optional exact dataset_root commitment expected by the release pipeline.
    pub expected_dataset_root: Option<HexBinary>,
}

#[cw_serde]
pub enum ReleaseStatus {
    Pending,
    Approved,
    Revoked,
}

/// Subset of `humanloop::state::Certificate` deserialized from cross-contract
/// `WasmQuery::Smart` without `deny_unknown_fields`, so extra metadata fields
/// (`dataset_roots`, `license_id`, `terms_uri`, etc.) are safely ignored.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, JsonSchema)]
pub struct CertificateSnapshot {
    pub cid: u64,
    pub dataset_root: Option<HexBinary>,
    pub item_root: HexBinary,
    pub n_labels: u64,
    pub n_unique_humans: u64,
    pub max_labels_per_human: u64,
    pub rows_settled: u64,
    pub rows_rejected: u64,
    pub rejection_rate_bps: u64,
    pub gold_credited: u64,
    pub min_kyc_level: u8,
    pub gold_revealed: bool,
    pub force_closed: bool,
    pub closed_at: u64,
}

#[cw_serde]
pub struct ReleaseRecord {
    pub release_id: String,
    pub owner: Addr,
    pub model_name: String,
    /// SHA-256 hex digest of the model weights, checkpoint, or config being gated.
    pub candidate_hash: HexBinary,
    pub policy: ReleasePolicy,
    pub status: ReleaseStatus,
    pub created_at: u64,
    pub approved_at: Option<u64>,
    pub approved_cid: Option<u64>,
    pub certificate: Option<CertificateSnapshot>,
}

pub const CONFIG: Item<Config> = Item::new("config");
pub const RELEASES: Map<&str, ReleaseRecord> = Map::new("releases");
