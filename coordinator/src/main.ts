// HumanLoop coordinator.
//   npm run start -w @humanloop/coordinator
// Reads coordinator/.env (and falls back to scripts/.env for the operator key).
import { liveChain } from "./chain.js";
import { loadConfig } from "./config.js";
import { openDb } from "./db.js";
import { buildServer } from "./server.js";
import { Coordinator } from "./service.js";

const cfg = loadConfig();
if (!cfg.contract) throw new Error("no contract: set HL_CONTRACT or deploy (deployments/testnet.json)");
if (!cfg.operatorMnemonic) throw new Error("no operator key: set OPERATOR_MNEMONIC (or DEPLOYER_MNEMONIC in scripts/.env)");

// The public testnet nodes can be slow or briefly unreachable: keep trying instead of exiting.
let chain: Awaited<ReturnType<typeof liveChain>> | undefined;
for (let attempt = 1; !chain; attempt++) {
  try {
    chain = await liveChain(cfg);
  } catch (e) {
    const wait = Math.min(5 * attempt, 30);
    console.error(`Can't reach the testnet node (${cfg.rpc}): ${(e as Error).cause ?? (e as Error).message}. Retrying in ${wait} s…`);
    await new Promise((r) => setTimeout(r, wait * 1000));
  }
}
const svc = new Coordinator(openDb(cfg.dbPath), chain, cfg);
const app = await buildServer(svc, {
  webDist: cfg.webDist,
  logger: true,
  trustProxy: cfg.trustProxy,
  info: { lcd: cfg.lcd, rpc: cfg.rpc, denom: cfg.denom },
});
await app.listen({ port: cfg.port, host: cfg.host });
console.log(`coordinator on ${cfg.publicUrl} · contract ${cfg.contract} · operator ${chain.operator}`);

let running = false;
setInterval(async () => {
  if (running) return;
  running = true;
  try {
    for (const line of await svc.tick()) console.log(`[rounds] ${line}`);
  } catch (e) {
    console.error("[rounds]", e);
  } finally {
    running = false;
  }
}, cfg.loopSeconds * 1000);
