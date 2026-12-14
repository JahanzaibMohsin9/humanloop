// Read-only capture. Review the roots independently before accepting new checkpoints.
import { readFileSync, writeFileSync } from "node:fs";
import { readOnChain, TESTNET, fingerprint, sha256, fromBase64, toHex } from "@humanloop/proofs";
const read = (p: string) => JSON.parse(readFileSync(p, "utf8"));
const rpc = async (p: string) => {
  const r = await fetch("https://beta-hub-26657.explorer-testnet.me/" + p, { signal: AbortSignal.timeout(20000) });
  const { result } = (await r.json()) as any;
  if (!result) throw Error("RPC failed " + p);
  return result;
};
const contract = read("deployments/testnet.json").humanloop.address;
const checkpoints: Record<string, any> = {};
const proofs: Record<string, any[]> = {};
for (const { cid, title, hash, height } of read("web/src/records.json")) {
  if (!checkpoints[cid]) {
    const state = await readOnChain({ ...TESTNET, contract }, cid);
    if (!state.certificate) throw Error("Certificate missing");
    checkpoints[cid] = { state: fingerprint(state), records: [] };
    proofs[cid] = [];
  }
  const [block, next, results] = await Promise.all([
    rpc("block?height=" + height),
    rpc("block?height=" + (height + 1)),
    rpc("block_results?height=" + height),
  ]);
  const { header, data } = block.block;
  const after = next.block.header;
  const txs: string[] = data.txs;
  const hashes = txs.map((s) => toHex(sha256(fromBase64(s))).toUpperCase());
  const index = hashes.indexOf(hash);
  if (
    index < 0 ||
    header.chain_id !== TESTNET.chainId ||
    after.chain_id !== TESTNET.chainId ||
    Number(header.height) !== height ||
    Number(after.height) !== height + 1 ||
    after.last_block_id.hash !== block.block_id.hash ||
    Number(results.height) !== height
  )
    throw Error("Unexpected block");
  const outcomes = results.txs_results.map((r: any) => ({
    code: r.code,
    data: r.data || "",
    wanted: r.gas_wanted,
    used: r.gas_used,
  }));
  checkpoints[cid].records.push({
    height,
    hash,
    title,
    code: outcomes[index].code,
    dataRoot: header.data_hash,
    resultRoot: after.last_results_hash,
  });
  proofs[cid].push({ index, tx: txs[index], hashes, outcomes });
  console.log(cid, height, title, outcomes[index].code);
}
for (const [name, v] of Object.entries({ checkpoints, proofs }))
  writeFileSync("packages/proofs/test-vectors/" + name + ".json", JSON.stringify(v, null, 2) + "\n");
