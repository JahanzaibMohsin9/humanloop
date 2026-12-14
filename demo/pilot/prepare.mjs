// Offline only. No wallet, network, or funding. Refuse to overwrite a previous run.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { randomInt, createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
const questions = JSON.parse(readFileSync(new URL("./questions.json", import.meta.url)));
const path = fileURLToPath(new URL("./private/", import.meta.url));
mkdirSync(path, { recursive: true });
const save = (name, data) => writeFileSync(path + name, JSON.stringify(data, null, 2) + "\n", { flag: "wx" });
if (process.argv.includes("--template")) {
  save("responses.json", { systems: ["", ""], date: "", pairs: questions.map((prompt) => ({ prompt, a: "", b: "" })), checks: [] });
  console.log("Fill demo/pilot/private/responses.json, then run npm run pilot");
} else {
  const input = JSON.parse(readFileSync(path + "responses.json"));
  const text = (v) => typeof v === "string" && v.trim() && v.length <= 4000;
  const { systems, pairs, date, checks } = input;
  if (
    !Array.isArray(systems) ||
    systems.length !== 2 ||
    !systems.every(text) ||
    systems[0] === systems[1] ||
    !text(date) ||
    !Array.isArray(pairs) ||
    pairs.length !== questions.length
  )
    throw new Error("Specify two versions, generation date and all 20 answer pairs.");
  function item({ prompt, a, b }) {
    if (![prompt, a, b].every(text) || a.trim() === b.trim()) throw new Error("Missing or identical answers for " + prompt);
    return {
      prompt,
      responses: [
        { id: "model-a", text: a },
        { id: "model-b", text: b },
      ],
    };
  }
  const items = pairs.map((pair, i) => {
    if (pair.prompt !== questions[i]) throw new Error("Question mismatch at " + (i + 1));
    return item(pair);
  });
  if (!Array.isArray(checks) || checks.length < 3)
    throw new Error("Provide three or more private checks with prompt, correct and incorrect fields.");
  const gold = checks.map(({ prompt, correct, incorrect }) => {
    const a = randomInt(2) === 0;
    return { item: item({ prompt, a: a ? correct : incorrect, b: a ? incorrect : correct }), expected_id: a ? "model-a" : "model-b" };
  });
  if (new Set([...questions, ...checks.map((c) => c.prompt)]).size !== questions.length + checks.length)
    throw new Error("Check prompts must be unique.");
  const kit = { format: "humanloop/pilot/v1", items, gold };
  save("campaign.json", kit);
  console.log("Ready for local import · 20 prompts × 3 ratings + 15 check slots · 24 hours");
  console.log("Private input SHA-256", createHash("sha256").update(JSON.stringify(input)).digest("hex"));
}
