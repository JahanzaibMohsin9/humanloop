// Network facts pinned into the build, so the certificate page can check the
// chain without trusting the HumanLoop server for them.
import { TESTNET } from "@humanloop/proofs";
import deployments from "../../deployments/testnet.json";

export const PINNED = {
  chainId: TESTNET.chainId,
  lcd: TESTNET.lcd,
  contract: deployments.humanloop.address as string,
};
