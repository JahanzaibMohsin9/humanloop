import { sha256, toHex } from "./bytes.js";
import { jcs } from "./jcs.js";
import { taskId } from "./rows.js";
import type { AuditBundle, OnChain } from "./verify.js";
import type { PreferenceTally } from "./tally.js";

export const marker = "HumanLoop evaluation SHA-256: ";
const hex = (s: unknown) => typeof s === "string" && /^[a-f0-9]{64}$/.test(s);
const text = (s: unknown) => typeof s === "string" && !!s.trim() && s.length <= 2000;
const exact = (obj: object, keys: string) => Object.keys(obj).sort().join(" ") === keys.split(" ").sort().join(" ");
export const fingerprint = (v: unknown) => toHex(sha256(jcs(v)));
export const inputDigest = (items: unknown[]) => fingerprint(items.map((x) => toHex(taskId(x))).sort());

export interface Declaration {
  format: "humanloop/evaluation/v1";
  salt: string;
  date: string;
  inputs: string;
  systems: { id: string; name: string; version: string; settings: string; prompt_sha256: string }[];
  criteria: string;
  rule: { votes_per_item: number; min_win_percent: number };
}
export function validateDeclaration(d: Declaration) {
  if (
    !exact(d, "format salt date inputs systems criteria rule") ||
    d.format !== "humanloop/evaluation/v1" ||
    !hex(d.salt) ||
    !hex(d.inputs) ||
    !text(d.criteria) ||
    !/^\d{4}-\d{2}-\d{2}$/.test(d.date) ||
    new Date(d.date).toISOString().slice(0, 10) !== d.date ||
    !Array.isArray(d.systems) ||
    d.systems.length !== 2 ||
    d.systems.some(
      (s, i) =>
        !exact(s, "id name version settings prompt_sha256") ||
        s.id !== ["model-a", "model-b"][i] ||
        !text(s.name) ||
        !text(s.version) ||
        !text(s.settings) ||
        !hex(s.prompt_sha256),
    ) ||
    !exact(d.rule, "votes_per_item min_win_percent") ||
    d.rule.votes_per_item !== 3 ||
    !Number.isInteger(d.rule.min_win_percent) ||
    d.rule.min_win_percent <= 50 ||
    d.rule.min_win_percent > 100
  )
    throw Error("Invalid evaluation declaration. Check the date, both model configurations and decision rule.");
  const [a, b] = d.systems;
  if (jcs({ ...a, id: null }) === jcs({ ...b, id: null })) throw Error("Two distinct configurations are required.");
  return fingerprint(d);
}
export function commitment(terms: string) {
  if (!terms.includes(marker)) return null;
  const parts = terms.split(marker);
  if (parts.length !== 2 || !hex(parts[1].trim()) || !parts[0].endsWith("\n")) throw Error("Malformed evaluation commitment.");
  return parts[1].trim();
}
export function verifyAttribution(chain: OnChain, bundle: AuditBundle, terms: string, d?: Declaration | null) {
  if (
    !chain.certificate ||
    chain.certificate.cid !== bundle.cid ||
    chain.campaign.id !== bundle.cid ||
    chain.campaign.terms_hash !== toHex(sha256(terms)) ||
    chain.certificate.terms_hash !== chain.campaign.terms_hash
  )
    throw Error("Terms differ from the campaign or certificate.");
  const digest = commitment(terms);
  if (!d) return digest;
  if (!digest || validateDeclaration(d) !== digest) throw Error("Declaration differs from the pre-vote commitment.");
  if (!bundle.gold) throw Error("Missing quality key.");
  const gold = new Set(bundle.gold.file.items.map((i) => i.task_id));
  const items = bundle.items.filter((i) => !gold.has(i.task_id)).map((i) => i.item);
  if (
    !items.length ||
    inputDigest(items) !== d.inputs ||
    items.some((x) => {
      const ids = (x as { responses: { id: string }[] }).responses.map((r) => r.id).sort();
      return jcs(ids) !== '["model-a","model-b"]';
    })
  )
    throw Error("Model mapping does not cover these evaluation items.");
  return digest;
}
export function decision(tally: PreferenceTally, prompts: number, d?: Declaration | null) {
  if (!d) return "No registered decision";
  if (!prompts || tally.items.length !== prompts || tally.items.some((i) => i.total < d.rule.votes_per_item))
    return "Insufficient coverage";
  const winner = tally.systems.find((s) => s.wins * 100 >= s.shown * d.rule.min_win_percent && s.ci95[0] > 0.5);
  return winner ? winner.id + " meets the rule" : "Inconclusive";
}
