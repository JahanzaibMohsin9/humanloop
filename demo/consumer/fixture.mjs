import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { recorded } from "@humanloop/proofs/study";
import { makePack } from "@humanloop/proofs/pack";
const { file, evidence } = recorded(7);
writeFileSync(join(process.argv[2], "sample.zip"), makePack(evidence), { flag: "wx" });
writeFileSync(join(process.argv[2], "sample.jsonl"), file.jsonl, { flag: "wx" });
