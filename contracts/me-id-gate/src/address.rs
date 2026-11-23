use bech32::{ToBase32, Variant};
use ripemd::Ripemd160;
use sha2::{Digest, Sha256};

use crate::GateError;

/// Bech32 account prefix on Meta Earth.
pub const BECH32_PREFIX: &str = "me";

/// `bech32("me", ripemd160(sha256(pubkey)))` for a 33-byte compressed
/// secp256k1 public key, i.e. the address a Cosmos (coin type 118) wallet
/// shows for that key.
pub fn addr_from_pubkey(pubkey: &[u8]) -> Result<String, GateError> {
    if pubkey.len() != 33 || (pubkey[0] != 0x02 && pubkey[0] != 0x03) {
        return Err(GateError::InvalidPubkey);
    }
    let sha = Sha256::digest(pubkey);
    let rip = Ripemd160::digest(sha);
    bech32::encode(BECH32_PREFIX, rip.to_base32(), Variant::Bech32)
        .map_err(|_| GateError::InvalidPubkey)
}

#[cfg(test)]
mod tests {
    use super::*;
    use cosmwasm_std::Binary;

    /// Live testnet vector: account me1mhhv… (the testnet KYC issuer) and its
    /// on-chain pub_key, from /cosmos/auth/v1beta1/accounts (2026-11-20).
    #[test]
    fn matches_live_testnet_account() {
        let pk = Binary::from_base64("Ailp9DM5SFsgZ+AJES0nD5dfO+tNHibjihSi1FjKFlYV").unwrap();
        assert_eq!(
            addr_from_pubkey(&pk).unwrap(),
            "me1mhhv44t0yyrm6rfgck2kl43ep7g2c4tj0hnqcf"
        );
    }

    #[test]
    fn rejects_bad_keys() {
        assert_eq!(addr_from_pubkey(&[2u8; 32]), Err(GateError::InvalidPubkey));
        let mut uncompressed = [4u8; 33];
        uncompressed[0] = 0x04;
        assert_eq!(addr_from_pubkey(&uncompressed), Err(GateError::InvalidPubkey));
    }
}
