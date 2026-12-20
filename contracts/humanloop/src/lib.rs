//! # humanloop
//!
//! A marketplace for human judgment on Meta Earth. Every guarantee is
//! enforced here, on chain:
//!
//! * **Verified unique humans.** `EnrollFor` reads ME ID through
//!   [`me_id_gate::require_human`]: ACTIVE, KYC level ≥ the campaign floor,
//!   canonical address. One seat per DID per campaign, however many wallets.
//! * **Worker-signed work.** Enrollment is an ADR-36 signature from the
//!   worker's main wallet over a payload the contract rebuilds itself. Work is
//!   credited only against batch receipts signed by the enrolled session key.
//! * **Payment only for confirmed work.** Rewards sit in escrow, move to
//!   *pending* when a round is proposed, can be challenged by the requester
//!   (bonded, rows cited) and ruled on by an allowlisted arbiter, and are paid
//!   when the round is finalized.
//! * **A certificate anyone can check.** Closing a campaign writes the dataset
//!   root and contract-computed counts.
//!
//! The contract is deployed without a wasm admin, so the code is immutable.

pub mod contract;
pub mod encoding;
mod error;
pub mod msg;
pub mod state;

#[cfg(test)]
mod tests;

#[cfg(kani)]
mod kani_proofs;

pub use crate::error::ContractError;
