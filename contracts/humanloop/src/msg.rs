use cosmwasm_schema::{cw_serde, QueryResponses};
use cosmwasm_std::{Binary, HexBinary, Uint128};

pub use crate::state::{
    Campaign, Certificate, Config, Enrollment, RequesterStats, Round, TaskType, Timing,
};

#[cw_serde]
pub struct InstantiateMsg {
    /// Defaults to the instantiator.
    pub config_owner: Option<String>,
    pub default_operator: String,
    pub fee_collector: String,
    /// Platform fee on top of rewards, in basis points (max 2000).
    pub fee_bps: u16,
    pub max_escrow_per_campaign: Uint128,
    pub arbiters: Vec<String>,
    /// Defaults to `umec`.
    pub denom: Option<String>,
}

#[cw_serde]
pub struct NewCampaign {
    pub task_type: TaskType,
    pub title: String,
    pub item_root: HexBinary,
    pub spec_uri: String,
    pub terms_hash: HexBinary,
    pub terms_uri: String,
    pub license_id: String,
    pub assignee: String,
    pub reward_per_task: Uint128,
    pub max_tasks: u64,
    pub max_tasks_per_worker: u64,
    /// 1 = Real-Person, 2 = Advanced Verification.
    pub min_kyc_level: u8,
    pub timing: Timing,
    pub challenge_bond_bps: u16,
    pub gold_commitment: HexBinary,
    /// Must be in the config allowlist; defaults to the first arbiter.
    pub arbiter: Option<String>,
}

#[cw_serde]
pub struct BatchInput {
    pub enrollment_id: u64,
    pub batch_seq: u64,
    pub batch_root: HexBinary,
    pub submitted_count: u64,
    pub accepted_count: u64,
    pub gold_count: u64,
    pub accepted_subtree: HexBinary,
    /// 64-byte r‖s by the enrollment's session key over the receipt hash.
    pub receipt_sig: Binary,
}

#[cw_serde]
pub enum ExecuteMsg {
    UpdateConfig {
        config_owner: Option<String>,
        default_operator: Option<String>,
        fee_collector: Option<String>,
        fee_bps: Option<u16>,
        max_escrow_per_campaign: Option<Uint128>,
        arbiters: Option<Vec<String>>,
    },
    /// Funds: exactly `reward_per_task × max_tasks × (1 + fee)` in the denom.
    CreateCampaign { campaign: NewCampaign },
    /// Relayed by the operator (or sent by the worker themself). The signature
    /// is ADR-36 by `worker_pubkey` over `EnrollPayload`.
    EnrollFor {
        cid: u64,
        worker_pubkey: Binary,
        session_pubkey: Binary,
        terms_hash: HexBinary,
        nonce: String,
        expiry: u64,
        signature: Binary,
    },
    /// The worker enrolls with their own transaction (wallets without
    /// `signArbitrary`, e.g. the Meta Earth Wallet). Costs the worker one tx fee.
    Enroll {
        cid: u64,
        session_pubkey: Binary,
        terms_hash: HexBinary,
    },
    /// Operator only; at most 50 batches.
    ProposeRound { cid: u64, batches: Vec<BatchInput> },
    /// Requester only, inside the settlement window, with a bond.
    ChallengeBatch {
        cid: u64,
        round: u64,
        index: u32,
        rows: Vec<u32>,
        reason: String,
    },
    /// The campaign's arbiter rules on a disputed batch.
    Resolve {
        cid: u64,
        round: u64,
        index: u32,
        upheld: bool,
    },
    /// Anyone, once the arbiter has missed `resolve_timeout`.
    ResolveTimeout { cid: u64, round: u64, index: u32 },
    /// Anyone, after the settlement window: pays every undisputed batch.
    FinalizeRound { cid: u64, round: u64 },
    /// Anyone: pays a worker's unpaid earnings to their canonical address.
    PayOut { cid: u64, did: String },
    /// The worker, from the address their ME ID is bound to *now*. For a
    /// worker who re-did KYC with a new wallet: moves their seat to the new
    /// address and pays any earnings held for them there.
    Claim { cid: u64 },
    /// Requester: reveal the gold set, refund the rest, write the certificate.
    CloseCampaign {
        cid: u64,
        gold_salt: HexBinary,
        gold_file_hash: HexBinary,
        gold_uri: String,
        stats_hash: Option<HexBinary>,
    },
    /// Anyone, after `deadline + grace`.
    ForceClose { cid: u64 },
    /// Requester, only while nobody has enrolled.
    CancelCampaign { cid: u64 },
}

#[cw_serde]
#[derive(QueryResponses)]
pub enum QueryMsg {
    #[returns(Config)]
    Config {},
    #[returns(Campaign)]
    Campaign { cid: u64 },
    #[returns(CampaignsResponse)]
    Campaigns {
        start_after: Option<u64>,
        limit: Option<u32>,
    },
    #[returns(Option<Enrollment>)]
    Enrollment { cid: u64, did: String },
    #[returns(Option<Enrollment>)]
    EnrollmentById { cid: u64, enrollment_id: u64 },
    #[returns(Round)]
    Round { cid: u64, round: u64 },
    #[returns(Uint128)]
    Earnings { cid: u64, did: String },
    #[returns(Option<Certificate>)]
    Certificate { cid: u64 },
    #[returns(RequesterStats)]
    RequesterStats { address: String },
    /// The exact text a worker signs to enroll (for wallets and test vectors).
    #[returns(EnrollPayloadResponse)]
    EnrollPayload {
        cid: u64,
        session_pubkey: Binary,
        terms_hash: HexBinary,
        nonce: String,
        expiry: u64,
    },
    /// Whether `address` could enroll in `cid` right now, and if not, why.
    /// Lets an app explain a refusal before the wallet opens.
    #[returns(CanEnrollResponse)]
    CanEnroll { cid: u64, address: String },
    /// Enrollments of a campaign by enrollment id.
    #[returns(EnrollmentsResponse)]
    Enrollments {
        cid: u64,
        start_after: Option<u64>,
        limit: Option<u32>,
    },
    /// Rounds of a campaign by round number.
    #[returns(RoundsResponse)]
    Rounds {
        cid: u64,
        start_after: Option<u64>,
        limit: Option<u32>,
    },
    /// The hash a session key signs to confirm a batch.
    #[returns(HexBinary)]
    ReceiptHash {
        cid: u64,
        enrollment_id: u64,
        batch_seq: u64,
        batch_root: HexBinary,
        submitted_count: u64,
    },
}

#[cw_serde]
pub struct CampaignsResponse {
    pub campaigns: Vec<Campaign>,
}

#[cw_serde]
pub struct EnrollmentsResponse {
    pub enrollments: Vec<Enrollment>,
}

#[cw_serde]
pub struct RoundsResponse {
    pub rounds: Vec<Round>,
}

/// `code` is one of: `ok`, `bad_address`, `no_campaign`, `not_open`,
/// `enrollment_closed`, `no_me_id`, `inactive`, `stale_address`,
/// `already_enrolled`, `kyc_too_low`, `query_failed`.
#[cw_serde]
pub struct CanEnrollResponse {
    pub ok: bool,
    pub code: String,
    pub reason: String,
    pub did: Option<String>,
    pub kyc_level: Option<u8>,
    pub min_kyc_level: Option<u8>,
    /// Set when this ME ID already has a seat.
    pub enrollment_id: Option<u64>,
}

#[cw_serde]
pub struct EnrollPayloadResponse {
    pub payload: String,
    pub chain_id: String,
    pub contract: String,
}
