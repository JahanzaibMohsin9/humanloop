use cosmwasm_std::StdError;
use thiserror::Error;

#[derive(Error, Debug, PartialEq)]
pub enum GateContractError {
    #[error("{0}")]
    Std(#[from] StdError),

    #[error("unauthorized: only the release owner may perform this action")]
    Unauthorized,

    #[error("invalid policy: {0}")]
    InvalidPolicy(String),

    #[error("release '{0}' already exists")]
    ReleaseExists(String),

    #[error("release '{0}' not found")]
    ReleaseNotFound(String),

    #[error("release '{0}' is already finalized ({1})")]
    ReleaseFinalized(String, String),

    #[error("humanloop certificate for campaign {0} was not found")]
    CertificateNotFound(u64),

    #[error("release policy rejected campaign {cid}: {reasons}")]
    PolicyRejected { cid: u64, reasons: String },
}
