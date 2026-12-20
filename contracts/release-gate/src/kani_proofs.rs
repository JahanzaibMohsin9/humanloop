//! Kani formal proofs for HumanLoop Release Gate's on-chain policy engine.
//! Run in Linux/CI with `cargo kani -p humanloop-release-gate`.

use cosmwasm_std::HexBinary;

use crate::contract::check_policy;
use crate::state::{CertificateSnapshot, ReleasePolicy};

fn symbolic_cert() -> CertificateSnapshot {
    let has_root: bool = kani::any();
    let root_byte: u8 = kani::any();
    CertificateSnapshot {
        cid: kani::any(),
        dataset_root: if has_root {
            Some(HexBinary::from([root_byte; 32]))
        } else {
            None
        },
        item_root: HexBinary::from([0u8; 32]),
        n_labels: kani::any::<u32>() as u64,
        n_unique_humans: kani::any::<u16>() as u64,
        max_labels_per_human: kani::any::<u32>() as u64,
        rows_settled: kani::any::<u32>() as u64,
        rows_rejected: kani::any::<u32>() as u64,
        rejection_rate_bps: kani::any::<u16>() as u64,
        gold_credited: kani::any::<u32>() as u64,
        min_kyc_level: kani::any(),
        gold_revealed: kani::any(),
        force_closed: kani::any(),
        closed_at: kani::any(),
    }
}

fn symbolic_policy() -> ReleasePolicy {
    let min_unique_humans = kani::any::<u16>() as u64;
    let min_labels = kani::any::<u32>() as u64;
    let min_kyc_level: u8 = kani::any();
    let max_rejection_rate_bps = kani::any::<u16>() as u64;
    let max_single_human_share_bps = kani::any::<u16>() as u64;
    kani::assume(min_unique_humans >= 1);
    kani::assume(min_labels >= 1);
    kani::assume((1..=5).contains(&min_kyc_level));
    kani::assume(max_rejection_rate_bps <= 10_000);
    kani::assume((1..=10_000).contains(&max_single_human_share_bps));

    ReleasePolicy {
        min_unique_humans,
        min_labels,
        min_kyc_level,
        max_rejection_rate_bps,
        max_single_human_share_bps,
        require_gold_revealed: kani::any(),
        require_not_force_closed: kani::any(),
        expected_dataset_root: None,
    }
}

#[kani::proof]
fn prove_policy_soundness_counts_and_kyc() {
    let policy = symbolic_policy();
    let cert = symbolic_cert();
    let failures = check_policy(&policy, &cert);
    if failures.is_empty() {
        assert!(cert.n_unique_humans >= policy.min_unique_humans);
        assert!(cert.n_labels >= policy.min_labels);
        assert!(cert.min_kyc_level >= policy.min_kyc_level);
        assert!(cert.rejection_rate_bps <= policy.max_rejection_rate_bps);
        assert!(cert.dataset_root.is_some());
    }
}

#[kani::proof]
fn prove_policy_soundness_concentration_cap() {
    let policy = symbolic_policy();
    let cert = symbolic_cert();
    let failures = check_policy(&policy, &cert);
    if failures.is_empty() {
        assert!(cert.n_labels > 0);
        let lhs = (cert.max_labels_per_human as u128) * 10_000u128;
        let rhs = (policy.max_single_human_share_bps as u128) * (cert.n_labels as u128);
        assert!(lhs <= rhs);
    }
}

#[kani::proof]
fn prove_policy_soundness_gold_and_close() {
    let mut policy = symbolic_policy();
    policy.require_gold_revealed = true;
    policy.require_not_force_closed = true;
    let cert = symbolic_cert();
    let failures = check_policy(&policy, &cert);
    if failures.is_empty() {
        assert!(cert.gold_revealed);
        assert!(!cert.force_closed);
    }
}
