import { readFileSync } from "node:fs";
import { readOnChain, TESTNET } from "@humanloop/proofs";
import { qualityReview } from "@humanloop/proofs/quality";
import { checkPack, checkpoint } from "@humanloop/proofs/pack";
const src = { ...TESTNET, contract: JSON.parse(readFileSync("deployments/testnet.json", "utf8")).humanloop.address };
try {
  const args = process.argv.slice(2);
  const paths = new Map<string, string>();
  let live = false;
  let json = false;
  while (args.length) {
    const flag = args.shift()!;
    if (flag === "--json") {
      json = true;
      continue;
    }
    if (flag === "--live") {
      live = true;
      continue;
    }
    if (!["--training", "--file"].includes(flag) || !args.length || paths.has(flag) || args[0].startsWith("--"))
      throw Error("Invalid argument " + flag);
    paths.set(flag, args.shift()!);
  }
  if (!paths.has("--file"))
    throw Error("Usage: npm run verify -- --file PATH.zip [--training PATH.jsonl] [--live] [--json]");
  const r = await checkPack(
    readFileSync(paths.get("--file")!),
    src,
    live ? (cid) => readOnChain(src, cid) : undefined,
    paths.has("--training") ? readFileSync(paths.get("--training")!) : undefined,
  );
  if (live) {
    const block = async (height: number) => {
      const res = await fetch("https://beta-hub-26657.explorer-testnet.me/block?height=" + height, {
        signal: AbortSignal.timeout(15000),
      });
      if (!res.ok) throw Error("Cannot read testnet header " + height);
      const { result } = (await res.json()) as {
        result: {
          block_id: { hash: string };
          block: {
            header: {
              height: string;
              chain_id: string;
              data_hash: string;
              last_block_id: { hash: string };
              last_results_hash: string;
            };
          };
        };
      };
      if (result.block.header.chain_id !== src.chainId || Number(result.block.header.height) !== height)
        throw Error("Unexpected block " + height);
      return result;
    };
    for (const record of checkpoint(r.cid)?.records ?? []) {
      const [h, next] = await Promise.all([block(record.height), block(record.height + 1)]);
      if (
        h.block.header.data_hash !== record.dataRoot ||
        next.block.header.last_results_hash !== record.resultRoot ||
        h.block_id.hash !== next.block.header.last_block_id.hash
      )
        throw Error("Block commitment differs at " + record.height);
    }
  }
  if (json) {
    console.log(
      JSON.stringify({
        cid: r.cid,
        labels: r.labels,
        digest: r.digest,
        transactions: r.transactions,
        live,
        review: qualityReview(r).manifest,
      }),
    );
  } else {
    console.log(
      live ? "LIVE NODE" : "OFFLINE · repository checkpoints",
      "· campaign",
      r.cid,
      "·",
      r.labels,
      "labels ·",
      r.transactions,
      "transaction inclusion and execution proofs",
    );
    console.log("VERIFIED · training SHA-256", r.digest);
  }
} catch (e) {
  console.error("FAILED ·", (e as Error).message);
  process.exitCode = 1;
}
