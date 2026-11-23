// Generates cross-language ADR-36 test vectors with CosmJS (the same signing
// path Keplr/Leap use for signArbitrary). The Rust crate me-id-gate verifies
// them in `verifies_cosmjs_vectors`. Uses a PUBLIC test mnemonic: no secrets.
//   npm run vectors
import { writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { Secp256k1HdWallet, makeSignDoc, serializeSignDoc } from "@cosmjs/amino";
import { toBase64, toUtf8 } from "@cosmjs/encoding";
import { ROOT_DIR, PREFIX } from "./config.js";

const TEST_MNEMONIC =
  "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";

function adr36Doc(signer: string, data: Uint8Array) {
  return makeSignDoc(
    [{ type: "sign/MsgSignData", value: { signer, data: toBase64(data) } }],
    { gas: "0", amount: [] },
    "",
    "",
    0,
    0,
  );
}

const wallet = await Secp256k1HdWallet.fromMnemonic(TEST_MNEMONIC, { prefix: PREFIX });
const [{ address, pubkey }] = await wallet.getAccounts();

const inputs: Array<[string, Uint8Array]> = [
  ["ascii", toUtf8("HumanLoop enrollment test")],
  [
    "jcs-enroll-payload",
    toUtf8(
      '{"chain_id":"mechain_400-1","cid":1,"contract":"me1contract","domain":"humanloop/enroll/v1","expiry":1767225600,"nonce":"0001","session_pubkey":"A1b2","terms_hash":"00ff"}',
    ),
  ],
  ["binary", new Uint8Array([0, 1, 2, 250, 251, 252, 253, 254, 255])],
  ["empty", new Uint8Array([])],
];

const cases = [];
for (const [name, data] of inputs) {
  const doc = adr36Doc(address, data);
  const { signature } = await wallet.signAmino(address, doc);
  cases.push({
    name,
    signer: address,
    pubkey: signature.pub_key.value,
    data: toBase64(data),
    sign_doc: new TextDecoder().decode(serializeSignDoc(doc)),
    signature: signature.signature,
  });
}

const out = path.join(ROOT_DIR, "packages", "proofs", "test-vectors", "adr36.json");
mkdirSync(path.dirname(out), { recursive: true });
writeFileSync(
  out,
  JSON.stringify(
    {
      description:
        "ADR-36 signArbitrary vectors from CosmJS Secp256k1HdWallet.signAmino. Public test mnemonic; do not use for funds.",
      mnemonic: TEST_MNEMONIC,
      pubkey_of_signer: toBase64(pubkey),
      cases,
    },
    null,
    2,
  ) + "\n",
);
console.log(`wrote ${cases.length} vectors for ${address} → ${path.relative(ROOT_DIR, out)}`);
