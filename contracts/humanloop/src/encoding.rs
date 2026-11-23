//! Byte-exact encodings shared with `packages/proofs` (TypeScript). Any change
//! here must be mirrored there and covered by the cross-language test vectors.
//!
//! * integers: u64 big-endian; strings in binary preimages: u16 length prefix
//! * signed JSON payloads: RFC 8785 (JCS): sorted keys, no whitespace
//! * Merkle: node = sha256(0x01 ‖ l ‖ r), an odd node is promoted unchanged

use cosmwasm_std::{Binary, HexBinary};
use sha2::{Digest, Sha256};

pub const ENROLL_DOMAIN: &str = "humanloop/enroll/v1";
pub const RECEIPT_DOMAIN: &[u8] = b"humanloop/receipt/v1";

/// Largest integer JSON (and so JCS / JavaScript) represents exactly.
pub const MAX_JSON_INT: u64 = (1 << 53) - 1;

pub fn sha256(data: &[u8]) -> [u8; 32] {
    Sha256::digest(data).into()
}

fn push_lp(out: &mut Vec<u8>, s: &str) {
    // Chain ids and contract addresses are far below 64 KiB.
    let len = u16::try_from(s.len()).expect("string longer than u16::MAX");
    out.extend_from_slice(&len.to_be_bytes());
    out.extend_from_slice(s.as_bytes());
}

/// JSON string literal with RFC 8785 escaping.
pub fn push_json_str(out: &mut String, s: &str) {
    const HEX: &[u8; 16] = b"0123456789abcdef";
    out.push('"');
    for ch in s.chars() {
        match ch {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\u{08}' => out.push_str("\\b"),
            '\u{0c}' => out.push_str("\\f"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => {
                let b = c as u32 as usize;
                out.push_str("\\u00");
                out.push(HEX[b >> 4] as char);
                out.push(HEX[b & 0xf] as char);
            }
            c => out.push(c),
        }
    }
    out.push('"');
}

/// The exact text a worker signs with `signArbitrary` (ADR-36) to enroll.
/// JCS of `{chain_id, cid, contract, domain, expiry, nonce, session_pubkey,
/// terms_hash}` with the pubkey in base64 and the terms hash in lowercase hex.
pub fn enroll_payload(
    chain_id: &str,
    contract: &str,
    cid: u64,
    session_pubkey: &[u8],
    terms_hash: &[u8],
    nonce: &str,
    expiry: u64,
) -> String {
    let mut s = String::with_capacity(320);
    s.push_str("{\"chain_id\":");
    push_json_str(&mut s, chain_id);
    s.push_str(",\"cid\":");
    s.push_str(&cid.to_string());
    s.push_str(",\"contract\":");
    push_json_str(&mut s, contract);
    s.push_str(",\"domain\":");
    push_json_str(&mut s, ENROLL_DOMAIN);
    s.push_str(",\"expiry\":");
    s.push_str(&expiry.to_string());
    s.push_str(",\"nonce\":");
    push_json_str(&mut s, nonce);
    s.push_str(",\"session_pubkey\":");
    push_json_str(&mut s, &Binary::from(session_pubkey).to_base64());
    s.push_str(",\"terms_hash\":");
    push_json_str(&mut s, &HexBinary::from(terms_hash).to_hex());
    s.push('}');
    s
}

/// What the worker's session key signs (raw secp256k1 over this hash) to
/// confirm a batch:
/// sha256("humanloop/receipt/v1" ‖ lp(chain_id) ‖ lp(contract) ‖ cid ‖
///        enrollment_id ‖ batch_seq ‖ batch_root ‖ submitted_count)
pub fn receipt_hash(
    chain_id: &str,
    contract: &str,
    cid: u64,
    enrollment_id: u64,
    batch_seq: u64,
    batch_root: &[u8],
    submitted_count: u64,
) -> [u8; 32] {
    let mut p = Vec::with_capacity(160);
    p.extend_from_slice(RECEIPT_DOMAIN);
    push_lp(&mut p, chain_id);
    push_lp(&mut p, contract);
    p.extend_from_slice(&cid.to_be_bytes());
    p.extend_from_slice(&enrollment_id.to_be_bytes());
    p.extend_from_slice(&batch_seq.to_be_bytes());
    p.extend_from_slice(batch_root);
    p.extend_from_slice(&submitted_count.to_be_bytes());
    sha256(&p)
}

/// sha256(0x03 ‖ accepted_count ‖ accepted_subtree)
pub fn accepted_root(accepted_count: u64, accepted_subtree: &[u8]) -> [u8; 32] {
    let mut p = Vec::with_capacity(41);
    p.push(0x03);
    p.extend_from_slice(&accepted_count.to_be_bytes());
    p.extend_from_slice(accepted_subtree);
    sha256(&p)
}

/// Merkle root; node = sha256(0x01 ‖ l ‖ r); an odd last node is promoted.
pub fn merkle_root(leaves: &[[u8; 32]]) -> Option<[u8; 32]> {
    if leaves.is_empty() {
        return None;
    }
    let mut level = leaves.to_vec();
    while level.len() > 1 {
        level = level
            .chunks(2)
            .map(|pair| match pair {
                [l, r] => {
                    let mut p = [0u8; 65];
                    p[0] = 0x01;
                    p[1..33].copy_from_slice(l);
                    p[33..].copy_from_slice(r);
                    sha256(&p)
                }
                [one] => *one,
                _ => unreachable!(),
            })
            .collect();
    }
    Some(level[0])
}

/// sha256(0x02 ‖ root_1 ‖ … ‖ root_n)
pub fn dataset_root(roots: &[HexBinary]) -> Option<[u8; 32]> {
    if roots.is_empty() {
        return None;
    }
    let mut p = Vec::with_capacity(1 + 32 * roots.len());
    p.push(0x02);
    for r in roots {
        p.extend_from_slice(r.as_slice());
    }
    Some(sha256(&p))
}

/// sha256(salt ‖ gold_file_hash)
pub fn gold_commitment(salt: &[u8], gold_file_hash: &[u8]) -> [u8; 32] {
    let mut p = Vec::with_capacity(salt.len() + gold_file_hash.len());
    p.extend_from_slice(salt);
    p.extend_from_slice(gold_file_hash);
    sha256(&p)
}

/// sha256(prev ‖ receipt_hash)
pub fn chain_receipt(prev: &[u8], receipt_hash: &[u8]) -> [u8; 32] {
    let mut p = Vec::with_capacity(64);
    p.extend_from_slice(prev);
    p.extend_from_slice(receipt_hash);
    sha256(&p)
}

/// Nonces are 8–64 characters of `[A-Za-z0-9_-]`, so they never need escaping.
pub fn valid_nonce(nonce: &str) -> bool {
    (8..=64).contains(&nonce.len())
        && nonce
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn enroll_payload_is_sorted_compact_json() {
        let p = enroll_payload("mechain_400-1", "me1contract", 7, &[2u8; 33], &[0xab; 32], "nonce-123", 1_800_000_000);
        assert_eq!(
            p,
            format!(
                r#"{{"chain_id":"mechain_400-1","cid":7,"contract":"me1contract","domain":"humanloop/enroll/v1","expiry":1800000000,"nonce":"nonce-123","session_pubkey":"{}","terms_hash":"{}"}}"#,
                Binary::from(&[2u8; 33][..]).to_base64(),
                "ab".repeat(32)
            )
        );
    }

    #[test]
    fn json_escaping_follows_jcs() {
        let mut s = String::new();
        push_json_str(&mut s, "a\"b\\c\n\u{01}é");
        assert_eq!(s, "\"a\\\"b\\\\c\\n\\u0001é\"");
    }

    #[test]
    fn merkle_promotes_odd_node() {
        let a = [1u8; 32];
        let b = [2u8; 32];
        let c = [3u8; 32];
        assert_eq!(merkle_root(&[]), None);
        assert_eq!(merkle_root(&[a]), Some(a));
        let mut ab = vec![0x01];
        ab.extend_from_slice(&a);
        ab.extend_from_slice(&b);
        let ab = sha256(&ab);
        let mut abc = vec![0x01];
        abc.extend_from_slice(&ab);
        abc.extend_from_slice(&c);
        assert_eq!(merkle_root(&[a, b, c]), Some(sha256(&abc)));
    }

    #[test]
    fn nonce_rules() {
        assert!(valid_nonce("abcd-123_XYZ"));
        assert!(!valid_nonce("short"));
        assert!(!valid_nonce("has space in it"));
        assert!(!valid_nonce("quote\"inside"));
    }
    /// Every value in packages/proofs/test-vectors/encodings.json was made by
    /// the TypeScript library; recompute it here.
    #[test]
    fn matches_typescript_vectors() {
        use cosmwasm_std::testing::mock_dependencies;
        use cosmwasm_std::Api;
        use serde_json::Value;

        let raw = include_str!("../../../packages/proofs/test-vectors/encodings.json");
        let v: Value = serde_json::from_str(raw).unwrap();
        let s = |x: &Value| x.as_str().unwrap().to_string();
        let n = |x: &Value| x.as_u64().unwrap();
        let hex = |x: &Value| HexBinary::from_hex(x.as_str().unwrap()).unwrap().to_vec();
        let b64 = |x: &Value| Binary::from_base64(x.as_str().unwrap()).unwrap().to_vec();

        for c in v["enroll_payload"].as_array().unwrap() {
            let got = enroll_payload(
                &s(&c["chain_id"]),
                &s(&c["contract"]),
                n(&c["cid"]),
                &b64(&c["session_pubkey"]),
                &hex(&c["terms_hash"]),
                &s(&c["nonce"]),
                n(&c["expiry"]),
            );
            assert_eq!(got, s(&c["payload"]));
        }

        let api = mock_dependencies().api;
        for c in v["receipt"].as_array().unwrap() {
            let h = receipt_hash(
                &s(&c["chain_id"]),
                &s(&c["contract"]),
                n(&c["cid"]),
                n(&c["enrollment_id"]),
                n(&c["batch_seq"]),
                &hex(&c["batch_root"]),
                n(&c["submitted_count"]),
            );
            assert_eq!(h.to_vec(), hex(&c["hash"]));
            let pk = b64(&c["session_pubkey"]);
            let low = b64(&c["sig_low_s"]);
            let high = b64(&c["sig_high_s"]);
            assert!(me_id_gate::is_low_s(&low));
            assert!(api.secp256k1_verify(&h, &low, &pk).unwrap());
            // The malleated twin is valid math, so the low-S rule is what stops it.
            assert!(!me_id_gate::is_low_s(&high));
        }

        for c in v["merkle"].as_array().unwrap() {
            let leaves: Vec<[u8; 32]> = c["leaves"]
                .as_array()
                .unwrap()
                .iter()
                .map(|l| hex(l).try_into().unwrap())
                .collect();
            assert_eq!(merkle_root(&leaves).unwrap().to_vec(), hex(&c["root"]));
        }
        for c in v["accepted_root"].as_array().unwrap() {
            assert_eq!(
                accepted_root(n(&c["count"]), &hex(&c["subtree"])).to_vec(),
                hex(&c["root"])
            );
        }
        for c in v["dataset_root"].as_array().unwrap() {
            let roots: Vec<HexBinary> = c["roots"]
                .as_array()
                .unwrap()
                .iter()
                .map(|r| HexBinary::from(hex(r)))
                .collect();
            assert_eq!(dataset_root(&roots).unwrap().to_vec(), hex(&c["root"]));
        }
        for c in v["gold_commitment"].as_array().unwrap() {
            assert_eq!(
                gold_commitment(&hex(&c["salt"]), &hex(&c["file_hash"])).to_vec(),
                hex(&c["commitment"])
            );
        }
        for c in v["chain_receipt"].as_array().unwrap() {
            assert_eq!(
                chain_receipt(&hex(&c["prev"]), &hex(&c["receipt_hash"])).to_vec(),
                hex(&c["next"])
            );
        }
    }
}
