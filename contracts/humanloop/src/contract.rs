#[cfg(not(feature = "library"))]
use cosmwasm_std::entry_point;
use cosmwasm_std::{
    to_json_binary, Addr, BankMsg, Binary, Coin, Deps, DepsMut, Env, HexBinary, MessageInfo,
    Order, Reply, Response, StdResult, Storage, SubMsg, SubMsgResult, Uint128,
};
use cw_storage_plus::Bound;
use me_id_gate::{
    addr_from_pubkey, is_low_s, query_did, require_active_canonical, require_human, verify_adr36,
    DidStatus, KycLevel,
};

use crate::encoding::{
    accepted_root, chain_receipt, dataset_root, enroll_payload, gold_commitment, merkle_root,
    receipt_hash, valid_nonce, MAX_JSON_INT,
};
use crate::error::ContractError;
use crate::msg::{
    BatchInput, CampaignsResponse, CanEnrollResponse, EnrollPayloadResponse, EnrollmentsResponse,
    ExecuteMsg, InstantiateMsg, NewCampaign, QueryMsg, RoundsResponse,
};
use crate::state::{
    BatchCredit, BatchStatus, Campaign, CampaignStatus, Certificate, Challenge, ChallengeOutcome,
    Config, Enrollment, Ledger, PendingPayout, RequesterStats, Round, RoundStatus, Stats,
    CAMPAIGNS, CERTIFICATES, CONFIG, EARNINGS, ENROLLMENTS, ENROLLMENT_DIDS, LAST_CAMPAIGN_ID,
    LAST_REPLY_ID, PENDING_PAYOUTS, PROPOSED_BATCHES, REQUESTER_STATS, ROUNDS,
};

pub const MAX_BATCHES_PER_ROUND: usize = 50;
pub const MAX_FEE_BPS: u16 = 2_000;
pub const MAX_CHALLENGE_ROWS: usize = 100;
const MAX_TEXT: usize = 256;
const MAX_REASON: usize = 280;
const DEFAULT_DENOM: &str = "umec";

type Res = Result<Response, ContractError>;

// ───────────────────────────── instantiate ─────────────────────────────

#[cfg_attr(not(feature = "library"), entry_point)]
pub fn instantiate(deps: DepsMut, _env: Env, info: MessageInfo, msg: InstantiateMsg) -> Res {
    let config_owner = match msg.config_owner {
        Some(o) => deps.api.addr_validate(&o)?,
        None => info.sender,
    };
    let cfg = Config {
        config_owner,
        default_operator: deps.api.addr_validate(&msg.default_operator)?,
        fee_collector: deps.api.addr_validate(&msg.fee_collector)?,
        fee_bps: check_fee(msg.fee_bps)?,
        max_escrow_per_campaign: msg.max_escrow_per_campaign,
        arbiters: validate_arbiters(deps.as_ref(), &msg.arbiters)?,
        denom: msg.denom.unwrap_or_else(|| DEFAULT_DENOM.to_string()),
    };
    CONFIG.save(deps.storage, &cfg)?;
    LAST_CAMPAIGN_ID.save(deps.storage, &0)?;
    LAST_REPLY_ID.save(deps.storage, &0)?;
    Ok(Response::new()
        .add_attribute("action", "instantiate")
        .add_attribute("config_owner", cfg.config_owner))
}

fn check_fee(fee_bps: u16) -> Result<u16, ContractError> {
    if fee_bps > MAX_FEE_BPS {
        return Err(ContractError::Invalid(format!("fee_bps above {MAX_FEE_BPS}")));
    }
    Ok(fee_bps)
}

fn validate_arbiters(deps: Deps, arbiters: &[String]) -> Result<Vec<Addr>, ContractError> {
    if arbiters.is_empty() {
        return Err(ContractError::Invalid("at least one arbiter".into()));
    }
    arbiters
        .iter()
        .map(|a| Ok(deps.api.addr_validate(a)?))
        .collect()
}

// ─────────────────────────────── execute ───────────────────────────────

#[cfg_attr(not(feature = "library"), entry_point)]
pub fn execute(deps: DepsMut, env: Env, info: MessageInfo, msg: ExecuteMsg) -> Res {
    match msg {
        ExecuteMsg::UpdateConfig {
            config_owner,
            default_operator,
            fee_collector,
            fee_bps,
            max_escrow_per_campaign,
            arbiters,
        } => update_config(
            deps,
            info,
            config_owner,
            default_operator,
            fee_collector,
            fee_bps,
            max_escrow_per_campaign,
            arbiters,
        ),
        ExecuteMsg::CreateCampaign { campaign } => create_campaign(deps, env, info, campaign),
        ExecuteMsg::EnrollFor {
            cid,
            worker_pubkey,
            session_pubkey,
            terms_hash,
            nonce,
            expiry,
            signature,
        } => enroll_for(
            deps,
            env,
            info,
            cid,
            worker_pubkey,
            session_pubkey,
            terms_hash,
            nonce,
            expiry,
            signature,
        ),
        ExecuteMsg::Enroll {
            cid,
            session_pubkey,
            terms_hash,
        } => enroll_self(deps, env, info, cid, session_pubkey, terms_hash),
        ExecuteMsg::ProposeRound { cid, batches } => propose_round(deps, env, info, cid, batches),
        ExecuteMsg::ChallengeBatch {
            cid,
            round,
            index,
            rows,
            reason,
        } => challenge_batch(deps, env, info, cid, round, index, rows, reason),
        ExecuteMsg::Resolve {
            cid,
            round,
            index,
            upheld,
        } => {
            let c = load_campaign(deps.storage, cid)?;
            if info.sender != c.arbiter {
                return Err(ContractError::Unauthorized("only the campaign arbiter".into()));
            }
            let outcome = if upheld {
                ChallengeOutcome::Upheld
            } else {
                ChallengeOutcome::Dismissed
            };
            settle_dispute(deps, env, c, round, index, outcome)
        }
        ExecuteMsg::ResolveTimeout { cid, round, index } => {
            let c = load_campaign(deps.storage, cid)?;
            settle_dispute(deps, env, c, round, index, ChallengeOutcome::TimedOut)
        }
        ExecuteMsg::FinalizeRound { cid, round } => finalize_round(deps, env, cid, round),
        ExecuteMsg::PayOut { cid, did } => pay_out(deps, cid, did),
        ExecuteMsg::Claim { cid } => claim(deps, info, cid),
        ExecuteMsg::CloseCampaign {
            cid,
            gold_salt,
            gold_file_hash,
            gold_uri,
            stats_hash,
        } => close_campaign(
            deps,
            env,
            info,
            cid,
            gold_salt,
            gold_file_hash,
            gold_uri,
            stats_hash,
        ),
        ExecuteMsg::ForceClose { cid } => force_close(deps, env, cid),
        ExecuteMsg::CancelCampaign { cid } => cancel_campaign(deps, info, cid),
    }
}

#[allow(clippy::too_many_arguments)]
fn update_config(
    deps: DepsMut,
    info: MessageInfo,
    config_owner: Option<String>,
    default_operator: Option<String>,
    fee_collector: Option<String>,
    fee_bps: Option<u16>,
    max_escrow_per_campaign: Option<Uint128>,
    arbiters: Option<Vec<String>>,
) -> Res {
    let mut cfg = CONFIG.load(deps.storage)?;
    if info.sender != cfg.config_owner {
        return Err(ContractError::Unauthorized("only the config owner".into()));
    }
    if let Some(a) = config_owner {
        cfg.config_owner = deps.api.addr_validate(&a)?;
    }
    if let Some(a) = default_operator {
        cfg.default_operator = deps.api.addr_validate(&a)?;
    }
    if let Some(a) = fee_collector {
        cfg.fee_collector = deps.api.addr_validate(&a)?;
    }
    if let Some(f) = fee_bps {
        cfg.fee_bps = check_fee(f)?;
    }
    if let Some(m) = max_escrow_per_campaign {
        cfg.max_escrow_per_campaign = m;
    }
    if let Some(a) = arbiters {
        cfg.arbiters = validate_arbiters(deps.as_ref(), &a)?;
    }
    CONFIG.save(deps.storage, &cfg)?;
    Ok(Response::new().add_attribute("action", "update_config"))
}

fn create_campaign(deps: DepsMut, env: Env, info: MessageInfo, m: NewCampaign) -> Res {
    let cfg = CONFIG.load(deps.storage)?;
    let now = env.block.time.seconds();

    text("title", &m.title, 120)?;
    for (name, v) in [
        ("spec_uri", &m.spec_uri),
        ("terms_uri", &m.terms_uri),
        ("license_id", &m.license_id),
        ("assignee", &m.assignee),
    ] {
        text(name, v, MAX_TEXT)?;
    }
    hash32("item_root", &m.item_root)?;
    hash32("terms_hash", &m.terms_hash)?;
    hash32("gold_commitment", &m.gold_commitment)?;
    if m.reward_per_task.is_zero() {
        return Err(ContractError::Invalid("reward_per_task must be positive".into()));
    }
    if m.max_tasks == 0 || m.max_tasks_per_worker == 0 || m.max_tasks_per_worker > m.max_tasks
    {
        return Err(ContractError::Invalid(
            "need 1 ≤ max_tasks_per_worker ≤ max_tasks".into(),
        ));
    }
    if !(1..=5).contains(&m.min_kyc_level) {
        return Err(ContractError::Invalid("min_kyc_level must be 1–5".into()));
    }
    if m.challenge_bond_bps > 10_000 {
        return Err(ContractError::Invalid("challenge_bond_bps above 10000".into()));
    }
    let t = &m.timing;
    if t.deadline <= now || t.deadline > MAX_JSON_INT {
        return Err(ContractError::Invalid("deadline must be in the future".into()));
    }
    if t.settlement_window == 0 || t.resolve_timeout == 0 {
        return Err(ContractError::Invalid(
            "settlement_window and resolve_timeout must be positive".into(),
        ));
    }
    let needed = t
        .proposal_grace
        .checked_add(t.settlement_window)
        .and_then(|v| v.checked_add(t.resolve_timeout))
        .ok_or_else(|| ContractError::Invalid("timing overflow".into()))?;
    if t.grace < needed || t.deadline.checked_add(t.grace).is_none() {
        return Err(ContractError::Invalid(
            "grace must be ≥ proposal_grace + settlement_window + resolve_timeout".into(),
        ));
    }
    let arbiter = match &m.arbiter {
        Some(a) => {
            let a = deps.api.addr_validate(a)?;
            if !cfg.arbiters.contains(&a) {
                return Err(ContractError::Invalid("arbiter is not on the allowlist".into()));
            }
            a
        }
        None => cfg.arbiters[0].clone(),
    };

    let base = m.reward_per_task.checked_mul(Uint128::from(m.max_tasks))?;
    let fee = bps_floor(base, cfg.fee_bps);
    let total = base.checked_add(fee)?;
    if total > cfg.max_escrow_per_campaign {
        return Err(ContractError::Cap(format!(
            "escrow {total} above the per-campaign cap {}",
            cfg.max_escrow_per_campaign
        )));
    }
    must_pay_exact(&info, &cfg.denom, total)?;

    let id = LAST_CAMPAIGN_ID.load(deps.storage)? + 1;
    LAST_CAMPAIGN_ID.save(deps.storage, &id)?;
    let c = Campaign {
        id,
        requester: info.sender,
        operator: cfg.default_operator,
        arbiter,
        fee_bps: cfg.fee_bps,
        denom: cfg.denom,
        task_type: m.task_type,
        title: m.title,
        item_root: m.item_root,
        spec_uri: m.spec_uri,
        terms_hash: m.terms_hash,
        terms_uri: m.terms_uri,
        license_id: m.license_id,
        assignee: m.assignee,
        reward_per_task: m.reward_per_task,
        max_tasks: m.max_tasks,
        max_tasks_per_worker: m.max_tasks_per_worker,
        min_kyc_level: m.min_kyc_level,
        timing: m.timing,
        challenge_bond_bps: m.challenge_bond_bps,
        gold_commitment: m.gold_commitment,
        created_at: now,
        status: CampaignStatus::Open,
        ledger: Ledger {
            funded: total,
            escrow_available: base,
            fee_reserve: fee,
            ..Ledger::default()
        },
        stats: Stats::default(),
        dataset_roots: vec![],
        n_enrollments: 0,
        n_rounds: 0,
    };
    CAMPAIGNS.save(deps.storage, id, &c)?;
    Ok(Response::new()
        .add_attribute("action", "create_campaign")
        .add_attribute("cid", id.to_string())
        .add_attribute("requester", c.requester)
        .add_attribute("funded", total))
}

#[allow(clippy::too_many_arguments)]
fn enroll_for(
    deps: DepsMut,
    env: Env,
    info: MessageInfo,
    cid: u64,
    worker_pubkey: Binary,
    session_pubkey: Binary,
    terms_hash: HexBinary,
    nonce: String,
    expiry: u64,
    signature: Binary,
) -> Res {
    let c = load_open(deps.storage, cid)?;
    let worker = addr_from_pubkey(&worker_pubkey)?;
    if info.sender != c.operator && info.sender.as_str() != worker {
        return Err(ContractError::Unauthorized(
            "only the operator or the worker can submit an enrollment".into(),
        ));
    }
    let now = env.block.time.seconds();
    if expiry < now {
        return Err(ContractError::TooLate("the enrollment signature has expired".into()));
    }
    if expiry > MAX_JSON_INT {
        return Err(ContractError::Invalid("expiry out of range".into()));
    }
    if !valid_nonce(&nonce) {
        return Err(ContractError::Invalid("nonce must be 8–64 of [A-Za-z0-9_-]".into()));
    }
    check_session_and_terms(&c, &session_pubkey, &terms_hash)?;

    // The contract rebuilds what the worker signed; nothing is taken on trust
    // from the relayer.
    let payload = enroll_payload(
        &env.block.chain_id,
        env.contract.address.as_str(),
        cid,
        &session_pubkey,
        &terms_hash,
        &nonce,
        expiry,
    );
    verify_adr36(
        deps.api,
        &worker,
        &worker_pubkey,
        payload.as_bytes(),
        &signature,
    )?;
    seat(deps, c, now, worker, session_pubkey, "relayed")
}

/// The worker enrolls with their own transaction: the transaction signature
/// authenticates them, so no separate message signature is needed. This is the
/// path for wallets without `signArbitrary`, such as the Meta Earth Wallet.
fn enroll_self(
    deps: DepsMut,
    env: Env,
    info: MessageInfo,
    cid: u64,
    session_pubkey: Binary,
    terms_hash: HexBinary,
) -> Res {
    let c = load_open(deps.storage, cid)?;
    check_session_and_terms(&c, &session_pubkey, &terms_hash)?;
    let now = env.block.time.seconds();
    seat(deps, c, now, info.sender.into_string(), session_pubkey, "self")
}

fn check_session_and_terms(
    c: &Campaign,
    session_pubkey: &Binary,
    terms_hash: &HexBinary,
) -> Result<(), ContractError> {
    if session_pubkey.len() != 33 || !matches!(session_pubkey[0], 0x02 | 0x03) {
        return Err(ContractError::Invalid(
            "session_pubkey must be a 33-byte compressed key".into(),
        ));
    }
    if *terms_hash != c.terms_hash {
        return Err(ContractError::TermsMismatch);
    }
    Ok(())
}

/// Gives `worker` a seat once its ME ID passes the gate: ACTIVE, KYC level >=
/// the campaign floor, canonical address, and no seat yet for that DID.
fn seat(
    deps: DepsMut,
    mut c: Campaign,
    now: u64,
    worker: String,
    session_pubkey: Binary,
    via: &str,
) -> Res {
    let cid = c.id;
    if now > c.timing.deadline {
        return Err(ContractError::TooLate("enrollment has closed".into()));
    }
    let level = KycLevel::from_u8(c.min_kyc_level)
        .ok_or_else(|| ContractError::Invalid("bad min_kyc_level".into()))?;
    let record = require_human(&deps.querier, &worker, level)?;
    if ENROLLMENTS.has(deps.storage, (cid, &record.did)) {
        return Err(ContractError::AlreadyEnrolled {
            cid,
            did: record.did,
        });
    }

    c.n_enrollments += 1;
    let enrollment_id = c.n_enrollments;
    let e = Enrollment {
        enrollment_id,
        did: record.did.clone(),
        address: Addr::unchecked(&worker),
        session_pubkey,
        tasks_submitted: 0,
        tasks_credited: 0,
        labels: 0,
        receipts_acc: HexBinary::from(vec![0u8; 32]),
        enrolled_at: now,
    };
    ENROLLMENTS.save(deps.storage, (cid, &record.did), &e)?;
    ENROLLMENT_DIDS.save(deps.storage, (cid, enrollment_id), &record.did)?;
    CAMPAIGNS.save(deps.storage, cid, &c)?;
    Ok(Response::new()
        .add_attribute("action", "enroll")
        .add_attribute("via", via)
        .add_attribute("cid", cid.to_string())
        .add_attribute("enrollment_id", enrollment_id.to_string())
        .add_attribute("did", record.did)
        .add_attribute("kyc_level", record.kyc_level.as_u8().to_string())
        .add_attribute("worker", worker))
}

fn propose_round(
    deps: DepsMut,
    env: Env,
    info: MessageInfo,
    cid: u64,
    batches: Vec<BatchInput>,
) -> Res {
    let mut c = load_open(deps.storage, cid)?;
    if info.sender != c.operator {
        return Err(ContractError::Unauthorized("only the campaign operator".into()));
    }
    let now = env.block.time.seconds();
    if now > c.timing.deadline + c.timing.proposal_grace {
        return Err(ContractError::TooLate("proposals have closed".into()));
    }
    if batches.is_empty() || batches.len() > MAX_BATCHES_PER_ROUND {
        return Err(ContractError::Invalid(format!(
            "a round has 1–{MAX_BATCHES_PER_ROUND} batches"
        )));
    }

    let chain_id = env.block.chain_id.as_str();
    let contract = env.contract.address.as_str();
    let mut credits = Vec::with_capacity(batches.len());
    let mut total = Uint128::zero();
    for b in batches {
        let (eid, seq) = (b.enrollment_id, b.batch_seq);
        let did = ENROLLMENT_DIDS
            .may_load(deps.storage, (cid, eid))?
            .ok_or(ContractError::EnrollmentNotFound(eid))?;
        let mut e = ENROLLMENTS.load(deps.storage, (cid, &did))?;
        if PROPOSED_BATCHES.has(deps.storage, (cid, eid, seq)) {
            return Err(ContractError::BatchAlreadyProposed {
                enrollment_id: eid,
                batch_seq: seq,
            });
        }
        hash32("batch_root", &b.batch_root)?;
        hash32("accepted_subtree", &b.accepted_subtree)?;
        if b.submitted_count == 0
            || b.accepted_count > b.submitted_count
            || b.gold_count > b.accepted_count
        {
            return Err(ContractError::Invalid(
                "need 0 < submitted, gold ≤ accepted ≤ submitted".into(),
            ));
        }
        let submitted = e
            .tasks_submitted
            .checked_add(b.submitted_count)
            .filter(|n| *n <= c.max_tasks_per_worker)
            .ok_or_else(|| {
                ContractError::Cap(format!(
                    "enrollment {eid} would exceed max_tasks_per_worker"
                ))
            })?;

        let rh = receipt_hash(
            chain_id,
            contract,
            cid,
            eid,
            seq,
            &b.batch_root,
            b.submitted_count,
        );
        let sig_ok = b.receipt_sig.len() == 64
            && is_low_s(&b.receipt_sig)
            && deps
                .api
                .secp256k1_verify(&rh, &b.receipt_sig, &e.session_pubkey)
                .unwrap_or(false);
        if !sig_ok {
            return Err(ContractError::BadReceipt {
                enrollment_id: eid,
                batch_seq: seq,
            });
        }

        let value = c
            .reward_per_task
            .checked_mul(Uint128::from(b.accepted_count))?;
        if value > c.ledger.escrow_available {
            return Err(ContractError::InsufficientEscrow {
                need: value,
                available: c.ledger.escrow_available,
            });
        }
        c.ledger.escrow_available -= value;
        c.ledger.escrow_pending += value;
        total += value;

        e.tasks_submitted = submitted;
        e.receipts_acc = HexBinary::from(chain_receipt(&e.receipts_acc, &rh).to_vec());
        ENROLLMENTS.save(deps.storage, (cid, &did), &e)?;
        PROPOSED_BATCHES.save(deps.storage, (cid, eid, seq), &true)?;

        credits.push(BatchCredit {
            enrollment_id: eid,
            batch_seq: seq,
            accepted_root: HexBinary::from(
                accepted_root(b.accepted_count, &b.accepted_subtree).to_vec(),
            ),
            batch_root: b.batch_root,
            submitted_count: b.submitted_count,
            accepted_count: b.accepted_count,
            gold_count: b.gold_count,
            accepted_subtree: b.accepted_subtree,
            receipt_sig: b.receipt_sig,
            value,
            status: BatchStatus::Pending,
            challenge: None,
            late: false,
        });
    }

    c.n_rounds += 1;
    let n = c.n_rounds;
    let n_batches = credits.len();
    ROUNDS.save(
        deps.storage,
        (cid, n),
        &Round {
            round: n,
            proposed_at: now,
            status: RoundStatus::Proposed,
            batches: credits,
            round_root: None,
        },
    )?;
    CAMPAIGNS.save(deps.storage, cid, &c)?;
    Ok(Response::new()
        .add_attribute("action", "propose_round")
        .add_attribute("cid", cid.to_string())
        .add_attribute("round", n.to_string())
        .add_attribute("batches", n_batches.to_string())
        .add_attribute("value", total))
}

#[allow(clippy::too_many_arguments)]
fn challenge_batch(
    deps: DepsMut,
    env: Env,
    info: MessageInfo,
    cid: u64,
    round_n: u64,
    index: u32,
    rows: Vec<u32>,
    reason: String,
) -> Res {
    let mut c = load_open(deps.storage, cid)?;
    if info.sender != c.requester {
        return Err(ContractError::Unauthorized("only the requester".into()));
    }
    let mut round = load_round(deps.storage, cid, round_n)?;
    let now = env.block.time.seconds();
    if round.status != RoundStatus::Proposed
        || now >= round.proposed_at + c.timing.settlement_window
    {
        return Err(ContractError::TooLate("the settlement window has closed".into()));
    }
    let b = batch_mut(&mut round, index)?;
    if b.status != BatchStatus::Pending || b.challenge.is_some() {
        return Err(ContractError::BatchState(
            "only an unchallenged pending batch can be challenged".into(),
        ));
    }
    if rows.is_empty() || rows.len() > MAX_CHALLENGE_ROWS {
        return Err(ContractError::Invalid(format!(
            "cite 1–{MAX_CHALLENGE_ROWS} rows"
        )));
    }
    if rows.iter().any(|r| u64::from(*r) >= b.submitted_count) {
        return Err(ContractError::Invalid("a cited row is outside the batch".into()));
    }
    text("reason", &reason, MAX_REASON)?;

    let required = bps_ceil(b.value, c.challenge_bond_bps);
    let bond = paid_amount(&info, &c.denom)?;
    if bond < required {
        return Err(ContractError::WrongFunds {
            expected: required,
            denom: c.denom.clone(),
        });
    }

    let value = b.value;
    b.status = BatchStatus::Disputed;
    b.challenge = Some(Challenge {
        rows,
        reason,
        bond,
        challenged_at: now,
        outcome: None,
        resolved_at: None,
    });
    c.ledger.escrow_pending -= value;
    c.ledger.escrow_disputed += value;
    c.ledger.bonds_held += bond;

    let mut rs = REQUESTER_STATS
        .may_load(deps.storage, &c.requester)?
        .unwrap_or_default();
    rs.challenges += 1;
    REQUESTER_STATS.save(deps.storage, &c.requester, &rs)?;
    ROUNDS.save(deps.storage, (cid, round_n), &round)?;
    CAMPAIGNS.save(deps.storage, cid, &c)?;
    Ok(Response::new()
        .add_attribute("action", "challenge")
        .add_attribute("cid", cid.to_string())
        .add_attribute("round", round_n.to_string())
        .add_attribute("index", index.to_string())
        .add_attribute("bond", bond))
}

fn settle_dispute(
    deps: DepsMut,
    env: Env,
    mut c: Campaign,
    round_n: u64,
    index: u32,
    outcome: ChallengeOutcome,
) -> Res {
    let cid = c.id;
    let mut round = load_round(deps.storage, cid, round_n)?;
    let now = env.block.time.seconds();
    let round_finalized = round.status == RoundStatus::Finalized;

    let b = batch_mut(&mut round, index)?;
    if b.status != BatchStatus::Disputed {
        return Err(ContractError::BatchState("batch is not disputed".into()));
    }
    let ch = b
        .challenge
        .as_mut()
        .ok_or_else(|| ContractError::BatchState("no challenge".into()))?;
    if outcome == ChallengeOutcome::TimedOut && now < ch.challenged_at + c.timing.resolve_timeout
    {
        return Err(ContractError::TooEarly("the arbiter still has time to rule".into()));
    }
    ch.outcome = Some(outcome.clone());
    ch.resolved_at = Some(now);
    let bond = ch.bond;
    let value = b.value;
    let eid = b.enrollment_id;
    let credit = Credit::of(b);

    c.ledger.escrow_disputed -= value;
    c.ledger.bonds_held -= bond;
    let mut res = Response::new()
        .add_attribute("action", "resolve")
        .add_attribute("cid", cid.to_string())
        .add_attribute("round", round_n.to_string())
        .add_attribute("index", index.to_string());

    let bond_to = match outcome {
        ChallengeOutcome::Upheld => {
            b.status = BatchStatus::Rejected;
            c.ledger.escrow_available += value;
            c.stats.rows_settled += b.submitted_count;
            c.stats.batches_rejected += 1;
            let mut rs = REQUESTER_STATS
                .may_load(deps.storage, &c.requester)?
                .unwrap_or_default();
            rs.upheld += 1;
            REQUESTER_STATS.save(deps.storage, &c.requester, &rs)?;
            res = res.add_attribute("outcome", "upheld");
            c.requester.clone()
        }
        ChallengeOutcome::Dismissed | ChallengeOutcome::TimedOut => {
            c.ledger.escrow_pending += value;
            if round_finalized {
                // Its round is already paid out: pay this batch now and give it
                // its own dataset root.
                b.status = BatchStatus::Accepted;
                b.late = true;
                let root = b.accepted_root.clone();
                let msgs = credit_batches(deps.storage, &deps.querier, &mut c, vec![credit])?;
                c.dataset_roots.push(root);
                res = res.add_submessages(msgs);
            } else {
                // Back to pending; FinalizeRound pays it with the rest.
                b.status = BatchStatus::Pending;
            }
            res = res.add_attribute(
                "outcome",
                if outcome == ChallengeOutcome::Dismissed {
                    "dismissed"
                } else {
                    "timed_out"
                },
            );
            if outcome == ChallengeOutcome::Dismissed {
                let did = ENROLLMENT_DIDS.load(deps.storage, (cid, eid))?;
                ENROLLMENTS.load(deps.storage, (cid, &did))?.address
            } else {
                c.requester.clone()
            }
        }
    };
    if !bond.is_zero() {
        res = res.add_message(BankMsg::Send {
            to_address: bond_to.to_string(),
            amount: vec![Coin::new(bond.u128(), c.denom.clone())],
        });
    }
    ROUNDS.save(deps.storage, (cid, round_n), &round)?;
    CAMPAIGNS.save(deps.storage, cid, &c)?;
    Ok(res)
}

fn finalize_round(deps: DepsMut, env: Env, cid: u64, round_n: u64) -> Res {
    let mut c = load_open(deps.storage, cid)?;
    let mut round = load_round(deps.storage, cid, round_n)?;
    if round.status != RoundStatus::Proposed {
        return Err(ContractError::BatchState("round already finalized".into()));
    }
    let now = env.block.time.seconds();
    if now < round.proposed_at + c.timing.settlement_window {
        return Err(ContractError::TooEarly(
            "the settlement window is still open".into(),
        ));
    }

    let mut credits = vec![];
    let mut roots = vec![];
    for b in round.batches.iter_mut() {
        if b.status == BatchStatus::Pending {
            b.status = BatchStatus::Accepted;
            credits.push(Credit::of(b));
            let mut r = [0u8; 32];
            r.copy_from_slice(b.accepted_root.as_slice());
            roots.push(r);
        }
    }
    let n_credited = credits.len();
    let msgs = credit_batches(deps.storage, &deps.querier, &mut c, credits)?;
    if let Some(root) = merkle_root(&roots) {
        let root = HexBinary::from(root.to_vec());
        c.dataset_roots.push(root.clone());
        round.round_root = Some(root);
    }
    round.status = RoundStatus::Finalized;
    ROUNDS.save(deps.storage, (cid, round_n), &round)?;
    CAMPAIGNS.save(deps.storage, cid, &c)?;
    Ok(Response::new()
        .add_submessages(msgs)
        .add_attribute("action", "finalize_round")
        .add_attribute("cid", cid.to_string())
        .add_attribute("round", round_n.to_string())
        .add_attribute("batches_credited", n_credited.to_string()))
}

/// What crediting needs from a batch, copied out to avoid borrowing the round.
struct Credit {
    enrollment_id: u64,
    value: Uint128,
    submitted: u64,
    accepted: u64,
    gold: u64,
}

impl Credit {
    fn of(b: &BatchCredit) -> Self {
        Credit {
            enrollment_id: b.enrollment_id,
            value: b.value,
            submitted: b.submitted_count,
            accepted: b.accepted_count,
            gold: b.gold_count,
        }
    }
}

/// Moves accepted batches out of `escrow_pending`: fee to the fee collector,
/// reward to each worker's canonical address (one send per worker). A worker
/// whose address is no longer canonical, or whose send fails, keeps the reward
/// as `Earnings` for `PayOut`.
fn credit_batches(
    storage: &mut dyn Storage,
    querier: &cosmwasm_std::QuerierWrapper,
    c: &mut Campaign,
    credits: Vec<Credit>,
) -> Result<Vec<SubMsg>, ContractError> {
    let cid = c.id;
    let mut fee_total = Uint128::zero();
    let mut per_worker: Vec<(String, Addr, Uint128)> = vec![];

    for cr in credits {
        let did = ENROLLMENT_DIDS.load(storage, (cid, cr.enrollment_id))?;
        let mut e = ENROLLMENTS.load(storage, (cid, &did))?;

        c.ledger.escrow_pending -= cr.value;
        let fee = bps_floor(cr.value, c.fee_bps);
        c.ledger.fee_reserve -= fee;
        c.ledger.fees_total += fee;
        fee_total += fee;

        if e.tasks_credited == 0 && cr.accepted > 0 {
            c.stats.n_unique_humans += 1;
        }
        e.tasks_credited += cr.accepted;
        e.labels += cr.accepted - cr.gold;
        c.stats.max_labels_per_human = c.stats.max_labels_per_human.max(e.labels);
        c.stats.tasks_credited += cr.accepted;
        c.stats.gold_credited += cr.gold;
        c.stats.rows_settled += cr.submitted;
        ENROLLMENTS.save(storage, (cid, &did), &e)?;

        match per_worker.iter_mut().find(|(d, _, _)| *d == did) {
            Some(entry) => entry.2 += cr.value,
            None => per_worker.push((did, e.address, cr.value)),
        }
    }

    let mut msgs = vec![];
    for (did, addr, amount) in per_worker {
        if amount.is_zero() {
            continue;
        }
        let canonical = matches!(
            require_active_canonical(querier, addr.as_str()),
            Ok(ref rec) if rec.did == did
        );
        if canonical {
            let id = LAST_REPLY_ID.load(storage)? + 1;
            LAST_REPLY_ID.save(storage, &id)?;
            PENDING_PAYOUTS.save(
                storage,
                id,
                &PendingPayout {
                    cid,
                    did,
                    amount,
                },
            )?;
            c.ledger.paid_total += amount;
            msgs.push(SubMsg::reply_always(
                BankMsg::Send {
                    to_address: addr.to_string(),
                    amount: vec![Coin::new(amount.u128(), c.denom.clone())],
                },
                id,
            ));
        } else {
            add_earnings(storage, c, &did, amount)?;
        }
    }
    if !fee_total.is_zero() {
        let cfg = CONFIG.load(storage)?;
        msgs.push(SubMsg::new(BankMsg::Send {
            to_address: cfg.fee_collector.to_string(),
            amount: vec![Coin::new(fee_total.u128(), c.denom.clone())],
        }));
    }
    Ok(msgs)
}

fn add_earnings(
    storage: &mut dyn Storage,
    c: &mut Campaign,
    did: &str,
    amount: Uint128,
) -> StdResult<()> {
    c.ledger.earnings_outstanding += amount;
    EARNINGS.update(storage, (c.id, did), |e| -> StdResult<_> {
        Ok(e.unwrap_or_default() + amount)
    })?;
    Ok(())
}

fn pay_out(deps: DepsMut, cid: u64, did: String) -> Res {
    let mut c = load_campaign(deps.storage, cid)?;
    let amount = EARNINGS
        .may_load(deps.storage, (cid, &did))?
        .unwrap_or_default();
    if amount.is_zero() {
        return Err(ContractError::NothingToPay);
    }
    let e = ENROLLMENTS.load(deps.storage, (cid, &did))?;
    let rec = require_active_canonical(&deps.querier, e.address.as_str())?;
    if rec.did != did {
        return Err(ContractError::Unauthorized(
            "the enrolled address now belongs to a different ME ID".into(),
        ));
    }
    EARNINGS.remove(deps.storage, (cid, &did));
    c.ledger.earnings_outstanding -= amount;
    c.ledger.paid_total += amount;
    CAMPAIGNS.save(deps.storage, cid, &c)?;
    Ok(Response::new()
        .add_message(BankMsg::Send {
            to_address: e.address.to_string(),
            amount: vec![Coin::new(amount.u128(), c.denom)],
        })
        .add_attribute("action", "pay_out")
        .add_attribute("cid", cid.to_string())
        .add_attribute("did", did)
        .add_attribute("amount", amount))
}

/// The worker claims from the address their ME ID is bound to now. Moves the
/// seat there (future payouts follow it) and pays any held earnings.
fn claim(deps: DepsMut, info: MessageInfo, cid: u64) -> Res {
    let mut c = load_campaign(deps.storage, cid)?;
    let rec = require_active_canonical(&deps.querier, info.sender.as_str())?;
    let mut e = ENROLLMENTS
        .may_load(deps.storage, (cid, &rec.did))?
        .ok_or_else(|| {
            ContractError::Unauthorized(format!("ME ID {} has no seat in campaign {cid}", rec.did))
        })?;
    let amount = EARNINGS
        .may_load(deps.storage, (cid, &rec.did))?
        .unwrap_or_default();
    let moved = e.address != info.sender;
    if amount.is_zero() && !moved {
        return Err(ContractError::NothingToPay);
    }
    let mut res = Response::new()
        .add_attribute("action", "claim")
        .add_attribute("cid", cid.to_string())
        .add_attribute("did", rec.did.clone())
        .add_attribute("address", info.sender.to_string())
        .add_attribute("moved_from", if moved { e.address.as_str() } else { "" })
        .add_attribute("amount", amount);
    if moved {
        e.address = info.sender.clone();
        ENROLLMENTS.save(deps.storage, (cid, &rec.did), &e)?;
    }
    if !amount.is_zero() {
        EARNINGS.remove(deps.storage, (cid, &rec.did));
        c.ledger.earnings_outstanding -= amount;
        c.ledger.paid_total += amount;
        CAMPAIGNS.save(deps.storage, cid, &c)?;
        res = res.add_message(BankMsg::Send {
            to_address: info.sender.to_string(),
            amount: vec![Coin::new(amount.u128(), c.denom)],
        });
    }
    Ok(res)
}

#[allow(clippy::too_many_arguments)]
fn close_campaign(
    deps: DepsMut,
    env: Env,
    info: MessageInfo,
    cid: u64,
    gold_salt: HexBinary,
    gold_file_hash: HexBinary,
    gold_uri: String,
    stats_hash: Option<HexBinary>,
) -> Res {
    let c = load_open(deps.storage, cid)?;
    if info.sender != c.requester {
        return Err(ContractError::Unauthorized("only the requester".into()));
    }
    ensure_settled(&c)?;
    let now = env.block.time.seconds();
    if now <= c.timing.deadline + c.timing.proposal_grace && !c.ledger.escrow_available.is_zero()
    {
        return Err(ContractError::TooEarly(
            "close after the proposal grace period, or once every task is paid".into(),
        ));
    }
    if gold_salt.is_empty() || gold_salt.len() > 64 {
        return Err(ContractError::Invalid("gold_salt must be 1–64 bytes".into()));
    }
    hash32("gold_file_hash", &gold_file_hash)?;
    text("gold_uri", &gold_uri, MAX_TEXT)?;
    if let Some(h) = &stats_hash {
        hash32("stats_hash", h)?;
    }
    if gold_commitment(&gold_salt, &gold_file_hash).as_slice() != c.gold_commitment.as_slice() {
        return Err(ContractError::GoldMismatch);
    }
    close_out(
        deps.storage,
        c,
        now,
        Some((gold_file_hash, gold_uri)),
        stats_hash,
    )
}

fn force_close(deps: DepsMut, env: Env, cid: u64) -> Res {
    let c = load_open(deps.storage, cid)?;
    let now = env.block.time.seconds();
    if now <= c.timing.deadline + c.timing.grace {
        return Err(ContractError::TooEarly("force close opens after deadline + grace".into()));
    }
    ensure_settled(&c)?;
    close_out(deps.storage, c, now, None, None)
}

fn ensure_settled(c: &Campaign) -> Result<(), ContractError> {
    if !c.ledger.escrow_pending.is_zero() || !c.ledger.escrow_disputed.is_zero() {
        return Err(ContractError::Unsettled);
    }
    Ok(())
}

fn close_out(
    storage: &mut dyn Storage,
    mut c: Campaign,
    now: u64,
    gold: Option<(HexBinary, String)>,
    stats_hash: Option<HexBinary>,
) -> Res {
    let refund = c.ledger.escrow_available + c.ledger.fee_reserve;
    c.ledger.escrow_available = Uint128::zero();
    c.ledger.fee_reserve = Uint128::zero();
    c.ledger.refunded += refund;
    c.status = CampaignStatus::Closed;

    let s = &c.stats;
    let rows_rejected = s.rows_settled - s.tasks_credited;
    let denominator = s.rows_settled - s.gold_credited;
    let force_closed = gold.is_none();
    let (gold_file_hash, gold_uri) = match gold {
        Some((h, u)) => (Some(h), Some(u)),
        None => (None, None),
    };
    let cert = Certificate {
        cid: c.id,
        dataset_root: dataset_root(&c.dataset_roots).map(|r| HexBinary::from(r.to_vec())),
        dataset_roots: c.dataset_roots.clone(),
        item_root: c.item_root.clone(),
        n_labels: s.tasks_credited - s.gold_credited,
        n_unique_humans: s.n_unique_humans,
        max_labels_per_human: s.max_labels_per_human,
        rows_settled: s.rows_settled,
        rows_rejected,
        rejection_rate_bps: (rows_rejected * 10_000)
            .checked_div(denominator)
            .unwrap_or(0),
        gold_credited: s.gold_credited,
        min_kyc_level: c.min_kyc_level,
        license_id: c.license_id.clone(),
        assignee: c.assignee.clone(),
        terms_hash: c.terms_hash.clone(),
        terms_uri: c.terms_uri.clone(),
        gold_revealed: !force_closed,
        gold_file_hash,
        gold_uri,
        stats_hash,
        closed_at: now,
        force_closed,
    };
    CERTIFICATES.save(storage, c.id, &cert)?;
    CAMPAIGNS.save(storage, c.id, &c)?;

    let mut res = Response::new()
        .add_attribute("action", if force_closed { "force_close" } else { "close" })
        .add_attribute("cid", c.id.to_string())
        .add_attribute("refund", refund)
        .add_attribute(
            "dataset_root",
            cert.dataset_root.map(|r| r.to_hex()).unwrap_or_default(),
        );
    if !refund.is_zero() {
        res = res.add_message(BankMsg::Send {
            to_address: c.requester.to_string(),
            amount: vec![Coin::new(refund.u128(), c.denom)],
        });
    }
    Ok(res)
}

fn cancel_campaign(deps: DepsMut, info: MessageInfo, cid: u64) -> Res {
    let mut c = load_open(deps.storage, cid)?;
    if info.sender != c.requester {
        return Err(ContractError::Unauthorized("only the requester".into()));
    }
    if c.n_enrollments > 0 {
        return Err(ContractError::Invalid(
            "a campaign with enrollments can't be cancelled".into(),
        ));
    }
    let refund = c.ledger.escrow_available + c.ledger.fee_reserve;
    c.ledger.escrow_available = Uint128::zero();
    c.ledger.fee_reserve = Uint128::zero();
    c.ledger.refunded += refund;
    c.status = CampaignStatus::Cancelled;
    CAMPAIGNS.save(deps.storage, cid, &c)?;
    Ok(Response::new()
        .add_message(BankMsg::Send {
            to_address: c.requester.to_string(),
            amount: vec![Coin::new(refund.u128(), c.denom)],
        })
        .add_attribute("action", "cancel")
        .add_attribute("cid", cid.to_string())
        .add_attribute("refund", refund))
}

// ──────────────────────────────── reply ────────────────────────────────

/// A worker's reward send failed: keep the reward as `Earnings` instead of
/// failing the whole round.
#[cfg_attr(not(feature = "library"), entry_point)]
pub fn reply(deps: DepsMut, _env: Env, msg: Reply) -> Res {
    let p = PENDING_PAYOUTS.load(deps.storage, msg.id)?;
    PENDING_PAYOUTS.remove(deps.storage, msg.id);
    let mut res = Response::new().add_attribute("action", "payout_reply");
    if let SubMsgResult::Err(err) = msg.result {
        let mut c = load_campaign(deps.storage, p.cid)?;
        c.ledger.paid_total -= p.amount;
        add_earnings(deps.storage, &mut c, &p.did, p.amount)?;
        CAMPAIGNS.save(deps.storage, p.cid, &c)?;
        res = res
            .add_attribute("payout_failed", p.did)
            .add_attribute("error", err);
    }
    Ok(res)
}

// ──────────────────────────────── query ────────────────────────────────

#[cfg_attr(not(feature = "library"), entry_point)]
pub fn query(deps: Deps, env: Env, msg: QueryMsg) -> StdResult<Binary> {
    match msg {
        QueryMsg::Config {} => to_json_binary(&CONFIG.load(deps.storage)?),
        QueryMsg::Campaign { cid } => to_json_binary(&CAMPAIGNS.load(deps.storage, cid)?),
        QueryMsg::Campaigns { start_after, limit } => {
            let limit = limit.unwrap_or(10).min(30) as usize;
            let campaigns = CAMPAIGNS
                .range(
                    deps.storage,
                    start_after.map(Bound::exclusive),
                    None,
                    Order::Ascending,
                )
                .take(limit)
                .map(|r| r.map(|(_, c)| c))
                .collect::<StdResult<Vec<_>>>()?;
            to_json_binary(&CampaignsResponse { campaigns })
        }
        QueryMsg::Enrollment { cid, did } => {
            to_json_binary(&ENROLLMENTS.may_load(deps.storage, (cid, &did))?)
        }
        QueryMsg::EnrollmentById { cid, enrollment_id } => {
            let e = match ENROLLMENT_DIDS.may_load(deps.storage, (cid, enrollment_id))? {
                Some(did) => ENROLLMENTS.may_load(deps.storage, (cid, &did))?,
                None => None,
            };
            to_json_binary(&e)
        }
        QueryMsg::Round { cid, round } => to_json_binary(&ROUNDS.load(deps.storage, (cid, round))?),
        QueryMsg::Earnings { cid, did } => to_json_binary(
            &EARNINGS
                .may_load(deps.storage, (cid, &did))?
                .unwrap_or_default(),
        ),
        QueryMsg::Certificate { cid } => to_json_binary(&CERTIFICATES.may_load(deps.storage, cid)?),
        QueryMsg::RequesterStats { address } => {
            let a = deps.api.addr_validate(&address)?;
            to_json_binary(
                &REQUESTER_STATS
                    .may_load(deps.storage, &a)?
                    .unwrap_or_else(RequesterStats::default),
            )
        }
        QueryMsg::CanEnroll { cid, address } => {
            to_json_binary(&can_enroll(deps, &env, cid, &address))
        }
        QueryMsg::Enrollments {
            cid,
            start_after,
            limit,
        } => {
            let limit = limit.unwrap_or(30).min(100) as usize;
            let enrollments = ENROLLMENT_DIDS
                .prefix(cid)
                .range(
                    deps.storage,
                    start_after.map(Bound::exclusive),
                    None,
                    Order::Ascending,
                )
                .take(limit)
                .map(|r| r.and_then(|(_, did)| ENROLLMENTS.load(deps.storage, (cid, &did))))
                .collect::<StdResult<Vec<_>>>()?;
            to_json_binary(&EnrollmentsResponse { enrollments })
        }
        QueryMsg::Rounds {
            cid,
            start_after,
            limit,
        } => {
            let limit = limit.unwrap_or(5).min(10) as usize;
            let rounds = ROUNDS
                .prefix(cid)
                .range(
                    deps.storage,
                    start_after.map(Bound::exclusive),
                    None,
                    Order::Ascending,
                )
                .take(limit)
                .map(|r| r.map(|(_, round)| round))
                .collect::<StdResult<Vec<_>>>()?;
            to_json_binary(&RoundsResponse { rounds })
        }
        QueryMsg::EnrollPayload {
            cid,
            session_pubkey,
            terms_hash,
            nonce,
            expiry,
        } => to_json_binary(&EnrollPayloadResponse {
            payload: enroll_payload(
                &env.block.chain_id,
                env.contract.address.as_str(),
                cid,
                &session_pubkey,
                &terms_hash,
                &nonce,
                expiry,
            ),
            chain_id: env.block.chain_id.clone(),
            contract: env.contract.address.to_string(),
        }),
        QueryMsg::ReceiptHash {
            cid,
            enrollment_id,
            batch_seq,
            batch_root,
            submitted_count,
        } => to_json_binary(&HexBinary::from(
            receipt_hash(
                &env.block.chain_id,
                env.contract.address.as_str(),
                cid,
                enrollment_id,
                batch_seq,
                &batch_root,
                submitted_count,
            )
            .to_vec(),
        )),
    }
}

/// Same checks as `seat`, in the same order, reported instead of raised.
fn can_enroll(deps: Deps, env: &Env, cid: u64, address: &str) -> CanEnrollResponse {
    let r = CanEnrollResponse {
        ok: false,
        code: String::new(),
        reason: String::new(),
        did: None,
        kyc_level: None,
        min_kyc_level: None,
        enrollment_id: None,
    };
    let deny = |mut r: CanEnrollResponse, code: &str, reason: String| {
        r.code = code.into();
        r.reason = reason;
        r
    };
    if deps.api.addr_validate(address).is_err() {
        return deny(r, "bad_address", format!("{address} is not a valid address"));
    }
    let c = match CAMPAIGNS.may_load(deps.storage, cid) {
        Ok(Some(c)) => c,
        _ => return deny(r, "no_campaign", format!("campaign {cid} does not exist")),
    };
    let mut r = CanEnrollResponse {
        min_kyc_level: Some(c.min_kyc_level),
        ..r
    };
    if c.status != CampaignStatus::Open {
        return deny(r, "not_open", format!("campaign {cid} is closed"));
    }
    if env.block.time.seconds() > c.timing.deadline {
        return deny(r, "enrollment_closed", "enrollment has closed".into());
    }
    let rec = match query_did(&deps.querier, address) {
        Err(e) => return deny(r, "query_failed", e.to_string()),
        Ok(None) => return deny(r, "no_me_id", format!("{address} has no ME ID")),
        Ok(Some(rec)) => rec,
    };
    r.did = Some(rec.did.clone());
    r.kyc_level = Some(rec.kyc_level.as_u8());
    if rec.status != DidStatus::Active {
        return deny(r, "inactive", format!("ME ID {} is not active", rec.did));
    }
    if rec.address != address {
        return deny(
            r,
            "stale_address",
            format!("ME ID {} now belongs to {}; use that wallet", rec.did, rec.address),
        );
    }
    if let Ok(Some(e)) = ENROLLMENTS.may_load(deps.storage, (cid, &rec.did)) {
        r.enrollment_id = Some(e.enrollment_id);
        return deny(r, "already_enrolled", format!("ME ID {} is already enrolled", rec.did));
    }
    if rec.kyc_level.as_u8() < c.min_kyc_level {
        let reason = format!(
            "ME ID level {} is below this campaign's level {}",
            rec.kyc_level.as_u8(),
            c.min_kyc_level
        );
        return deny(r, "kyc_too_low", reason);
    }
    r.ok = true;
    r.code = "ok".into();
    r
}

// ─────────────────────────────── helpers ───────────────────────────────

fn load_campaign(storage: &dyn Storage, cid: u64) -> Result<Campaign, ContractError> {
    CAMPAIGNS
        .may_load(storage, cid)?
        .ok_or(ContractError::CampaignNotFound(cid))
}

fn load_open(storage: &dyn Storage, cid: u64) -> Result<Campaign, ContractError> {
    let c = load_campaign(storage, cid)?;
    if c.status != CampaignStatus::Open {
        return Err(ContractError::NotOpen(cid));
    }
    Ok(c)
}

fn load_round(storage: &dyn Storage, cid: u64, round: u64) -> Result<Round, ContractError> {
    ROUNDS
        .may_load(storage, (cid, round))?
        .ok_or(ContractError::RoundNotFound(round))
}

fn batch_mut(round: &mut Round, index: u32) -> Result<&mut BatchCredit, ContractError> {
    round
        .batches
        .get_mut(index as usize)
        .ok_or_else(|| ContractError::Invalid(format!("no batch at index {index}")))
}

pub(crate) fn bps_floor(amount: Uint128, bps: u16) -> Uint128 {
    amount.multiply_ratio(u128::from(bps), 10_000u128)
}

pub(crate) fn bps_ceil(amount: Uint128, bps: u16) -> Uint128 {
    let floor = bps_floor(amount, bps);
    if floor.multiply_ratio(10_000u128, 1u128) < amount.multiply_ratio(u128::from(bps), 1u128) {
        floor + Uint128::one()
    } else {
        floor
    }
}

/// Exactly one coin of `denom` equal to `expected`.
fn must_pay_exact(info: &MessageInfo, denom: &str, expected: Uint128) -> Result<(), ContractError> {
    match info.funds.as_slice() {
        [c] if c.denom == denom && c.amount == expected => Ok(()),
        _ => Err(ContractError::WrongFunds {
            expected,
            denom: denom.to_string(),
        }),
    }
}

/// Amount sent in `denom`; any other denom is refused.
fn paid_amount(info: &MessageInfo, denom: &str) -> Result<Uint128, ContractError> {
    match info.funds.as_slice() {
        [] => Ok(Uint128::zero()),
        [c] if c.denom == denom => Ok(c.amount),
        _ => Err(ContractError::Invalid(format!("only {denom} is accepted"))),
    }
}

fn text(name: &str, value: &str, max: usize) -> Result<(), ContractError> {
    if value.trim().is_empty() || value.len() > max {
        return Err(ContractError::Invalid(format!(
            "{name} must be 1–{max} bytes"
        )));
    }
    Ok(())
}

fn hash32(name: &str, value: &HexBinary) -> Result<(), ContractError> {
    if value.len() != 32 {
        return Err(ContractError::Invalid(format!("{name} must be 32 bytes")));
    }
    Ok(())
}
