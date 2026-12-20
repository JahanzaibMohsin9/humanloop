//! # me-id-gate
//!
//! Reusable ME ID checks for CosmWasm contracts on Meta Earth.
//!
//! * [`query_did`] reads a DID record through the whitelisted Stargate query
//!   `/metaearth.did.Query/Did` (JSON response; "not found" is the redacted
//!   error `codespace: did, code: 111`).
//! * [`require_human`] enforces ACTIVE ∧ KYC level ≥ floor ∧ the
//!   **canonical-address rule** (`info.address == addr`), which rejects stale
//!   address→DID mappings left behind by re-KYC.
//! * [`addr_from_pubkey`] derives the `me1…` address from a compressed
//!   secp256k1 key. `DidInfo.pubkey` is issuer-supplied and must never be
//!   trusted; derive the address from the signer's key instead.
//! * [`verify_adr36`] verifies an ADR-36 (`signArbitrary`) signature and
//!   rejects high-S signatures, which `secp256k1_verify` would accept.

pub mod adr36;
pub mod address;
pub mod did;
mod error;

#[cfg(any(test, feature = "testing"))]
pub mod testing;

#[cfg(kani)]
mod kani_proofs;

pub use adr36::{adr36_sign_doc, is_low_s, verify_adr36};
pub use address::{addr_from_pubkey, BECH32_PREFIX};
pub use did::{
    query_did, require_active_canonical, require_human, DidRecord, DidStatus, KycLevel,
    DID_NOT_FOUND, DID_QUERY_PATH,
};
pub use error::GateError;
