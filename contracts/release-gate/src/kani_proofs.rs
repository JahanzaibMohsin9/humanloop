//! Kani formal proofs for HumanLoop Release Gate's on-chain policy engine.
//! Run in Linux/CI with `cargo kani -p humanloop-release-gate`.

/// Allocation-free mirror of `contract::check_policy`'s boolean decision predicate
/// for fast symbolic verification in CBMC.
fn policy_accepts(
    min_unique_humans: u64,
    min_labels: u64,
    min_kyc_level: u8,
    max_rejection_rate_bps: u64,
    max_single_human_share_bps: u64,
    require_gold_revealed: bool,
    require_not_force_closed: bool,
    has_dataset_root: bool,
    n_unique_humans: u64,
    n_labels: u64,
    cert_kyc: u8,
    rejection_rate_bps: u64,
    max_labels_per_human: u64,
    gold_revealed: bool,
    force_closed: bool,
) -> bool {
    if n_unique_humans < min_unique_humans {
        return false;
    }
    if n_labels < min_labels || n_labels == 0 {
        return false;
    }
    if cert_kyc < min_kyc_level {
        return false;
    }
    if rejection_rate_bps > max_rejection_rate_bps {
        return false;
    }
    let lhs = (max_labels_per_human as u128).saturating_mul(10_000);
    let rhs = (max_single_human_share_bps as u128).saturating_mul(n_labels as u128);
    if lhs > rhs {
        return false;
    }
    if require_gold_revealed && !gold_revealed {
        return false;
    }
    if require_not_force_closed && force_closed {
        return false;
    }
    if !has_dataset_root {
        return false;
    }
    true
}

#[kani::proof]
fn prove_policy_soundness_counts_and_kyc() {
    let min_h = kani::any::<u16>() as u64;
    let min_l = kani::any::<u32>() as u64;
    let min_k: u8 = kani::any();
    let max_rej = kani::any::<u16>() as u64;
    let max_share = kani::any::<u16>() as u64;
    kani::assume(min_h >= 1 && min_l >= 1 && (1..=5).contains(&min_k));
    kani::assume(max_rej <= 10_000 && (1..=10_000).contains(&max_share));

    let nh = kani::any::<u16>() as u64;
    let nl = kani::any::<u32>() as u64;
    let ck: u8 = kani::any();
    let rej = kani::any::<u16>() as u64;
    let max_per = kani::any::<u32>() as u64;
    let gold: bool = kani::any();
    let fc: bool = kani::any();
    let has_root: bool = kani::any();

    if policy_accepts(min_h, min_l, min_k, max_rej, max_share, false, false, has_root, nh, nl, ck, rej, max_per, gold, fc) {
        assert!(nh >= min_h);
        assert!(nl >= min_l);
        assert!(ck >= min_k);
        assert!(rej <= max_rej);
        assert!(has_root);
    }
}

#[kani::proof]
fn prove_policy_soundness_concentration_cap() {
    let max_share = kani::any::<u16>() as u64;
    kani::assume((1..=10_000).contains(&max_share));
    let nl = kani::any::<u32>() as u64;
    let max_per = kani::any::<u32>() as u64;

    if policy_accepts(1, 1, 1, 10_000, max_share, false, false, true, 1, nl, 2, 0, max_per, true, false) {
        assert!(nl > 0);
        assert!((max_per as u128) * 10_000 <= (max_share as u128) * (nl as u128));
    }
}

#[kani::proof]
fn prove_policy_soundness_gold_and_close() {
    let gold: bool = kani::any();
    let fc: bool = kani::any();
    let has_root: bool = kani::any();

    if policy_accepts(1, 1, 2, 2000, 10_000, true, true, has_root, 3, 60, 2, 0, 20, gold, fc) {
        assert!(gold);
        assert!(!fc);
        assert!(has_root);
    }
}
