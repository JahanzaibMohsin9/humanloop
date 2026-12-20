// Sends small mainnet enroll gas (default 100,000 umec = 0.001 MEC) from `deployer`
// to one or more verified ME Pass worker addresses.
// Usage: ME_NETWORK=mainnet npx --prefix scripts tsx scripts/src/mainnet-send-gas.ts me1... [umec]
import { MsgSend } from "cosmjs-types/cosmos/bank/v1beta1/tx";
import { NETWORK, formatMec } from "./config.js";
import { record, send, signingClient } from "./chain.js";

if (NETWORK !== "mainnet") throw new Error("Run with ME_NETWORK=mainnet");
const to = process.argv[2];
const umec = process.argv[3] ?? "100000";
if (!to?.startsWith("me1")) throw new Error("Usage: mainnet-send-gas.ts <me1...> [umec]");

const { client, address } = await signingClient("deployer");
const res = await send(
  client,
  address,
  [
    {
      typeUrl: "/cosmos.bank.v1beta1.MsgSend",
      value: MsgSend.fromPartial({
        fromAddress: address,
        toAddress: to,
        amount: [{ denom: "umec", amount: umec }],
      }),
    },
  ],
  "HumanLoop mainnet verified worker enroll gas",
);
if (res.code !== 0) throw new Error(`send failed: ${res.rawLog}`);
record("mainnet: send enroll gas to verified ME Pass worker", res, { to, umec });
console.log(`Sent ${formatMec(umec)} to ${to} ✓ tx ${res.transactionHash}`);
