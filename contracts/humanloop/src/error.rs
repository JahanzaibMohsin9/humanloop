use cosmwasm_std::{OverflowError, StdError, Uint128};
use me_id_gate::GateError;
use thiserror::Error;

#[derive(Error, Debug, PartialEq)]
pub enum ContractError {
    #[error("{0}")]
    Std(#[from] StdError),

    #[error("{0}")]
    Gate(#[from] GateError),

    #[error("{0}")]
    Overflow(#[from] OverflowError),

    #[error("unauthorized: {0}")]
    Unauthorized(String),

    #[error("invalid input: {0}")]
    Invalid(String),

    #[error("campaign {0} not found")]
    CampaignNotFound(u64),

    #[error("campaign {0} is not open")]
    NotOpen(u64),

    #[error("wrong funds: expected {expected} {denom}")]
    WrongFunds { expected: Uint128, denom: String },

    #[error("too early: {0}")]
    TooEarly(String),

    #[error("too late: {0}")]
    TooLate(String),

    #[error("ME ID {did} is already enrolled in campaign {cid}")]
    AlreadyEnrolled { cid: u64, did: String },

    #[error("terms hash does not match the campaign terms")]
    TermsMismatch,

    #[error("enrollment {0} not found")]
    EnrollmentNotFound(u64),

    #[error("batch {batch_seq} of enrollment {enrollment_id} was already proposed")]
    BatchAlreadyProposed { enrollment_id: u64, batch_seq: u64 },

    #[error("cap exceeded: {0}")]
    Cap(String),

    #[error("invalid receipt signature (enrollment {enrollment_id}, batch {batch_seq})")]
    BadReceipt { enrollment_id: u64, batch_seq: u64 },

    #[error("not enough escrow: need {need}, available {available}")]
    InsufficientEscrow { need: Uint128, available: Uint128 },

    #[error("batch is in the wrong state: {0}")]
    BatchState(String),

    #[error("round {0} not found")]
    RoundNotFound(u64),

    #[error("nothing to pay")]
    NothingToPay,

    #[error("campaign still has pending or disputed work")]
    Unsettled,

    #[error("gold reveal does not match the commitment")]
    GoldMismatch,
}
