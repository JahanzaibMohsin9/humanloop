use cosmwasm_std::{Api, Binary};
use sha2::{Digest, Sha256};

use crate::{addr_from_pubkey, GateError};

/// secp256k1 group order n, divided by 2 (big-endian). A signature is low-S
/// iff `s <= n/2`.
const HALF_N: [u8; 32] = [
    0x7f, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff,
    0x5d, 0x57, 0x6e, 0x73, 0x57, 0xa4, 0x50, 0x1d, 0xdf, 0xe9, 0x2f, 0x46, 0x68, 0x1b, 0x20, 0xa0,
];

/// The amino-JSON ADR-36 sign document that Keplr/Leap/CosmJS sign for
/// `signArbitrary(chainId, signer, data)`: sorted keys, no whitespace, empty
/// chain_id, zero account number, sequence and fee.
pub fn adr36_sign_doc(signer: &str, data: &[u8]) -> Vec<u8> {
    format!(
        concat!(
            r#"{{"account_number":"0","chain_id":"","fee":{{"amount":[],"gas":"0"}},"memo":"","#,
            r#""msgs":[{{"type":"sign/MsgSignData","value":{{"data":"{}","signer":"{}"}}}}],"#,
            r#""sequence":"0"}}"#
        ),
        Binary::from(data).to_base64(),
        signer
    )
    .into_bytes()
}

/// `true` if the 64-byte `r || s` signature has `s <= n/2`.
pub fn is_low_s(signature: &[u8]) -> bool {
    signature.len() == 64 && signature[32..64] <= HALF_N[..]
}

/// Verifies that `signer` signed `data` with `signArbitrary` (ADR-36).
///
/// * `pubkey` is the signer's 33-byte compressed key (wallets return it with
///   the signature); `signer` must be the address derived from it.
/// * High-S signatures are rejected: `secp256k1_verify` alone accepts both
///   `s` and `n - s`, which would make signatures malleable.
pub fn verify_adr36(
    api: &dyn Api,
    signer: &str,
    pubkey: &[u8],
    data: &[u8],
    signature: &[u8],
) -> Result<(), GateError> {
    if signature.len() != 64 {
        return Err(GateError::InvalidSignatureLength);
    }
    if !is_low_s(signature) {
        return Err(GateError::HighS);
    }
    let derived = addr_from_pubkey(pubkey)?;
    if derived != signer {
        return Err(GateError::SignerMismatch {
            signer: signer.to_string(),
            derived,
        });
    }
    let hash = Sha256::digest(adr36_sign_doc(signer, data));
    match api.secp256k1_verify(&hash, signature, pubkey) {
        Ok(true) => Ok(()),
        _ => Err(GateError::InvalidSignature),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use cosmwasm_std::testing::MockApi;
    use k256::ecdsa::{signature::hazmat::PrehashSigner, Signature, SigningKey};

    const ORDER_N: [u8; 32] = [
        0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff,
        0xfe, 0xba, 0xae, 0xdc, 0xe6, 0xaf, 0x48, 0xa0, 0x3b, 0xbf, 0xd2, 0x5e, 0x8c, 0xd0, 0x36,
        0x41, 0x41,
    ];

    fn key() -> (SigningKey, Vec<u8>, String) {
        let sk = SigningKey::from_bytes(&[7u8; 32].into()).unwrap();
        let pk = sk
            .verifying_key()
            .to_encoded_point(true)
            .as_bytes()
            .to_vec();
        let addr = addr_from_pubkey(&pk).unwrap();
        (sk, pk, addr)
    }

    fn sign(sk: &SigningKey, signer: &str, data: &[u8]) -> Vec<u8> {
        let hash = Sha256::digest(adr36_sign_doc(signer, data));
        let sig: Signature = sk.sign_prehash(&hash).unwrap();
        sig.normalize_s().unwrap_or(sig).to_bytes().to_vec()
    }

    /// n - s (big-endian subtraction): the malleated twin of a signature.
    fn malleate(sig: &[u8]) -> Vec<u8> {
        let mut out = sig[..32].to_vec();
        let s = &sig[32..];
        let mut res = [0u8; 32];
        let mut borrow = 0i16;
        for i in (0..32).rev() {
            let mut d = ORDER_N[i] as i16 - s[i] as i16 - borrow;
            borrow = if d < 0 {
                d += 256;
                1
            } else {
                0
            };
            res[i] = d as u8;
        }
        out.extend_from_slice(&res);
        out
    }

    #[test]
    fn sign_doc_is_keplr_shape() {
        let doc = adr36_sign_doc("me1abc", b"hi");
        assert_eq!(
            String::from_utf8(doc).unwrap(),
            r#"{"account_number":"0","chain_id":"","fee":{"amount":[],"gas":"0"},"memo":"","msgs":[{"type":"sign/MsgSignData","value":{"data":"aGk=","signer":"me1abc"}}],"sequence":"0"}"#
        );
    }

    #[test]
    fn verifies_valid_signature() {
        let api = MockApi::default();
        let (sk, pk, addr) = key();
        let sig = sign(&sk, &addr, b"enroll");
        verify_adr36(&api, &addr, &pk, b"enroll", &sig).unwrap();
    }

    #[test]
    fn rejects_tampered_data_wrong_signer_and_high_s() {
        let api = MockApi::default();
        let (sk, pk, addr) = key();
        let sig = sign(&sk, &addr, b"enroll");

        assert_eq!(
            verify_adr36(&api, &addr, &pk, b"enrolL", &sig),
            Err(GateError::InvalidSignature)
        );

        let other = SigningKey::from_bytes(&[9u8; 32].into()).unwrap();
        let other_pk = other.verifying_key().to_encoded_point(true).as_bytes().to_vec();
        assert!(matches!(
            verify_adr36(&api, &addr, &other_pk, b"enroll", &sig),
            Err(GateError::SignerMismatch { .. })
        ));

        // The malleated signature is still mathematically valid, as the raw
        // host function confirms, but we must reject it.
        let high = malleate(&sig);
        let hash = Sha256::digest(adr36_sign_doc(&addr, b"enroll"));
        assert!(api.secp256k1_verify(&hash, &high, &pk).unwrap());
        assert!(!is_low_s(&high));
        assert_eq!(
            verify_adr36(&api, &addr, &pk, b"enroll", &high),
            Err(GateError::HighS)
        );

        assert_eq!(
            verify_adr36(&api, &addr, &pk, b"enroll", &sig[..63]),
            Err(GateError::InvalidSignatureLength)
        );
    }

    /// Cross-language vector produced by CosmJS `Secp256k1HdWallet.signAmino`
    /// on the ADR-36 doc, which is exactly what Keplr/Leap `signArbitrary` do.
    /// Regenerate with `npm run vectors` in scripts/.
    #[test]
    fn verifies_cosmjs_vectors() {
        let api = MockApi::default();
        let raw = include_str!("../../../packages/proofs/test-vectors/adr36.json");
        let v: serde_json::Value = serde_json::from_str(raw).unwrap();
        let cases = v["cases"].as_array().unwrap();
        assert!(!cases.is_empty());
        for c in cases {
            let signer = c["signer"].as_str().unwrap();
            let pk = Binary::from_base64(c["pubkey"].as_str().unwrap()).unwrap();
            let data = Binary::from_base64(c["data"].as_str().unwrap()).unwrap();
            let sig = Binary::from_base64(c["signature"].as_str().unwrap()).unwrap();
            let doc = adr36_sign_doc(signer, &data);
            assert_eq!(
                String::from_utf8(doc).unwrap(),
                c["sign_doc"].as_str().unwrap(),
                "sign doc mismatch for {}",
                c["name"]
            );
            verify_adr36(&api, signer, &pk, &data, &sig)
                .unwrap_or_else(|e| panic!("{}: {e}", c["name"]));
        }
    }
}
