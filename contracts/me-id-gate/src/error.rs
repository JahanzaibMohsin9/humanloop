use cosmwasm_std::StdError;
use thiserror::Error;

#[derive(Error, Debug, PartialEq)]
pub enum GateError {
    #[error("{0}")]
    Std(#[from] StdError),

    #[error("{address} has no ME ID")]
    NotVerified { address: String },

    #[error("ME ID {did} is not active")]
    Inactive { did: String },

    #[error("stale address: ME ID {did} is bound to {canonical}, not {address}")]
    StaleAddress {
        did: String,
        address: String,
        canonical: String,
    },

    #[error("KYC level {have} is below the required level {need}")]
    KycTooLow { have: u8, need: u8 },

    /// Any query failure other than "not found". We fail closed.
    #[error("ME ID query failed: {0}")]
    QueryFailed(String),

    #[error("unrecognised {field} value in DID response: {value}")]
    UnknownEnum { field: String, value: String },

    #[error("invalid compressed secp256k1 public key")]
    InvalidPubkey,

    #[error("signature must be 64 bytes (r || s)")]
    InvalidSignatureLength,

    #[error("signature is not in low-S form")]
    HighS,

    #[error("signer {signer} does not match the public key (derives {derived})")]
    SignerMismatch { signer: String, derived: String },

    #[error("invalid signature")]
    InvalidSignature,
}
