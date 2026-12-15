import { checkPack } from "@humanloop/proofs/pack";
import { qualityReview } from "@humanloop/proofs/quality";
import { sha256, toHex } from "@humanloop/proofs";
import { PINNED } from "../network";

export async function verifyInput(pack: Uint8Array, training: Uint8Array) {
  const digest = toHex(sha256(training));
  try {
    const result = await checkPack(pack, PINNED, undefined, training);
    return { ok: true as const, digest, transactions: result.transactions, review: qualityReview(result).manifest };
  } catch (e) {
    return { ok: false as const, digest, error: e instanceof Error ? e.message : "Could not read proof pack." };
  }
}
self.onmessage = async ({ data }: { data: { pack: Uint8Array; training: Uint8Array } }) => {
  self.postMessage(await verifyInput(data.pack, data.training));
};
