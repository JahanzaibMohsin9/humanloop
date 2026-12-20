//! Kani bounded model-checking proofs for HumanLoop's core financial and timing
//! invariants. Run in Linux/CI with `cargo kani -p humanloop --solver cadical`.

use cosmwasm_std::Uint128;

use crate::contract::MAX_FEE_BPS;
use crate::state::Ledger;

#[inline]
fn exact_bps_floor(amount: u32, bps: u16) -> u32 {
    (((amount as u64) * (bps as u64)) / 10_000u64) as u32
}

#[inline]
fn exact_bps_ceil(amount: u32, bps: u16) -> u32 {
    (((amount as u64) * (bps as u64) + 9_999u64) / 10_000u64) as u32
}

#[kani::proof]
fn prove_bps_floor_bounds() {
    let amount: u32 = kani::any();
    let bps: u16 = kani::any();
    kani::assume(bps <= MAX_FEE_BPS);

    let f = exact_bps_floor(amount, bps);
    assert!(f <= amount);
    assert!((f as u64) * 10_000 <= (amount as u64) * (bps as u64));
    assert!(((f as u64) + 1) * 10_000 > (amount as u64) * (bps as u64));
}

#[kani::proof]
fn prove_bps_ceil_brackets_exact() {
    let amount: u32 = kani::any();
    let bps: u16 = kani::any();
    kani::assume(bps <= 10_000);

    let f = exact_bps_floor(amount, bps);
    let c = exact_bps_ceil(amount, bps);
    assert!(c >= f);
    assert!(c <= f + 1);
    assert!((c as u64) * 10_000 >= (amount as u64) * (bps as u64));
}

#[kani::proof]
fn prove_ledger_conservation_propose_finalize() {
    let reward: u16 = kani::any();
    let max_tasks: u16 = kani::any();
    let accepted: u16 = kani::any();
    let fee_bps: u16 = kani::any();
    kani::assume(reward > 0 && max_tasks > 0 && accepted <= max_tasks);
    kani::assume(fee_bps <= MAX_FEE_BPS);

    let base_u32 = (reward as u32) * (max_tasks as u32);
    let fee_u32 = exact_bps_floor(base_u32, fee_bps);
    let base = Uint128::from(base_u32);
    let fee_reserve = Uint128::from(fee_u32);
    let funded = base + fee_reserve;

    let mut ledger = Ledger {
        funded,
        escrow_available: base,
        fee_reserve,
        ..Ledger::default()
    };
    assert_eq!(ledger.accounted(), ledger.funded);

    let batch_u32 = (reward as u32) * (accepted as u32);
    let batch_val = Uint128::from(batch_u32);
    ledger.escrow_available -= batch_val;
    ledger.escrow_pending += batch_val;
    assert_eq!(ledger.accounted(), ledger.funded);

    let batch_fee = Uint128::from(exact_bps_floor(batch_u32, fee_bps)).min(ledger.fee_reserve);
    ledger.escrow_pending -= batch_val;
    ledger.paid_total += batch_val;
    ledger.fee_reserve -= batch_fee;
    ledger.fees_total += batch_fee;
    assert_eq!(ledger.accounted(), ledger.funded);
}

#[kani::proof]
fn prove_ledger_conservation_dispute_outcomes() {
    let base_raw: u32 = kani::any();
    let batch_raw: u32 = kani::any();
    let fee_bps: u16 = kani::any();
    let upheld: bool = kani::any();
    let send_failed: bool = kani::any();
    kani::assume(base_raw > 0 && batch_raw <= base_raw);
    kani::assume(fee_bps <= MAX_FEE_BPS);

    let base = Uint128::from(base_raw);
    let fee_reserve = Uint128::from(exact_bps_floor(base_raw, fee_bps));
    let funded = base + fee_reserve;
    let batch_val = Uint128::from(batch_raw);

    let mut ledger = Ledger {
        funded,
        escrow_available: base - batch_val,
        escrow_disputed: batch_val,
        fee_reserve,
        ..Ledger::default()
    };
    assert_eq!(ledger.accounted(), ledger.funded);

    if upheld {
        ledger.escrow_disputed -= batch_val;
        ledger.escrow_available += batch_val;
    } else {
        let batch_fee = Uint128::from(exact_bps_floor(batch_raw, fee_bps)).min(ledger.fee_reserve);
        ledger.escrow_disputed -= batch_val;
        ledger.fee_reserve -= batch_fee;
        ledger.fees_total += batch_fee;
        if send_failed {
            ledger.earnings_outstanding += batch_val;
        } else {
            ledger.paid_total += batch_val;
        }
    }
    assert_eq!(ledger.accounted(), ledger.funded);
}

#[kani::proof]
fn prove_ledger_conservation_close_refund() {
    let available: u64 = kani::any();
    let fee_res: u64 = kani::any();
    let paid: u64 = kani::any();
    let fees: u64 = kani::any();
    let earnings: u64 = kani::any();

    let funded = Uint128::from(available)
        + Uint128::from(fee_res)
        + Uint128::from(paid)
        + Uint128::from(fees)
        + Uint128::from(earnings);

    let mut ledger = Ledger {
        funded,
        escrow_available: Uint128::from(available),
        fee_reserve: Uint128::from(fee_res),
        paid_total: Uint128::from(paid),
        fees_total: Uint128::from(fees),
        earnings_outstanding: Uint128::from(earnings),
        ..Ledger::default()
    };
    assert_eq!(ledger.accounted(), ledger.funded);

    let refund = ledger.escrow_available + ledger.fee_reserve;
    ledger.escrow_available = Uint128::zero();
    ledger.fee_reserve = Uint128::zero();
    ledger.refunded += refund;

    assert!(ledger.escrow_available.is_zero());
    assert!(ledger.fee_reserve.is_zero());
    assert_eq!(ledger.accounted(), ledger.funded);
}

#[kani::proof]
fn prove_rejection_rate_bps_bounded() {
    let rows_settled: u16 = kani::any();
    let gold_credited: u16 = kani::any();
    let rows_rejected: u16 = kani::any();
    kani::assume(gold_credited <= rows_settled);
    let non_gold = (rows_settled - gold_credited) as u32;
    kani::assume((rows_rejected as u32) <= non_gold);

    let bps = if non_gold == 0 {
        0u32
    } else {
        ((rows_rejected as u32) * 10_000u32) / non_gold
    };
    assert!(bps <= 10_000);
}

#[kani::proof]
fn prove_timing_grace_window_no_overflow() {
    let deadline: u64 = kani::any();
    let proposal_grace: u64 = kani::any();
    let settlement_window: u64 = kani::any();
    let resolve_timeout: u64 = kani::any();
    let grace: u64 = kani::any();

    kani::assume(settlement_window > 0 && resolve_timeout > 0);
    let needed = proposal_grace
        .checked_add(settlement_window)
        .and_then(|v| v.checked_add(resolve_timeout));
    kani::assume(needed.is_some());
    kani::assume(grace >= needed.unwrap());
    let force_close_at = deadline.checked_add(grace);
    kani::assume(force_close_at.is_some());

    let propose_end = deadline.checked_add(proposal_grace).unwrap();
    let settle_end = propose_end.checked_add(settlement_window).unwrap();
    let resolve_end = settle_end.checked_add(resolve_timeout).unwrap();

    assert!(propose_end <= settle_end);
    assert!(settle_end <= resolve_end);
    assert!(resolve_end <= force_close_at.unwrap());
}
