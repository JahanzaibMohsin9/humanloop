use cosmwasm_schema::cw_serde;
use cosmwasm_std::{Addr, Binary, HexBinary, Uint128};
use cw_storage_plus::{Item, Map};

#[cw_serde]
pub struct Config {
    /// Can change the config. Changes only affect campaigns created later:
    /// operator, arbiter and fee are snapshotted per campaign.
    pub config_owner: Addr,
    /// Relayer that submits `EnrollFor` and proposes rounds.
    pub default_operator: Addr,
    pub fee_collector: Addr,
    pub fee_bps: u16,
    /// Testnet safety cap on reward + fee escrow per campaign.
    pub max_escrow_per_campaign: Uint128,
    /// Arbiters a requester may choose from.
    pub arbiters: Vec<Addr>,
    pub denom: String,
}

#[cw_serde]
pub enum TaskType {
    Preference,
    Rating,
}

#[cw_serde]
pub enum CampaignStatus {
    Open,
    Closed,
    Cancelled,
}

/// All times are unix seconds; all windows are durations in seconds.
#[cw_serde]
pub struct Timing {
    /// No enrollments after this time.
    pub deadline: u64,
    /// Rounds may still be proposed until `deadline + proposal_grace`.
    pub proposal_grace: u64,
    /// How long the requester can challenge a batch after its round is proposed.
    pub settlement_window: u64,
    /// After this long without a ruling, anyone can settle a dispute in the
    /// worker's favour.
    pub resolve_timeout: u64,
    /// Anyone can force-close after `deadline + grace`.
    /// Must be ≥ `proposal_grace + settlement_window + resolve_timeout`.
    pub grace: u64,
}

/// Every unit of `funded` is always in exactly one bucket:
/// `escrow_available + escrow_pending + escrow_disputed + fee_reserve +
///  earnings_outstanding + paid_total + fees_total + refunded == funded`.
/// Challenge bonds are tracked separately in `bonds_held`.
#[cw_serde]
#[derive(Default)]
pub struct Ledger {
    pub funded: Uint128,
    pub escrow_available: Uint128,
    pub escrow_pending: Uint128,
    pub escrow_disputed: Uint128,
    pub fee_reserve: Uint128,
    pub earnings_outstanding: Uint128,
    pub paid_total: Uint128,
    pub fees_total: Uint128,
    pub refunded: Uint128,
    pub bonds_held: Uint128,
}

impl Ledger {
    pub fn accounted(&self) -> Uint128 {
        self.escrow_available
            + self.escrow_pending
            + self.escrow_disputed
            + self.fee_reserve
            + self.earnings_outstanding
            + self.paid_total
            + self.fees_total
            + self.refunded
    }
}

/// Contract-computed counters, all updated in O(1).
#[cw_serde]
#[derive(Default)]
pub struct Stats {
    /// Rows in batches that reached a final outcome (credited or rejected).
    pub rows_settled: u64,
    /// Accepted rows that were paid, including gold rows.
    pub tasks_credited: u64,
    /// Gold rows among `tasks_credited` (paid, but not part of the dataset).
    pub gold_credited: u64,
    /// Enrolled ME IDs with at least one credited row.
    pub n_unique_humans: u64,
    pub max_labels_per_human: u64,
    pub batches_rejected: u64,
}

#[cw_serde]
pub struct Campaign {
    pub id: u64,
    pub requester: Addr,
    pub operator: Addr,
    pub arbiter: Addr,
    pub fee_bps: u16,
    pub denom: String,
    pub task_type: TaskType,
    pub title: String,
    /// Merkle root over the `task_id`s of every item shown to workers.
    pub item_root: HexBinary,
    pub spec_uri: String,
    /// sha256 of the exact terms text workers accept.
    pub terms_hash: HexBinary,
    pub terms_uri: String,
    pub license_id: String,
    pub assignee: String,
    pub reward_per_task: Uint128,
    pub max_tasks: u64,
    pub max_tasks_per_worker: u64,
    pub min_kyc_level: u8,
    pub timing: Timing,
    pub challenge_bond_bps: u16,
    /// sha256(salt ‖ sha256(gold file)), revealed at close.
    pub gold_commitment: HexBinary,
    pub created_at: u64,
    pub status: CampaignStatus,
    pub ledger: Ledger,
    pub stats: Stats,
    /// One root per finalized round (plus one per batch accepted late, after a
    /// dispute). The certificate's `dataset_root` commits to all of them.
    pub dataset_roots: Vec<HexBinary>,
    pub n_enrollments: u64,
    pub n_rounds: u64,
}

#[cw_serde]
pub struct Enrollment {
    pub enrollment_id: u64,
    pub did: String,
    /// The worker's main wallet, derived from the key that signed enrollment.
    pub address: Addr,
    /// Compressed secp256k1 key that signs this worker's answers and receipts.
    pub session_pubkey: Binary,
    pub tasks_submitted: u64,
    pub tasks_credited: u64,
    /// Credited rows excluding gold.
    pub labels: u64,
    /// Running hash over every receipt: sha256(prev ‖ receipt_hash).
    pub receipts_acc: HexBinary,
    pub enrolled_at: u64,
}

#[cw_serde]
pub enum RoundStatus {
    Proposed,
    Finalized,
}

#[cw_serde]
pub enum BatchStatus {
    Pending,
    Disputed,
    Accepted,
    Rejected,
}

#[cw_serde]
pub enum ChallengeOutcome {
    /// The arbiter agreed with the requester: the batch is rejected.
    Upheld,
    /// The arbiter sided with the worker, who also receives the bond.
    Dismissed,
    /// No ruling in time: the worker is paid, the bond is returned.
    TimedOut,
}

#[cw_serde]
pub struct Challenge {
    /// Row indexes (within the batch) the requester cites as bad.
    pub rows: Vec<u32>,
    pub reason: String,
    pub bond: Uint128,
    pub challenged_at: u64,
    pub outcome: Option<ChallengeOutcome>,
    pub resolved_at: Option<u64>,
}

#[cw_serde]
pub struct BatchCredit {
    pub enrollment_id: u64,
    pub batch_seq: u64,
    /// Merkle root over every row the worker submitted (worker-signed).
    pub batch_root: HexBinary,
    pub submitted_count: u64,
    pub accepted_count: u64,
    /// Gold rows among the accepted ones.
    pub gold_count: u64,
    /// Merkle root over the accepted rows.
    pub accepted_subtree: HexBinary,
    /// sha256(0x03 ‖ accepted_count ‖ accepted_subtree): binds the count.
    pub accepted_root: HexBinary,
    pub receipt_sig: Binary,
    /// accepted_count × reward_per_task.
    pub value: Uint128,
    pub status: BatchStatus,
    pub challenge: Option<Challenge>,
    /// Credited after its round was finalized (a dispute settled late), so it
    /// has its own entry in `dataset_roots` instead of being in the round root.
    #[serde(default)]
    pub late: bool,
}

#[cw_serde]
pub struct Round {
    pub round: u64,
    pub proposed_at: u64,
    pub status: RoundStatus,
    pub batches: Vec<BatchCredit>,
    /// Merkle root over the accepted roots credited at finalization.
    pub round_root: Option<HexBinary>,
}

#[cw_serde]
pub struct Certificate {
    pub cid: u64,
    /// sha256(0x02 ‖ dataset_roots…); `None` if nothing was ever credited.
    pub dataset_root: Option<HexBinary>,
    pub dataset_roots: Vec<HexBinary>,
    pub item_root: HexBinary,
    pub n_labels: u64,
    pub n_unique_humans: u64,
    pub max_labels_per_human: u64,
    pub rows_settled: u64,
    pub rows_rejected: u64,
    /// rows_rejected / (rows_settled − gold_credited), in basis points.
    pub rejection_rate_bps: u64,
    pub gold_credited: u64,
    pub min_kyc_level: u8,
    pub license_id: String,
    pub assignee: String,
    pub terms_hash: HexBinary,
    pub terms_uri: String,
    pub gold_revealed: bool,
    pub gold_file_hash: Option<HexBinary>,
    pub gold_uri: Option<String>,
    /// Operator-reported (gold accuracy, agreement); labeled as such.
    pub stats_hash: Option<HexBinary>,
    pub closed_at: u64,
    pub force_closed: bool,
}

#[cw_serde]
#[derive(Default)]
pub struct RequesterStats {
    pub challenges: u64,
    pub upheld: u64,
}

/// A reward payout in flight, so a failed bank send can be credited back.
#[cw_serde]
pub struct PendingPayout {
    pub cid: u64,
    pub did: String,
    pub amount: Uint128,
}

pub const CONFIG: Item<Config> = Item::new("config");
pub const LAST_CAMPAIGN_ID: Item<u64> = Item::new("last_cid");
pub const CAMPAIGNS: Map<u64, Campaign> = Map::new("campaigns");
/// (cid, did) → enrollment
pub const ENROLLMENTS: Map<(u64, &str), Enrollment> = Map::new("enrollments");
/// (cid, enrollment_id) → did
pub const ENROLLMENT_DIDS: Map<(u64, u64), String> = Map::new("enrollment_dids");
/// (cid, enrollment_id, batch_seq): each batch can be proposed once.
pub const PROPOSED_BATCHES: Map<(u64, u64, u64), bool> = Map::new("proposed");
/// (cid, round)
pub const ROUNDS: Map<(u64, u64), Round> = Map::new("rounds");
/// (cid, did) → unpaid earnings
pub const EARNINGS: Map<(u64, &str), Uint128> = Map::new("earnings");
pub const CERTIFICATES: Map<u64, Certificate> = Map::new("certificates");
pub const REQUESTER_STATS: Map<&Addr, RequesterStats> = Map::new("requester_stats");
pub const LAST_REPLY_ID: Item<u64> = Item::new("last_reply_id");
pub const PENDING_PAYOUTS: Map<u64, PendingPayout> = Map::new("pending_payouts");
