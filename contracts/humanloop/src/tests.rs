use cosmwasm_std::testing::{mock_env, mock_info, MockApi, MockStorage};
use cosmwasm_std::{
    coins, from_json, BankMsg, Binary, Coin, CosmosMsg, Env, HexBinary, Order, OwnedDeps, Reply,
    Response, Storage, SubMsgResult, Timestamp, Uint128,
};
use k256::ecdsa::{signature::hazmat::PrehashSigner, Signature, SigningKey};
use me_id_gate::testing::{mock_dependencies_with_me_id, MeIdMockQuerier};
use me_id_gate::{addr_from_pubkey, adr36_sign_doc, GateError, KycLevel};

use crate::contract::{execute, instantiate, query, reply};
use crate::encoding::{
    accepted_root, dataset_root, enroll_payload, gold_commitment, merkle_root, receipt_hash,
    sha256,
};
use crate::msg::{
    BatchInput, CanEnrollResponse, EnrollPayloadResponse, EnrollmentsResponse, ExecuteMsg,
    InstantiateMsg, NewCampaign, QueryMsg, RoundsResponse,
};
use crate::state::{
    BatchStatus, Campaign, CampaignStatus, Certificate, ChallengeOutcome, RequesterStats, Round,
    TaskType, Timing,
};
use crate::ContractError;

type TestDeps = OwnedDeps<MockStorage, MockApi, MeIdMockQuerier>;

const OWNER: &str = "me1owner";
const OPERATOR: &str = "me1operator";
const FEES: &str = "me1feecollector";
const ARBITER: &str = "me1arbiter";
const REQUESTER: &str = "me1requester";
const STRANGER: &str = "me1stranger";
const DENOM: &str = "umec";

const T0: u64 = 1_800_000_000;
const DEADLINE: u64 = T0 + 1_000;
const PROPOSAL_GRACE: u64 = 500;
const WINDOW: u64 = 100;
const RESOLVE_TIMEOUT: u64 = 200;
const GRACE: u64 = 1_000;
const REWARD: u128 = 1_000;
const FEE_BPS: u16 = 1_000; // 10%
const BOND_BPS: u16 = 1_000; // 10% of the batch value

// ───────────────────────────── fixtures ─────────────────────────────

struct Worker {
    sk: SigningKey,
    pk: Vec<u8>,
    addr: String,
    session: SigningKey,
    session_pk: Vec<u8>,
    did: String,
}

fn compressed(sk: &SigningKey) -> Vec<u8> {
    sk.verifying_key().to_encoded_point(true).as_bytes().to_vec()
}

fn worker(n: u8) -> Worker {
    let sk = SigningKey::from_bytes(&[n; 32].into()).unwrap();
    let session = SigningKey::from_bytes(&[n + 100; 32].into()).unwrap();
    let pk = compressed(&sk);
    Worker {
        addr: addr_from_pubkey(&pk).unwrap(),
        pk,
        session_pk: compressed(&session),
        sk,
        session,
        did: format!("26111{n:08}"),
    }
}

fn sign_prehash(sk: &SigningKey, hash: &[u8]) -> Vec<u8> {
    let sig: Signature = sk.sign_prehash(hash).unwrap();
    sig.normalize_s().unwrap_or(sig).to_bytes().to_vec()
}

fn hex32(seed: &str) -> HexBinary {
    HexBinary::from(sha256(seed.as_bytes()).to_vec())
}

fn terms() -> HexBinary {
    hex32("terms v1")
}

const GOLD_SALT: &[u8] = b"salt-123";

fn gold_file_hash() -> HexBinary {
    hex32("gold file")
}

fn env_at(t: u64) -> Env {
    let mut e = mock_env();
    e.block.time = Timestamp::from_seconds(t);
    e
}

fn new_campaign(max_tasks: u64, per_worker: u64) -> NewCampaign {
    NewCampaign {
        task_type: TaskType::Preference,
        title: "Which answer is more helpful?".into(),
        item_root: hex32("items"),
        spec_uri: "ipfs://spec".into(),
        terms_hash: terms(),
        terms_uri: "ipfs://terms".into(),
        license_id: "CC-BY-4.0".into(),
        assignee: "Requester Lab".into(),
        reward_per_task: Uint128::new(REWARD),
        max_tasks,
        max_tasks_per_worker: per_worker,
        min_kyc_level: 2,
        timing: Timing {
            deadline: DEADLINE,
            proposal_grace: PROPOSAL_GRACE,
            settlement_window: WINDOW,
            resolve_timeout: RESOLVE_TIMEOUT,
            grace: GRACE,
        },
        challenge_bond_bps: BOND_BPS,
        gold_commitment: HexBinary::from(
            gold_commitment(GOLD_SALT, &gold_file_hash()).to_vec(),
        ),
        arbiter: None,
    }
}

fn funding(max_tasks: u64) -> u128 {
    let base = REWARD * max_tasks as u128;
    base + base * FEE_BPS as u128 / 10_000
}

/// Contract with one campaign (cid 1: 100 tasks, 40 per worker) and the given
/// workers registered in the mock ME ID module.
fn setup(workers: &[(&Worker, KycLevel)]) -> TestDeps {
    let mut deps = mock_dependencies_with_me_id();
    for (w, level) in workers {
        deps.querier.set_did(&w.addr, &w.did, &w.addr, *level, true);
    }
    instantiate(
        deps.as_mut(),
        env_at(T0),
        mock_info(OWNER, &[]),
        InstantiateMsg {
            config_owner: None,
            default_operator: OPERATOR.into(),
            fee_collector: FEES.into(),
            fee_bps: FEE_BPS,
            max_escrow_per_campaign: Uint128::new(1_000_000),
            arbiters: vec![ARBITER.into()],
            denom: None,
        },
    )
    .unwrap();
    create(&mut deps, 100, 40).unwrap();
    deps
}

fn create(deps: &mut TestDeps, max_tasks: u64, per_worker: u64) -> Result<Response, ContractError> {
    run(
        deps,
        T0,
        REQUESTER,
        &coins(funding(max_tasks), DENOM),
        ExecuteMsg::CreateCampaign {
            campaign: new_campaign(max_tasks, per_worker),
        },
    )
}

/// Executes like a chain transaction: on error, every write is rolled back.
fn run(
    deps: &mut TestDeps,
    t: u64,
    sender: &str,
    funds: &[Coin],
    msg: ExecuteMsg,
) -> Result<Response, ContractError> {
    let snapshot: Vec<(Vec<u8>, Vec<u8>)> =
        deps.storage.range(None, None, Order::Ascending).collect();
    let res = execute(deps.as_mut(), env_at(t), mock_info(sender, funds), msg);
    if res.is_err() {
        let mut restored = MockStorage::new();
        for (k, v) in snapshot {
            restored.set(&k, &v);
        }
        deps.storage = restored;
    }
    res
}

fn exec(deps: &mut TestDeps, t: u64, sender: &str, msg: ExecuteMsg) -> Result<Response, ContractError> {
    run(deps, t, sender, &[], msg)
}

fn exec_with(
    deps: &mut TestDeps,
    t: u64,
    sender: &str,
    amount: u128,
    msg: ExecuteMsg,
) -> Result<Response, ContractError> {
    run(deps, t, sender, &coins(amount, DENOM), msg)
}

fn enroll_msg(w: &Worker, cid: u64, session_pk: &[u8], expiry: u64, terms: HexBinary) -> ExecuteMsg {
    let env = mock_env();
    let nonce = "nonce-0001";
    // The worker always signs over their own session key; callers may swap
    // `session_pk` afterwards to simulate a relayer substituting a key.
    let payload = enroll_payload(
        &env.block.chain_id,
        env.contract.address.as_str(),
        cid,
        &w.session_pk,
        &terms,
        nonce,
        expiry,
    );
    let doc = adr36_sign_doc(&w.addr, payload.as_bytes());
    ExecuteMsg::EnrollFor {
        cid,
        worker_pubkey: Binary::from(w.pk.clone()),
        session_pubkey: Binary::from(session_pk.to_vec()),
        terms_hash: terms,
        nonce: nonce.into(),
        expiry,
        signature: Binary::from(sign_prehash(&w.sk, &sha256(&doc))),
    }
}

fn enroll(deps: &mut TestDeps, w: &Worker) -> Result<Response, ContractError> {
    enroll_cid(deps, w, 1)
}

fn enroll_cid(deps: &mut TestDeps, w: &Worker, cid: u64) -> Result<Response, ContractError> {
    let msg = enroll_msg(w, cid, &w.session_pk, T0 + 600, terms());
    exec(deps, T0 + 10, OPERATOR, msg)
}

fn batch_signed_by(
    signer: &SigningKey,
    cid: u64,
    eid: u64,
    seq: u64,
    submitted: u64,
    accepted: u64,
    gold: u64,
) -> BatchInput {
    let env = mock_env();
    let batch_root = hex32(&format!("batch {cid} {eid} {seq}"));
    let rh = receipt_hash(
        &env.block.chain_id,
        env.contract.address.as_str(),
        cid,
        eid,
        seq,
        &batch_root,
        submitted,
    );
    BatchInput {
        enrollment_id: eid,
        batch_seq: seq,
        batch_root,
        submitted_count: submitted,
        accepted_count: accepted,
        gold_count: gold,
        accepted_subtree: hex32(&format!("accepted {cid} {eid} {seq}")),
        receipt_sig: Binary::from(sign_prehash(signer, &rh)),
    }
}

fn batch(w: &Worker, eid: u64, seq: u64, submitted: u64, accepted: u64, gold: u64) -> BatchInput {
    batch_signed_by(&w.session, 1, eid, seq, submitted, accepted, gold)
}

fn propose(deps: &mut TestDeps, t: u64, batches: Vec<BatchInput>) -> Result<Response, ContractError> {
    exec(deps, t, OPERATOR, ExecuteMsg::ProposeRound { cid: 1, batches })
}

fn campaign(deps: &TestDeps, cid: u64) -> Campaign {
    from_json(query(deps.as_ref(), mock_env(), QueryMsg::Campaign { cid }).unwrap()).unwrap()
}

fn round(deps: &TestDeps, n: u64) -> Round {
    from_json(query(deps.as_ref(), mock_env(), QueryMsg::Round { cid: 1, round: n }).unwrap())
        .unwrap()
}

fn certificate(deps: &TestDeps) -> Option<Certificate> {
    from_json(query(deps.as_ref(), mock_env(), QueryMsg::Certificate { cid: 1 }).unwrap()).unwrap()
}

fn earnings(deps: &TestDeps, did: &str) -> Uint128 {
    from_json(
        query(
            deps.as_ref(),
            mock_env(),
            QueryMsg::Earnings {
                cid: 1,
                did: did.into(),
            },
        )
        .unwrap(),
    )
    .unwrap()
}

/// The conservation invariant: every funded unit is in exactly one bucket.
fn assert_ledger(deps: &TestDeps) {
    let c = campaign(deps, 1);
    assert_eq!(c.ledger.accounted(), c.ledger.funded, "ledger: {:?}", c.ledger);
}

fn sends(res: &Response) -> Vec<(String, u128)> {
    res.messages
        .iter()
        .filter_map(|m| match &m.msg {
            CosmosMsg::Bank(BankMsg::Send { to_address, amount }) => {
                Some((to_address.clone(), amount[0].amount.u128()))
            }
            _ => None,
        })
        .collect()
}

fn ok_replies(deps: &mut TestDeps, res: &Response) {
    for m in res.messages.iter().filter(|m| m.id != 0) {
        reply(
            deps.as_mut(),
            mock_env(),
            Reply {
                id: m.id,
                result: SubMsgResult::Ok(cosmwasm_std::SubMsgResponse {
                    events: vec![],
                    data: None,
                }),
            },
        )
        .unwrap();
    }
}

fn close_msg() -> ExecuteMsg {
    ExecuteMsg::CloseCampaign {
        cid: 1,
        gold_salt: HexBinary::from(GOLD_SALT),
        gold_file_hash: gold_file_hash(),
        gold_uri: "ipfs://gold".into(),
        stats_hash: Some(hex32("stats")),
    }
}

// ───────────────────────────── happy path ─────────────────────────────

#[test]
fn full_campaign_lifecycle() {
    let (w1, w2) = (worker(1), worker(2));
    let mut deps = setup(&[(&w1, KycLevel::Two), (&w2, KycLevel::Two)]);
    assert_ledger(&deps);

    let res = enroll(&mut deps, &w1).unwrap();
    assert!(res.attributes.iter().any(|a| a.key == "did" && a.value == w1.did));
    enroll(&mut deps, &w2).unwrap();

    let b1 = batch(&w1, 1, 1, 10, 9, 1);
    let b2 = batch(&w1, 1, 2, 5, 5, 0);
    let b3 = batch(&w2, 2, 1, 10, 8, 1);
    let roots: Vec<[u8; 32]> = [&b1, &b2, &b3]
        .iter()
        .map(|b| accepted_root(b.accepted_count, &b.accepted_subtree))
        .collect();
    let proposed_at = T0 + 100;
    propose(&mut deps, proposed_at, vec![b1, b2, b3]).unwrap();
    let c = campaign(&deps, 1);
    assert_eq!(c.ledger.escrow_pending.u128(), 22 * REWARD);
    assert_ledger(&deps);

    // The requester's review window must pass first.
    let early = exec(&mut deps, proposed_at + WINDOW - 1, STRANGER, ExecuteMsg::FinalizeRound { cid: 1, round: 1 });
    assert!(matches!(early, Err(ContractError::TooEarly(_))));

    let res = exec(&mut deps, proposed_at + WINDOW, STRANGER, ExecuteMsg::FinalizeRound { cid: 1, round: 1 }).unwrap();
    assert_eq!(
        sends(&res),
        vec![
            (w1.addr.clone(), 14 * REWARD),
            (w2.addr.clone(), 8 * REWARD),
            (FEES.to_string(), 22 * REWARD / 10),
        ]
    );
    ok_replies(&mut deps, &res);
    assert_ledger(&deps);

    let r = round(&deps, 1);
    assert!(r.batches.iter().all(|b| b.status == BatchStatus::Accepted));
    let round_root = merkle_root(&roots).unwrap();
    assert_eq!(r.round_root.unwrap().as_slice(), round_root);

    let c = campaign(&deps, 1);
    assert_eq!(c.stats.tasks_credited, 22);
    assert_eq!(c.stats.gold_credited, 2);
    assert_eq!(c.stats.n_unique_humans, 2);
    assert_eq!(c.stats.max_labels_per_human, 13);
    assert_eq!(c.ledger.paid_total.u128(), 22 * REWARD);

    // Closing early is only allowed once all escrow is used.
    let early = exec(&mut deps, DEADLINE, REQUESTER, close_msg());
    assert!(matches!(early, Err(ContractError::TooEarly(_))));

    let close_at = DEADLINE + PROPOSAL_GRACE + 1;
    let res = exec(&mut deps, close_at, REQUESTER, close_msg()).unwrap();
    let refund = 78 * REWARD + (100 * REWARD / 10 - 22 * REWARD / 10);
    assert_eq!(sends(&res), vec![(REQUESTER.to_string(), refund)]);
    assert_ledger(&deps);
    assert_eq!(campaign(&deps, 1).status, CampaignStatus::Closed);

    let cert = certificate(&deps).unwrap();
    assert_eq!(cert.n_labels, 20);
    assert_eq!(cert.n_unique_humans, 2);
    assert_eq!(cert.rows_settled, 25);
    assert_eq!(cert.rows_rejected, 3);
    assert_eq!(cert.rejection_rate_bps, 3 * 10_000 / 23);
    assert!(cert.gold_revealed);
    assert!(!cert.force_closed);
    let expected_root = dataset_root(&[HexBinary::from(round_root.to_vec())]).unwrap();
    assert_eq!(cert.dataset_root.unwrap().as_slice(), expected_root);

    // Nothing more can happen to a closed campaign.
    assert!(matches!(enroll(&mut deps, &worker(3)), Err(ContractError::NotOpen(1))));
}

// ───────────────────────────── enrollment ─────────────────────────────

#[test]
fn enrollment_requires_a_verified_unique_human() {
    let (w1, w2, w3) = (worker(1), worker(2), worker(3));
    let unverified = worker(4);
    let mut deps = setup(&[(&w1, KycLevel::Two), (&w2, KycLevel::One)]);
    // w3 is a second wallet of w1's ME ID, i.e. a stale mapping.
    deps.querier.set_did(&w3.addr, &w1.did, &w1.addr, KycLevel::Two, true);

    assert_eq!(
        enroll(&mut deps, &unverified),
        Err(ContractError::Gate(GateError::NotVerified {
            address: unverified.addr.clone()
        }))
    );
    assert_eq!(
        enroll(&mut deps, &w2),
        Err(ContractError::Gate(GateError::KycTooLow { have: 1, need: 2 }))
    );
    assert!(matches!(
        enroll(&mut deps, &w3),
        Err(ContractError::Gate(GateError::StaleAddress { .. }))
    ));

    enroll(&mut deps, &w1).unwrap();
    assert_eq!(
        enroll(&mut deps, &w1),
        Err(ContractError::AlreadyEnrolled {
            cid: 1,
            did: w1.did.clone()
        })
    );
    assert_eq!(campaign(&deps, 1).n_enrollments, 1);
}

#[test]
fn enrollment_signature_is_rebuilt_by_the_contract() {
    let (w1, w2) = (worker(1), worker(2));
    let mut deps = setup(&[(&w1, KycLevel::Two), (&w2, KycLevel::Two)]);

    // A relayer swapping in its own session key breaks the worker's signature.
    let swapped = enroll_msg(&w1, 1, &w2.session_pk, T0 + 600, terms());
    assert_eq!(
        exec(&mut deps, T0 + 10, OPERATOR, swapped),
        Err(ContractError::Gate(GateError::InvalidSignature))
    );

    // Terms the worker never saw.
    let other_terms = enroll_msg(&w1, 1, &w1.session_pk, T0 + 600, hex32("other terms"));
    assert_eq!(exec(&mut deps, T0 + 10, OPERATOR, other_terms), Err(ContractError::TermsMismatch));

    // Expired signature, and enrolling after the deadline.
    let expired = enroll_msg(&w1, 1, &w1.session_pk, T0 + 5, terms());
    assert!(matches!(exec(&mut deps, T0 + 10, OPERATOR, expired), Err(ContractError::TooLate(_))));
    let late = enroll_msg(&w1, 1, &w1.session_pk, DEADLINE + 600, terms());
    assert!(matches!(exec(&mut deps, DEADLINE + 1, OPERATOR, late), Err(ContractError::TooLate(_))));

    // Only the operator or the worker may submit it.
    let msg = enroll_msg(&w1, 1, &w1.session_pk, T0 + 600, terms());
    assert!(matches!(exec(&mut deps, T0 + 10, STRANGER, msg.clone()), Err(ContractError::Unauthorized(_))));
    exec(&mut deps, T0 + 10, &w1.addr, msg).unwrap();
}

#[test]
fn workers_can_enroll_with_their_own_transaction() {
    let (w1, w2) = (worker(1), worker(2));
    let unverified = worker(4);
    let mut deps = setup(&[(&w1, KycLevel::Two), (&w2, KycLevel::One)]);
    let msg = |w: &Worker, terms: HexBinary| ExecuteMsg::Enroll {
        cid: 1,
        session_pubkey: Binary::from(w.session_pk.clone()),
        terms_hash: terms,
    };

    // The ME ID gate applies exactly as for relayed enrollment.
    assert!(matches!(
        exec(&mut deps, T0 + 10, &unverified.addr, msg(&unverified, terms())),
        Err(ContractError::Gate(GateError::NotVerified { .. }))
    ));
    assert_eq!(
        exec(&mut deps, T0 + 10, &w2.addr, msg(&w2, terms())),
        Err(ContractError::Gate(GateError::KycTooLow { have: 1, need: 2 }))
    );
    assert_eq!(
        exec(&mut deps, T0 + 10, &w1.addr, msg(&w1, hex32("other terms"))),
        Err(ContractError::TermsMismatch)
    );
    assert!(matches!(
        exec(&mut deps, DEADLINE + 1, &w1.addr, msg(&w1, terms())),
        Err(ContractError::TooLate(_))
    ));

    let res = exec(&mut deps, T0 + 10, &w1.addr, msg(&w1, terms())).unwrap();
    assert!(res.attributes.iter().any(|a| a.key == "via" && a.value == "self"));
    // One seat per ME ID, whichever path is used.
    assert!(matches!(enroll(&mut deps, &w1), Err(ContractError::AlreadyEnrolled { .. })));
    assert!(matches!(
        exec(&mut deps, T0 + 10, &w1.addr, msg(&w1, terms())),
        Err(ContractError::AlreadyEnrolled { .. })
    ));

    // The self-enrolled worker's receipts are credited like any other.
    propose(&mut deps, T0 + 100, vec![batch(&w1, 1, 1, 3, 3, 0)]).unwrap();
    let res = exec(&mut deps, T0 + 100 + WINDOW, STRANGER, ExecuteMsg::FinalizeRound { cid: 1, round: 1 }).unwrap();
    assert_eq!(sends(&res)[0], (w1.addr.clone(), 3 * REWARD));
    assert_ledger(&deps);
}

#[test]
fn enroll_payload_query_matches_what_the_contract_verifies() {
    let w1 = worker(1);
    let deps = setup(&[(&w1, KycLevel::Two)]);
    let env = mock_env();
    let res: EnrollPayloadResponse = from_json(
        query(
            deps.as_ref(),
            env.clone(),
            QueryMsg::EnrollPayload {
                cid: 1,
                session_pubkey: Binary::from(w1.session_pk.clone()),
                terms_hash: terms(),
                nonce: "nonce-0001".into(),
                expiry: T0 + 600,
            },
        )
        .unwrap(),
    )
    .unwrap();
    assert_eq!(
        res.payload,
        enroll_payload(&env.block.chain_id, env.contract.address.as_str(), 1, &w1.session_pk, &terms(), "nonce-0001", T0 + 600)
    );
    assert!(res.payload.starts_with(r#"{"chain_id":"#));
}

// ───────────────────────────── receipts ─────────────────────────────

#[test]
fn rounds_require_valid_worker_receipts_and_respect_caps() {
    let (w1, w2) = (worker(1), worker(2));
    let mut deps = setup(&[(&w1, KycLevel::Two), (&w2, KycLevel::Two)]);
    enroll(&mut deps, &w1).unwrap();
    enroll(&mut deps, &w2).unwrap();
    let t = T0 + 100;

    // Signed by the wrong key (the worker's main key, not the session key).
    let forged = batch_signed_by(&w1.sk, 1, 1, 1, 10, 10, 0);
    assert_eq!(
        propose(&mut deps, t, vec![forged]),
        Err(ContractError::BadReceipt { enrollment_id: 1, batch_seq: 1 })
    );

    // A receipt for one worker can't be credited to another enrollment.
    let mut misattributed = batch(&w1, 1, 1, 10, 10, 0);
    misattributed.enrollment_id = 2;
    assert!(matches!(propose(&mut deps, t, vec![misattributed]), Err(ContractError::BadReceipt { .. })));

    // High-S twin of a valid signature.
    let mut high_s = batch(&w1, 1, 1, 10, 10, 0);
    high_s.receipt_sig = Binary::from(malleate(&high_s.receipt_sig));
    assert!(matches!(propose(&mut deps, t, vec![high_s]), Err(ContractError::BadReceipt { .. })));

    // Counts must be consistent.
    let bad_counts = batch(&w1, 1, 1, 10, 11, 0);
    assert!(matches!(propose(&mut deps, t, vec![bad_counts]), Err(ContractError::Invalid(_))));

    // Each batch only once, even inside one round.
    assert_eq!(
        propose(&mut deps, t, vec![batch(&w1, 1, 1, 10, 10, 0), batch(&w1, 1, 1, 10, 10, 0)]),
        Err(ContractError::BatchAlreadyProposed { enrollment_id: 1, batch_seq: 1 })
    );

    // Per-worker cap (40).
    assert!(matches!(
        propose(&mut deps, t, vec![batch(&w1, 1, 1, 30, 30, 0), batch(&w1, 1, 2, 11, 11, 0)]),
        Err(ContractError::Cap(_))
    ));

    // Operator only.
    assert!(matches!(
        exec(&mut deps, t, STRANGER, ExecuteMsg::ProposeRound { cid: 1, batches: vec![batch(&w1, 1, 1, 10, 10, 0)] }),
        Err(ContractError::Unauthorized(_))
    ));

    propose(&mut deps, t, vec![batch(&w1, 1, 1, 10, 10, 0)]).unwrap();
    assert!(matches!(
        propose(&mut deps, t, vec![batch(&w1, 1, 1, 10, 10, 0)]),
        Err(ContractError::BatchAlreadyProposed { .. })
    ));
    assert_ledger(&deps);
}

#[test]
fn escrow_can_not_be_overcommitted() {
    let (w1, w2) = (worker(1), worker(2));
    let mut deps = setup(&[(&w1, KycLevel::Two), (&w2, KycLevel::Two)]);
    create(&mut deps, 10, 10).unwrap(); // cid 2: 10 tasks in total
    enroll_cid(&mut deps, &w1, 2).unwrap();
    enroll_cid(&mut deps, &w2, 2).unwrap();
    let t = T0 + 100;
    let b1 = batch_signed_by(&w1.session, 2, 1, 1, 6, 6, 0);
    let b2 = batch_signed_by(&w2.session, 2, 2, 1, 6, 6, 0);
    let res = exec(&mut deps, t, OPERATOR, ExecuteMsg::ProposeRound { cid: 2, batches: vec![b1, b2] });
    assert!(matches!(res, Err(ContractError::InsufficientEscrow { .. })));
}

// ───────────────────────────── disputes ─────────────────────────────

fn disputed_setup() -> (TestDeps, Worker, Worker) {
    let (w1, w2) = (worker(1), worker(2));
    let mut deps = setup(&[(&w1, KycLevel::Two), (&w2, KycLevel::Two)]);
    enroll(&mut deps, &w1).unwrap();
    enroll(&mut deps, &w2).unwrap();
    propose(&mut deps, T0 + 100, vec![batch(&w1, 1, 1, 10, 10, 0), batch(&w2, 2, 1, 10, 10, 0)]).unwrap();
    (deps, w1, w2)
}

fn challenge(rows: Vec<u32>) -> ExecuteMsg {
    ExecuteMsg::ChallengeBatch {
        cid: 1,
        round: 1,
        index: 0,
        rows,
        reason: "copied answers".into(),
    }
}

const BOND: u128 = 10 * REWARD / 10;

#[test]
fn challenges_need_a_bond_cited_rows_and_the_window() {
    let (mut deps, _, _) = disputed_setup();
    let t = T0 + 150;
    assert!(matches!(exec(&mut deps, t, REQUESTER, challenge(vec![1])), Err(ContractError::WrongFunds { .. })));
    assert!(matches!(exec_with(&mut deps, t, REQUESTER, BOND, challenge(vec![])), Err(ContractError::Invalid(_))));
    assert!(matches!(exec_with(&mut deps, t, REQUESTER, BOND, challenge(vec![10])), Err(ContractError::Invalid(_))));
    assert!(matches!(exec_with(&mut deps, t, STRANGER, BOND, challenge(vec![1])), Err(ContractError::Unauthorized(_))));
    assert!(matches!(
        exec_with(&mut deps, T0 + 100 + WINDOW, REQUESTER, BOND, challenge(vec![1])),
        Err(ContractError::TooLate(_))
    ));

    exec_with(&mut deps, t, REQUESTER, BOND, challenge(vec![1, 3])).unwrap();
    assert!(matches!(
        exec_with(&mut deps, t, REQUESTER, BOND, challenge(vec![2])),
        Err(ContractError::BatchState(_))
    ));
    let c = campaign(&deps, 1);
    assert_eq!(c.ledger.escrow_disputed.u128(), 10 * REWARD);
    assert_eq!(c.ledger.bonds_held.u128(), BOND);
    assert_ledger(&deps);
}

#[test]
fn upheld_challenge_rejects_the_batch_and_refunds_the_bond() {
    let (mut deps, _, w2) = disputed_setup();
    exec_with(&mut deps, T0 + 150, REQUESTER, BOND, challenge(vec![1])).unwrap();

    // Finalizing pays the undisputed batch only.
    let res = exec(&mut deps, T0 + 100 + WINDOW, STRANGER, ExecuteMsg::FinalizeRound { cid: 1, round: 1 }).unwrap();
    assert_eq!(sends(&res), vec![(w2.addr.clone(), 10 * REWARD), (FEES.to_string(), REWARD)]);

    let resolve = ExecuteMsg::Resolve { cid: 1, round: 1, index: 0, upheld: true };
    assert!(matches!(exec(&mut deps, T0 + 250, STRANGER, resolve.clone()), Err(ContractError::Unauthorized(_))));
    let res = exec(&mut deps, T0 + 250, ARBITER, resolve).unwrap();
    assert_eq!(sends(&res), vec![(REQUESTER.to_string(), BOND)]);

    let r = round(&deps, 1);
    assert_eq!(r.batches[0].status, BatchStatus::Rejected);
    assert_eq!(r.batches[0].challenge.as_ref().unwrap().outcome, Some(ChallengeOutcome::Upheld));
    let c = campaign(&deps, 1);
    assert_eq!(c.ledger.escrow_available.u128(), 90 * REWARD);
    assert_eq!(c.ledger.bonds_held.u128(), 0);
    assert_eq!(c.stats.rows_settled, 20);
    assert_eq!(c.stats.tasks_credited, 10);
    assert_eq!(c.dataset_roots.len(), 1);
    assert_ledger(&deps);

    let rs: RequesterStats = from_json(
        query(deps.as_ref(), mock_env(), QueryMsg::RequesterStats { address: REQUESTER.into() }).unwrap(),
    )
    .unwrap();
    assert_eq!((rs.challenges, rs.upheld), (1, 1));
}

#[test]
fn dismissed_challenge_pays_the_worker_and_forfeits_the_bond() {
    let (mut deps, w1, w2) = disputed_setup();
    exec_with(&mut deps, T0 + 150, REQUESTER, BOND, challenge(vec![1])).unwrap();

    // Ruled before the window closes: the bond goes to the worker and the
    // batch returns to pending.
    let res = exec(&mut deps, T0 + 160, ARBITER, ExecuteMsg::Resolve { cid: 1, round: 1, index: 0, upheld: false }).unwrap();
    assert_eq!(sends(&res), vec![(w1.addr.clone(), BOND)]);
    assert_eq!(round(&deps, 1).batches[0].status, BatchStatus::Pending);
    assert_ledger(&deps);

    let res = exec(&mut deps, T0 + 100 + WINDOW, STRANGER, ExecuteMsg::FinalizeRound { cid: 1, round: 1 }).unwrap();
    assert_eq!(
        sends(&res),
        vec![(w1.addr.clone(), 10 * REWARD), (w2.addr.clone(), 10 * REWARD), (FEES.to_string(), 2 * REWARD)]
    );
    assert_ledger(&deps);
}

#[test]
fn arbiter_timeout_pays_the_worker_after_finalization() {
    let (mut deps, w1, w2) = disputed_setup();
    exec_with(&mut deps, T0 + 150, REQUESTER, BOND, challenge(vec![1])).unwrap();
    let res = exec(&mut deps, T0 + 100 + WINDOW, STRANGER, ExecuteMsg::FinalizeRound { cid: 1, round: 1 }).unwrap();
    assert_eq!(sends(&res)[0], (w2.addr.clone(), 10 * REWARD));

    let timeout = ExecuteMsg::ResolveTimeout { cid: 1, round: 1, index: 0 };
    assert!(matches!(
        exec(&mut deps, T0 + 150 + RESOLVE_TIMEOUT - 1, STRANGER, timeout.clone()),
        Err(ContractError::TooEarly(_))
    ));
    let res = exec(&mut deps, T0 + 150 + RESOLVE_TIMEOUT, STRANGER, timeout).unwrap();
    assert_eq!(
        sends(&res),
        vec![(w1.addr.clone(), 10 * REWARD), (FEES.to_string(), REWARD), (REQUESTER.to_string(), BOND)]
    );
    let c = campaign(&deps, 1);
    assert_eq!(c.dataset_roots.len(), 2, "the late batch gets its own root");
    let r = round(&deps, 1);
    assert!(r.batches[0].late, "settled after finalization");
    assert!(!r.batches[1].late);
    assert_eq!(c.dataset_roots[1], r.batches[0].accepted_root);
    assert_eq!(c.stats.tasks_credited, 20);
    assert_ledger(&deps);

    // A settled dispute can't be settled again.
    assert!(matches!(
        exec(&mut deps, T0 + 2_000, ARBITER, ExecuteMsg::Resolve { cid: 1, round: 1, index: 0, upheld: true }),
        Err(ContractError::BatchState(_))
    ));
}

// ───────────────────────────── payouts ─────────────────────────────

#[test]
fn failed_send_becomes_earnings_that_anyone_can_pay_out() {
    let w1 = worker(1);
    let mut deps = setup(&[(&w1, KycLevel::Two)]);
    enroll(&mut deps, &w1).unwrap();
    propose(&mut deps, T0 + 100, vec![batch(&w1, 1, 1, 5, 5, 0)]).unwrap();
    let res = exec(&mut deps, T0 + 100 + WINDOW, STRANGER, ExecuteMsg::FinalizeRound { cid: 1, round: 1 }).unwrap();
    let id = res.messages.iter().find(|m| m.id != 0).unwrap().id;

    reply(deps.as_mut(), mock_env(), Reply { id, result: SubMsgResult::Err("send failed".into()) }).unwrap();
    assert_eq!(earnings(&deps, &w1.did).u128(), 5 * REWARD);
    let c = campaign(&deps, 1);
    assert_eq!(c.ledger.paid_total.u128(), 0);
    assert_ledger(&deps);

    let pay = ExecuteMsg::PayOut { cid: 1, did: w1.did.clone() };
    let res = exec(&mut deps, T0 + 300, STRANGER, pay.clone()).unwrap();
    assert_eq!(sends(&res), vec![(w1.addr.clone(), 5 * REWARD)]);
    assert_eq!(earnings(&deps, &w1.did).u128(), 0);
    assert_eq!(exec(&mut deps, T0 + 300, STRANGER, pay), Err(ContractError::NothingToPay));
    assert_ledger(&deps);
}

#[test]
fn stale_address_is_never_paid() {
    let w1 = worker(1);
    let new_wallet = worker(9);
    let mut deps = setup(&[(&w1, KycLevel::Two)]);
    enroll(&mut deps, &w1).unwrap();
    propose(&mut deps, T0 + 100, vec![batch(&w1, 1, 1, 5, 5, 0)]).unwrap();

    // The worker re-does KYC with a new wallet before the round is paid.
    deps.querier.rekyc(&w1.addr, &new_wallet.addr);
    let res = exec(&mut deps, T0 + 100 + WINDOW, STRANGER, ExecuteMsg::FinalizeRound { cid: 1, round: 1 }).unwrap();
    assert_eq!(sends(&res), vec![(FEES.to_string(), REWARD / 2)]);
    assert_eq!(earnings(&deps, &w1.did).u128(), 5 * REWARD);
    assert!(matches!(
        exec(&mut deps, T0 + 300, STRANGER, ExecuteMsg::PayOut { cid: 1, did: w1.did.clone() }),
        Err(ContractError::Gate(GateError::StaleAddress { .. }))
    ));
    assert_ledger(&deps);
}

#[test]
fn rekyc_worker_claims_from_the_new_wallet() {
    let w1 = worker(1);
    let new_wallet = worker(9);
    let mut deps = setup(&[(&w1, KycLevel::Two)]);
    enroll(&mut deps, &w1).unwrap();
    propose(&mut deps, T0 + 100, vec![batch(&w1, 1, 1, 5, 5, 0)]).unwrap();
    deps.querier.rekyc(&w1.addr, &new_wallet.addr);
    exec(&mut deps, T0 + 100 + WINDOW, STRANGER, ExecuteMsg::FinalizeRound { cid: 1, round: 1 }).unwrap();
    assert_eq!(earnings(&deps, &w1.did).u128(), 5 * REWARD);

    let claim = ExecuteMsg::Claim { cid: 1 };
    // The old wallet is stale; someone without a seat has nothing to claim.
    assert!(matches!(
        exec(&mut deps, T0 + 300, &w1.addr, claim.clone()),
        Err(ContractError::Gate(GateError::StaleAddress { .. }))
    ));
    let other = worker(2);
    deps.querier.set_did(&other.addr, &other.did, &other.addr, KycLevel::Two, true);
    assert!(matches!(
        exec(&mut deps, T0 + 300, &other.addr, claim.clone()),
        Err(ContractError::Unauthorized(_))
    ));

    let res = exec(&mut deps, T0 + 300, &new_wallet.addr, claim.clone()).unwrap();
    assert_eq!(sends(&res), vec![(new_wallet.addr.clone(), 5 * REWARD)]);
    assert_eq!(earnings(&deps, &w1.did).u128(), 0);
    assert_ledger(&deps);
    assert_eq!(exec(&mut deps, T0 + 300, &new_wallet.addr, claim), Err(ContractError::NothingToPay));

    // The seat moved: the next round pays the new wallet directly.
    propose(&mut deps, T0 + 400, vec![batch(&w1, 1, 2, 3, 3, 0)]).unwrap();
    let res = exec(&mut deps, T0 + 400 + WINDOW, STRANGER, ExecuteMsg::FinalizeRound { cid: 1, round: 2 }).unwrap();
    assert_eq!(sends(&res)[0], (new_wallet.addr.clone(), 3 * REWARD));
    assert_ledger(&deps);
}

fn can_enroll(deps: &TestDeps, t: u64, address: &str) -> CanEnrollResponse {
    from_json(
        query(deps.as_ref(), env_at(t), QueryMsg::CanEnroll { cid: 1, address: address.into() }).unwrap(),
    )
    .unwrap()
}

#[test]
fn can_enroll_explains_every_refusal() {
    let (w1, w2, w3, w4) = (worker(1), worker(2), worker(3), worker(4));
    let unverified = worker(5);
    let mut deps = setup(&[(&w1, KycLevel::Two), (&w2, KycLevel::One)]);
    deps.querier.set_did(&w3.addr, &w1.did, &w1.addr, KycLevel::Two, true);
    deps.querier.set_did(&w4.addr, &w4.did, &w4.addr, KycLevel::Two, false);

    let code = |deps: &TestDeps, t: u64, a: &str| can_enroll(deps, t, a).code;
    let ok = can_enroll(&deps, T0, &w1.addr);
    assert!(ok.ok);
    assert_eq!((ok.did.as_deref(), ok.kyc_level, ok.min_kyc_level), (Some(w1.did.as_str()), Some(2), Some(2)));
    assert_eq!(code(&deps, T0, &unverified.addr), "no_me_id");
    assert_eq!(code(&deps, T0, &w2.addr), "kyc_too_low");
    assert_eq!(code(&deps, T0, &w3.addr), "stale_address");
    assert_eq!(code(&deps, T0, &w4.addr), "inactive");
    assert_eq!(code(&deps, T0, "Me1NotNormalized"), "bad_address");
    assert_eq!(code(&deps, DEADLINE + 1, &w1.addr), "enrollment_closed");
    let missing: CanEnrollResponse = from_json(
        query(deps.as_ref(), env_at(T0), QueryMsg::CanEnroll { cid: 9, address: w1.addr.clone() }).unwrap(),
    )
    .unwrap();
    assert_eq!(missing.code, "no_campaign");

    enroll(&mut deps, &w1).unwrap();
    let again = can_enroll(&deps, T0, &w1.addr);
    assert_eq!((again.code.as_str(), again.enrollment_id), ("already_enrolled", Some(1)));

    deps.querier.fail_with(Some("node unavailable"));
    assert_eq!(code(&deps, T0, &w2.addr), "query_failed");
    deps.querier.fail_with(None);

    // The query and the transaction agree: a refusal really refuses.
    let msg = ExecuteMsg::Enroll { cid: 1, session_pubkey: Binary::from(w2.session_pk.clone()), terms_hash: terms() };
    assert!(exec(&mut deps, T0 + 10, &w2.addr, msg).is_err());
}

#[test]
fn list_queries_page_through_enrollments_and_rounds() {
    let (w1, w2) = (worker(1), worker(2));
    let mut deps = setup(&[(&w1, KycLevel::Two), (&w2, KycLevel::Two)]);
    enroll(&mut deps, &w1).unwrap();
    enroll(&mut deps, &w2).unwrap();
    propose(&mut deps, T0 + 100, vec![batch(&w1, 1, 1, 2, 2, 0)]).unwrap();
    propose(&mut deps, T0 + 110, vec![batch(&w2, 2, 1, 2, 2, 0)]).unwrap();

    let q = |m: QueryMsg| query(deps.as_ref(), env_at(T0), m).unwrap();
    let all: EnrollmentsResponse = from_json(q(QueryMsg::Enrollments { cid: 1, start_after: None, limit: None })).unwrap();
    assert_eq!(all.enrollments.iter().map(|e| e.enrollment_id).collect::<Vec<_>>(), vec![1, 2]);
    let rest: EnrollmentsResponse = from_json(q(QueryMsg::Enrollments { cid: 1, start_after: Some(1), limit: Some(5) })).unwrap();
    assert_eq!(rest.enrollments[0].did, w2.did);
    let rounds: RoundsResponse = from_json(q(QueryMsg::Rounds { cid: 1, start_after: None, limit: Some(1) })).unwrap();
    assert_eq!(rounds.rounds.len(), 1);
    let rounds: RoundsResponse = from_json(q(QueryMsg::Rounds { cid: 1, start_after: Some(1), limit: None })).unwrap();
    assert_eq!(rounds.rounds[0].round, 2);
}

// ───────────────────────────── closing ─────────────────────────────

#[test]
fn close_checks_the_gold_reveal_and_settlement() {
    let w1 = worker(1);
    let mut deps = setup(&[(&w1, KycLevel::Two)]);
    enroll(&mut deps, &w1).unwrap();
    propose(&mut deps, T0 + 100, vec![batch(&w1, 1, 1, 5, 5, 0)]).unwrap();
    let close_at = DEADLINE + PROPOSAL_GRACE + 1;

    assert_eq!(exec(&mut deps, close_at, REQUESTER, close_msg()), Err(ContractError::Unsettled));
    exec(&mut deps, T0 + 100 + WINDOW, STRANGER, ExecuteMsg::FinalizeRound { cid: 1, round: 1 }).unwrap();

    let wrong_gold = ExecuteMsg::CloseCampaign {
        cid: 1,
        gold_salt: HexBinary::from(b"other salt"),
        gold_file_hash: gold_file_hash(),
        gold_uri: "ipfs://gold".into(),
        stats_hash: None,
    };
    assert_eq!(exec(&mut deps, close_at, REQUESTER, wrong_gold), Err(ContractError::GoldMismatch));
    assert!(matches!(exec(&mut deps, close_at, STRANGER, close_msg()), Err(ContractError::Unauthorized(_))));
    exec(&mut deps, close_at, REQUESTER, close_msg()).unwrap();
    assert_ledger(&deps);
}

#[test]
fn force_close_after_grace_without_gold() {
    let w1 = worker(1);
    let mut deps = setup(&[(&w1, KycLevel::Two)]);
    enroll(&mut deps, &w1).unwrap();
    propose(&mut deps, T0 + 100, vec![batch(&w1, 1, 1, 5, 5, 0)]).unwrap();
    let force = ExecuteMsg::ForceClose { cid: 1 };

    assert!(matches!(exec(&mut deps, DEADLINE + GRACE, STRANGER, force.clone()), Err(ContractError::TooEarly(_))));
    assert_eq!(exec(&mut deps, DEADLINE + GRACE + 1, STRANGER, force.clone()), Err(ContractError::Unsettled));
    exec(&mut deps, DEADLINE + GRACE + 1, STRANGER, ExecuteMsg::FinalizeRound { cid: 1, round: 1 }).unwrap();
    let res = exec(&mut deps, DEADLINE + GRACE + 1, STRANGER, force).unwrap();
    assert_eq!(sends(&res), vec![(REQUESTER.to_string(), funding(100) - 5 * REWARD - REWARD / 2)]);
    let cert = certificate(&deps).unwrap();
    assert!(cert.force_closed);
    assert!(!cert.gold_revealed);
    assert_eq!(cert.n_labels, 5);
    assert_ledger(&deps);
}

#[test]
fn cancel_only_before_anyone_enrolls() {
    let w1 = worker(1);
    let mut deps = setup(&[(&w1, KycLevel::Two)]);
    create(&mut deps, 10, 10).unwrap();
    enroll_cid(&mut deps, &w1, 2).unwrap();
    assert!(matches!(
        exec(&mut deps, T0 + 20, REQUESTER, ExecuteMsg::CancelCampaign { cid: 2 }),
        Err(ContractError::Invalid(_))
    ));
    assert!(matches!(
        exec(&mut deps, T0 + 20, STRANGER, ExecuteMsg::CancelCampaign { cid: 1 }),
        Err(ContractError::Unauthorized(_))
    ));
    let res = exec(&mut deps, T0 + 20, REQUESTER, ExecuteMsg::CancelCampaign { cid: 1 }).unwrap();
    assert_eq!(sends(&res), vec![(REQUESTER.to_string(), funding(100))]);
    assert_eq!(campaign(&deps, 1).status, CampaignStatus::Cancelled);
    assert_ledger(&deps);
}

// ───────────────────────────── creation ─────────────────────────────

#[test]
fn campaign_creation_is_validated() {
    let mut deps = setup(&[]);
    let mk = |deps: &mut TestDeps, m: NewCampaign, amount: u128| {
        run(deps, T0, REQUESTER, &coins(amount, DENOM), ExecuteMsg::CreateCampaign { campaign: m })
    };

    assert!(matches!(mk(&mut deps, new_campaign(10, 5), funding(10) - 1), Err(ContractError::WrongFunds { .. })));

    let mut m = new_campaign(10, 5);
    m.arbiter = Some(STRANGER.into());
    assert!(matches!(mk(&mut deps, m, funding(10)), Err(ContractError::Invalid(_))));

    let mut m = new_campaign(10, 5);
    m.timing.grace = PROPOSAL_GRACE + WINDOW + RESOLVE_TIMEOUT - 1;
    assert!(matches!(mk(&mut deps, m, funding(10)), Err(ContractError::Invalid(_))));

    let mut m = new_campaign(10, 5);
    m.timing.deadline = T0;
    assert!(matches!(mk(&mut deps, m, funding(10)), Err(ContractError::Invalid(_))));

    let mut m = new_campaign(10, 5);
    m.min_kyc_level = 0;
    assert!(matches!(mk(&mut deps, m, funding(10)), Err(ContractError::Invalid(_))));

    assert!(matches!(mk(&mut deps, new_campaign(2_000, 5), funding(2_000)), Err(ContractError::Cap(_))));
    assert!(matches!(mk(&mut deps, new_campaign(10, 11), funding(10)), Err(ContractError::Invalid(_))));

    let res = mk(&mut deps, new_campaign(10, 5), funding(10)).unwrap();
    assert!(res.attributes.iter().any(|a| a.key == "cid" && a.value == "2"));
}

/// n − s: the malleated twin of a low-S signature.
fn malleate(sig: &[u8]) -> Vec<u8> {
    const N: [u8; 32] = [
        0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff,
        0xfe, 0xba, 0xae, 0xdc, 0xe6, 0xaf, 0x48, 0xa0, 0x3b, 0xbf, 0xd2, 0x5e, 0x8c, 0xd0, 0x36,
        0x41, 0x41,
    ];
    let mut out = sig[..32].to_vec();
    let mut res = [0u8; 32];
    let mut borrow = 0i16;
    for i in (0..32).rev() {
        let mut d = N[i] as i16 - sig[32 + i] as i16 - borrow;
        borrow = if d < 0 {
            d += 256;
            1
        } else {
            0
        };
        res[i] = d as u8;
    }
    out.extend_from_slice(&res);
    out
}

// ───────────────────────────── property test ─────────────────────────────

/// Replies to every reward submessage, failing some of them at random.
fn random_replies(deps: &mut TestDeps, res: &Response, mut fail: impl FnMut() -> bool) {
    for m in res.messages.iter().filter(|m| m.id != 0) {
        let result = if fail() {
            SubMsgResult::Err("send failed".into())
        } else {
            SubMsgResult::Ok(cosmwasm_std::SubMsgResponse { events: vec![], data: None })
        };
        reply(deps.as_mut(), mock_env(), Reply { id: m.id, result }).unwrap();
    }
}

/// (round, index) of every disputed batch.
fn disputed(deps: &TestDeps) -> Vec<(u64, u32)> {
    (1..=campaign(deps, 1).n_rounds)
        .flat_map(|n| {
            round(deps, n)
                .batches
                .into_iter()
                .enumerate()
                .filter(|(_, b)| b.status == BatchStatus::Disputed)
                .map(move |(i, _)| (n, i as u32))
        })
        .collect()
}

fn assert_bonds(deps: &TestDeps) {
    let c = campaign(deps, 1);
    let open_bonds: u128 = (1..=c.n_rounds)
        .flat_map(|n| round(deps, n).batches)
        .filter(|b| b.status == BatchStatus::Disputed)
        .map(|b| b.challenge.unwrap().bond.u128())
        .sum();
    assert_eq!(c.ledger.bonds_held.u128(), open_bonds);
}

/// Random proposals, challenges, rulings, timeouts, finalizations, failed
/// sends and payouts. After every step, every funded unit is in exactly one
/// bucket and `bonds_held` equals the open bonds. At the end everything
/// settles and the campaign closes with nothing left in escrow.
#[test]
fn conservation_holds_under_random_operations() {
    for seed in 1..=40u64 {
        let ws: Vec<Worker> = (1..=4).map(worker).collect();
        let registered: Vec<(&Worker, KycLevel)> = ws.iter().map(|w| (w, KycLevel::Two)).collect();
        let mut deps = setup(&registered);
        for w in &ws {
            enroll(&mut deps, w).unwrap();
        }

        let mut state = seed;
        let mut next = move |n: u64| {
            state = state
                .wrapping_mul(6_364_136_223_846_793_005)
                .wrapping_add(1_442_695_040_888_963_407);
            (state >> 33) % n.max(1)
        };
        let mut t = T0 + 20;
        let mut seqs = [0u64; 4];

        for _ in 0..80 {
            t += next(40);
            let c = campaign(&deps, 1);
            let pick_round = |next: &mut dyn FnMut(u64) -> u64| 1 + next(c.n_rounds);
            let res = match next(9) {
                0 | 1 => {
                    let mut batches = vec![];
                    for _ in 0..=next(3) {
                        let i = next(4) as usize;
                        seqs[i] += 1;
                        let submitted = 1 + next(6);
                        let accepted = next(submitted + 1);
                        let gold = next(accepted + 1);
                        batches.push(batch(&ws[i], i as u64 + 1, seqs[i], submitted, accepted, gold));
                    }
                    propose(&mut deps, t, batches)
                }
                2 | 3 if c.n_rounds > 0 => {
                    // Mostly the newest round, whose window is likeliest open.
                    let n = if next(4) == 0 { pick_round(&mut next) } else { c.n_rounds };
                    let index = next(4) as u32;
                    match round(&deps, n).batches.get(index as usize) {
                        Some(b) => {
                            let v = b.value.u128();
                            let bond = (v * BOND_BPS as u128).div_ceil(10_000);
                            let msg = ExecuteMsg::ChallengeBatch {
                                cid: 1,
                                round: n,
                                index,
                                rows: vec![0],
                                reason: "bad rows".into(),
                            };
                            if bond == 0 {
                                exec(&mut deps, t, REQUESTER, msg)
                            } else {
                                exec_with(&mut deps, t, REQUESTER, bond, msg)
                            }
                        }
                        None => continue,
                    }
                }
                4 | 8 if !disputed(&deps).is_empty() => {
                    let open = disputed(&deps);
                    let (round, index) = open[next(open.len() as u64) as usize];
                    if next(3) == 0 {
                        exec(&mut deps, t, STRANGER, ExecuteMsg::ResolveTimeout { cid: 1, round, index })
                    } else {
                        let upheld = next(2) == 0;
                        exec(&mut deps, t, ARBITER, ExecuteMsg::Resolve { cid: 1, round, index, upheld })
                    }
                }
                5 | 6 if c.n_rounds > 0 => {
                    let msg = ExecuteMsg::FinalizeRound { cid: 1, round: pick_round(&mut next) };
                    exec(&mut deps, t, STRANGER, msg)
                }
                7 => {
                    let did = ws[next(4) as usize].did.clone();
                    exec(&mut deps, t, STRANGER, ExecuteMsg::PayOut { cid: 1, did })
                }
                _ => continue,
            };
            if let Ok(res) = res {
                random_replies(&mut deps, &res, || next(3) == 0);
            }
            assert_ledger(&deps);
            assert_bonds(&deps);
        }

        // Settle everything, then close.
        let t = DEADLINE + GRACE + RESOLVE_TIMEOUT + 1;
        let n_rounds = campaign(&deps, 1).n_rounds;
        for n in 1..=n_rounds {
            let r = round(&deps, n);
            for (i, b) in r.batches.iter().enumerate() {
                if b.status == BatchStatus::Disputed {
                    let res = exec(&mut deps, t, STRANGER, ExecuteMsg::ResolveTimeout { cid: 1, round: n, index: i as u32 }).unwrap();
                    random_replies(&mut deps, &res, || false);
                }
            }
            if r.status == crate::state::RoundStatus::Proposed {
                let res = exec(&mut deps, t, STRANGER, ExecuteMsg::FinalizeRound { cid: 1, round: n }).unwrap();
                random_replies(&mut deps, &res, || false);
            }
        }
        exec(&mut deps, t, REQUESTER, close_msg()).unwrap();
        assert_ledger(&deps);
        assert_bonds(&deps);
        let c = campaign(&deps, 1);
        assert!(c.ledger.escrow_available.is_zero() && c.ledger.escrow_pending.is_zero());
        assert!(c.ledger.escrow_disputed.is_zero() && c.ledger.fee_reserve.is_zero());
        assert_eq!(
            c.ledger.paid_total + c.ledger.earnings_outstanding,
            c.reward_per_task * Uint128::from(c.stats.tasks_credited),
            "seed {seed}: workers got exactly what was credited"
        );
        let cert = certificate(&deps).unwrap();
        assert_eq!(cert.n_labels, c.stats.tasks_credited - c.stats.gold_credited);
    }
}
