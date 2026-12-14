import { preparePack, type Evidence } from "@humanloop/proofs/pack";
self.onmessage = (event: MessageEvent<Evidence>) => {
  try {
    const result = preparePack(event.data);
    self.postMessage({ result }, { transfer: [result.pack.buffer] });
  } catch (error) {
    self.postMessage({ error: String(error) });
  }
};
