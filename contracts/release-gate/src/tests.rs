use cosmwasm_std::testing::{mock_dependencies, mock_env, mock_info};
use cosmwasm_std::{from_json, to_json_binary, ContractResult, HexBinary, SystemResult, WasmQuery};

use crate::contract::{execute, instantiate, query};
use crate::error::GateContractError;
use crate::msg::{
    EligibilityResponse, ExecuteMsg, HumanLoopQueryMsg, InstantiateMsg, QueryMsg,
};
use crate::state::{CertificateSnapshot, ReleasePolicy, ReleaseRecord, ReleaseStatus};

fn sample_cert(cid: u64) -> CertificateSnapshot {
    CertificateSnapshot {
        cid,
        dataset_root: Some(HexBinary::from([0xabu8; 32])),
        item_root: HexBinary::from([0x11u8; 32]),
        n_labels: 60,
        n_unique_humans: 3,
        max_labels_per_human: 20,
        rows_settled: 66,
        rows_rejected: 0,
        rejection_rate_bps: 0,
        gold_credited: 6,
        min_kyc_level: 2,
        gold_revealed: true,
        force_closed: false,
        closed_at: 1_766_300_000,
    }
}

fn strict_policy() -> ReleasePolicy {
    ReleasePolicy {
        min_unique_humans: 3,
        min_labels: 40,
        min_kyc_level: 2,
        max_rejection_rate_bps: 2000,
        max_single_human_share_bps: 4000,
        require_gold_revealed: true,
        require_not_force_closed: true,
        expected_dataset_root: None,
    }
}

fn setup_with_certs(certs: Vec<CertificateSnapshot>) -> cosmwasm_std::OwnedDeps<
    cosmwasm_std::MemoryStorage,
    cosmwasm_std::testing::MockApi,
    cosmwasm_std::testing::MockQuerier,
> {
    let mut deps = mock_dependencies();
    let hl_addr = "humanloop_contract".to_string();
    deps.querier.update_wasm(move |q| match q {
        WasmQuery::Smart { contract_addr, msg } if contract_addr == &hl_addr => {
            let parsed: HumanLoopQueryMsg = from_json(msg).unwrap();
            match parsed {
                HumanLoopQueryMsg::Certificate { cid } => {
                    let found = certs.iter().find(|c| c.cid == cid).cloned();
                    SystemResult::Ok(ContractResult::Ok(to_json_binary(&found).unwrap()))
                }
            }
        }
        _ => SystemResult::Err(cosmwasm_std::SystemError::Unknown {}),
    });

    instantiate(
        deps.as_mut(),
        mock_env(),
        mock_info("deployer", &[]),
        InstantiateMsg {
            humanloop_contract: "humanloop_contract".into(),
        },
    )
    .unwrap();
    deps
}

#[test]
fn approves_valid_certificate_and_rejects_underverified_campaign() {
    let mut weak = sample_cert(7);
    weak.n_unique_humans = 2;
    weak.n_labels = 8;
    weak.max_labels_per_human = 5;

    let strong = sample_cert(1);
    let mut deps = setup_with_certs(vec![weak, strong]);

    execute(
        deps.as_mut(),
        mock_env(),
        mock_info("ai_team", &[]),
        ExecuteMsg::RegisterRelease {
            release_id: "me-assistant-v2".into(),
            model_name: "ME Support Assistant v2".into(),
            candidate_hash: HexBinary::from([0x22u8; 32]),
            policy: strict_policy(),
        },
    )
    .unwrap();

    // Preflight on weak campaign 7 fails with multiple concrete reasons.
    let pre: EligibilityResponse = from_json(
        query(
            deps.as_ref(),
            mock_env(),
            QueryMsg::CheckEligibility {
                release_id: "me-assistant-v2".into(),
                cid: 7,
            },
        )
        .unwrap(),
    )
    .unwrap();
    assert!(!pre.eligible);
    assert!(pre.failures.len() >= 3);

    // Evaluate against weak campaign 7 is refused on chain.
    let err = execute(
        deps.as_mut(),
        mock_env(),
        mock_info("ai_team", &[]),
        ExecuteMsg::EvaluateRelease {
            release_id: "me-assistant-v2".into(),
            cid: 7,
        },
    )
    .unwrap_err();
    assert!(matches!(err, GateContractError::PolicyRejected { cid: 7, .. }));

    // Unauthorized caller cannot approve.
    let err = execute(
        deps.as_mut(),
        mock_env(),
        mock_info("intruder", &[]),
        ExecuteMsg::EvaluateRelease {
            release_id: "me-assistant-v2".into(),
            cid: 1,
        },
    )
    .unwrap_err();
    assert_eq!(err, GateContractError::Unauthorized);

    // Evaluate against strong 3-human campaign 1 succeeds.
    execute(
        deps.as_mut(),
        mock_env(),
        mock_info("ai_team", &[]),
        ExecuteMsg::EvaluateRelease {
            release_id: "me-assistant-v2".into(),
            cid: 1,
        },
    )
    .unwrap();

    let rec: Option<ReleaseRecord> = from_json(
        query(
            deps.as_ref(),
            mock_env(),
            QueryMsg::Release {
                release_id: "me-assistant-v2".into(),
            },
        )
        .unwrap(),
    )
    .unwrap();
    let rec = rec.unwrap();
    assert_eq!(rec.status, ReleaseStatus::Approved);
    assert_eq!(rec.approved_cid, Some(1));
    assert_eq!(rec.certificate.unwrap().n_unique_humans, 3);
}

#[test]
fn rejects_force_closed_unrevealed_and_root_mismatch() {
    let mut bad = sample_cert(2);
    bad.gold_revealed = false;
    bad.force_closed = true;
    bad.rejection_rate_bps = 3500;
    bad.min_kyc_level = 1;
    bad.dataset_root = Some(HexBinary::from([0x99u8; 32]));

    let mut deps = setup_with_certs(vec![bad]);
    let mut pol = strict_policy();
    pol.expected_dataset_root = Some(HexBinary::from([0xabu8; 32]));

    execute(
        deps.as_mut(),
        mock_env(),
        mock_info("ai_team", &[]),
        ExecuteMsg::RegisterRelease {
            release_id: "strict-v1".into(),
            model_name: "Strict Model".into(),
            candidate_hash: HexBinary::from([0x33u8; 32]),
            policy: pol,
        },
    )
    .unwrap();

    let pre: EligibilityResponse = from_json(
        query(
            deps.as_ref(),
            mock_env(),
            QueryMsg::CheckEligibility {
                release_id: "strict-v1".into(),
                cid: 2,
            },
        )
        .unwrap(),
    )
    .unwrap();
    assert!(!pre.eligible);
    assert_eq!(pre.failures.len(), 5);
}

#[test]
fn deserializes_full_humanloop_certificate_with_extra_fields() {
    let raw = r#"{
        "cid": 7,
        "dataset_root": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        "dataset_roots": ["bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"],
        "item_root": "cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc",
        "n_labels": 8,
        "n_unique_humans": 2,
        "max_labels_per_human": 4,
        "rows_settled": 10,
        "rows_rejected": 1,
        "rejection_rate_bps": 1111,
        "gold_credited": 1,
        "min_kyc_level": 2,
        "license_id": "CC-BY-4.0",
        "assignee": "Test Lab",
        "terms_hash": "dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd",
        "terms_uri": "https://example.com/terms",
        "gold_revealed": true,
        "gold_file_hash": "eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee",
        "gold_uri": "https://example.com/gold",
        "stats_hash": null,
        "closed_at": 1766300000,
        "force_closed": false
    }"#;
    let parsed: CertificateSnapshot = from_json(raw.as_bytes()).unwrap();
    assert_eq!(parsed.cid, 7);
    assert_eq!(parsed.n_unique_humans, 2);
    assert_eq!(parsed.n_labels, 8);
    assert!(parsed.gold_revealed);
}

#[test]
fn revoke_blocks_future_evaluation() {
    let mut deps = setup_with_certs(vec![sample_cert(1)]);
    execute(
        deps.as_mut(),
        mock_env(),
        mock_info("ai_team", &[]),
        ExecuteMsg::RegisterRelease {
            release_id: "revoked-v1".into(),
            model_name: "Revoked Model".into(),
            candidate_hash: HexBinary::from([0x44u8; 32]),
            policy: strict_policy(),
        },
    )
    .unwrap();

    execute(
        deps.as_mut(),
        mock_env(),
        mock_info("ai_team", &[]),
        ExecuteMsg::RevokeRelease {
            release_id: "revoked-v1".into(),
        },
    )
    .unwrap();

    let err = execute(
        deps.as_mut(),
        mock_env(),
        mock_info("ai_team", &[]),
        ExecuteMsg::EvaluateRelease {
            release_id: "revoked-v1".into(),
            cid: 1,
        },
    )
    .unwrap_err();
    assert!(matches!(err, GateContractError::ReleaseFinalized(_, _)));
}
