//! Kani formal proofs for me-id-gate's low-S anti-malleability check and KYC
//! level lattice. Run in Linux/CI with `cargo kani -p me-id-gate`.

use crate::{is_low_s, KycLevel};

#[kani::proof]
fn prove_kyc_level_roundtrip_and_order() {
    let a: u8 = kani::any();
    let b: u8 = kani::any();

    match KycLevel::from_u8(a) {
        Some(la) => {
            assert!(a <= 5);
            assert_eq!(la.as_u8(), a);
            if let Some(lb) = KycLevel::from_u8(b) {
                assert_eq!(la <= lb, a <= b);
            }
        }
        None => assert!(a > 5),
    }
}

#[kani::proof]
fn prove_low_s_rejects_wrong_length_and_high_first_byte() {
    let mut sig = [0u8; 64];
    let s0: u8 = kani::any();
    sig[32] = s0;

    if s0 > 0x7f {
        assert!(!is_low_s(&sig));
    }
    if s0 < 0x7f {
        assert!(is_low_s(&sig));
    }
    assert!(!is_low_s(&sig[..63]));
}
