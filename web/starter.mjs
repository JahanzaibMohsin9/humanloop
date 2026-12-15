// Prebuild a single portable consumer. Never copy the working tree into the public archive.
import { readFileSync, writeFileSync } from "node:fs";
import { build } from "esbuild";
import { zipSync, strToU8 } from "fflate";
import { recorded } from "@humanloop/proofs/study";
import { makePack } from "@humanloop/proofs/pack";
import { sha256, toHex } from "@humanloop/proofs";
const { file, evidence } = recorded(7);
const compiled = await build({
  entryPoints: ["../coordinator/scripts/verify-pack.ts"],
  platform: "node",
  target: "node24",
  format: "esm",
  bundle: true,
  write: false,
  legalComments: "inline",
});
const files = {
  "humanloop.py": strToU8(readFileSync("../demo/consumer/humanloop.py", "utf8").replace(/\r\n/g, "\n")),
  "verify.mjs": compiled.outputFiles[0].contents,
  "deployments/testnet.json": strToU8(JSON.stringify({ humanloop: { address: evidence.bundle.contract } })),
  "humanloop-campaign-7.jsonl": strToU8(file.jsonl),
  "humanloop-campaign-7.zip": makePack(evidence),
  "example.py": strToU8(`from humanloop import verify_and_load

dataset = verify_and_load(
    "humanloop-campaign-7.zip",
    "humanloop-campaign-7.jsonl"
)
print(dataset.preference_count, "verified preferences")
print(dataset.manifest["recommendation"])
print(dataset.manifest["subset_sha256"])
`),
  "README.txt": strToU8(`HumanLoop  /  Offline consumer

Extract the outer archive. Keep the inner proof ZIP intact.
Open a terminal in the extracted folder. Use Python 3.10+ and Node 24 on PATH.
No dependency install, network access or wallet is needed for these commands.

python example.py
python humanloop.py

The second command checks the original and a temporary copy with one vote removed.
Expect eight verified votes, three prompts queued and two rows retained.
The release recommendation is a retrospective example with simulated ME IDs.

For a different pinned campaign supply both original files.
python humanloop.py PATH.zip PATH.jsonl

The included Node verifier uses the same checkpoints as the website. For an
independent trust anchor, verify with a separately trusted source checkout.
SHA256SUMS records file integrity only. It cannot authenticate its own source.

https://github.com/JahanzaibMohsin9/humanloop/tree/main/demo/consumer
`),
};
for (const name of ["@noble/curves", "@noble/hashes", "fflate"])
  files["licenses/" + name.replace("/", "-") + ".txt"] = readFileSync("../node_modules/" + name + "/LICENSE");
files["SHA256SUMS"] = strToU8(
  Object.keys(files)
    .sort()
    .map((k) => toHex(sha256(files[k])) + "  " + k + "\n")
    .join(""),
);
writeFileSync("public/humanloop-starter.zip", zipSync(files, { level: 6, mtime: new Date(2020, 0, 1) }));
