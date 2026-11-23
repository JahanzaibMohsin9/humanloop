use cosmwasm_schema::cw_serde;
use cosmwasm_std::Addr;
use cw_storage_plus::{Item, Map};
use me_id_gate::KycLevel;

#[cw_serde]
pub struct Config {
    pub min_level: KycLevel,
    pub seats: u64,
}

pub const CONFIG: Item<Config> = Item::new("config");
/// DID → the wallet that holds its seat.
pub const SEATS: Map<&str, Addr> = Map::new("seats");
