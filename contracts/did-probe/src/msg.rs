use cosmwasm_schema::{cw_serde, QueryResponses};
use cosmwasm_std::{Addr, Binary};
use me_id_gate::DidRecord;

#[cw_serde]
pub struct InstantiateMsg {
    /// KYC floor for `Register` (2 = Advanced Verification).
    pub min_level: u8,
}

#[cw_serde]
pub enum ExecuteMsg {
    /// Claims one seat for the sender's ME ID. Fails for wallets with no ME ID,
    /// below the floor, inactive or stale, and for a second wallet of the same
    /// DID.
    Register {},
}

#[cw_serde]
#[derive(QueryResponses)]
pub enum QueryMsg {
    /// Raw decoded `/metaearth.did.Query/Did` result.
    #[returns(DidResponse)]
    Did { address: String },
    /// Runs `require_human(address, min_level)`.
    #[returns(CheckResponse)]
    CheckHuman { address: String, min_level: u8 },
    #[returns(AddrResponse)]
    AddrFromPubkey { pubkey: Binary },
    /// Runs `verify_adr36` on a wallet `signArbitrary` result.
    #[returns(CheckResponse)]
    VerifyAdr36 {
        signer: String,
        pubkey: Binary,
        data: Binary,
        signature: Binary,
    },
    #[returns(SeatResponse)]
    Seat { did: String },
    #[returns(ConfigResponse)]
    Config {},
}

#[cw_serde]
pub struct DidResponse {
    pub record: Option<DidRecord>,
}

#[cw_serde]
pub struct CheckResponse {
    pub ok: bool,
    pub error: Option<String>,
}

#[cw_serde]
pub struct AddrResponse {
    pub address: String,
}

#[cw_serde]
pub struct SeatResponse {
    pub holder: Option<Addr>,
}

#[cw_serde]
pub struct ConfigResponse {
    pub min_level: u8,
    pub seats: u64,
}
