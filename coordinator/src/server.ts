import Fastify, { FastifyReply, FastifyRequest } from "fastify";
import cors from "@fastify/cors";
import fastifyStatic from "@fastify/static";
import { existsSync } from "node:fs";
import { Limit, RateLimiter } from "./rate-limit.js";
import { Coordinator, HttpError } from "./service.js";

export interface ServerOptions {
  webDist?: string;
  logger?: boolean;
  /** Extra public info for /api/info (LCD, explorer links). */
  info?: Record<string, unknown>;
  /** Read the client address from X-Forwarded-For (only behind a trusted proxy). */
  trustProxy?: boolean;
  limits?: { api: Limit; drafts: Limit };
}

const AUTH = "x-hl-auth";
const REQUESTER = "x-hl-requester";

export async function buildServer(svc: Coordinator, opts: ServerOptions = {}) {
  const app = Fastify({ logger: opts.logger ?? false, bodyLimit: 1024 * 1024, trustProxy: opts.trustProxy ?? false });
  await app.register(cors, { origin: true, allowedHeaders: ["content-type", AUTH, REQUESTER] });

  // Per-IP limits: a generous one for everything, a tight one for creating drafts.
  const limiter = new RateLimiter();
  const limits = opts.limits ?? { api: { max: 600, windowMs: 60_000 }, drafts: { max: 30, windowMs: 3_600_000 } };
  app.addHook("onRequest", async (req, reply) => {
    if (!req.url.startsWith("/api/")) return;
    const isDraft = req.method === "POST" && req.url === "/api/drafts";
    const wait = limiter.take(`${isDraft ? "drafts" : "api"}:${req.ip}`, isDraft ? limits.drafts : limits.api);
    if (wait > 0) {
      reply.header("retry-after", String(wait));
      return reply.status(429).send({ error: "rate_limited", message: `Too many requests. Try again in ${wait} s.` });
    }
  });

  app.setErrorHandler((err: unknown, _req, reply) => {
    if (err instanceof HttpError) return reply.status(err.status).send({ error: err.code, message: err.message });
    if ((err as { validation?: unknown }).validation) return reply.status(400).send({ error: "bad_request", message: (err as Error).message });
    app.log.error(err);
    if (/fetch failed|timeout|timed out|aborted|ECONN|ETIMEDOUT|socket|Bad status|status code 5\d\d|LCD answered 5/i.test(String(err)))
      return reply.status(503).send({ error: "chain_unavailable", message: "The Meta Earth testnet node didn't answer. Try again in a few seconds." });
    return reply.status(500).send({ error: "internal", message: "something went wrong" });
  });

  const cidOf = (req: FastifyRequest) => {
    const cid = Number((req.params as { cid: string }).cid);
    if (!Number.isSafeInteger(cid) || cid < 1) throw new HttpError(400, "bad_cid", "bad campaign id");
    return cid;
  };

  /** X-HL-Auth: <cid>.<enrollment_id>.<unix seconds>.<base64 session signature> */
  const worker = async (req: FastifyRequest) => {
    const cid = cidOf(req);
    const h = req.headers[AUTH];
    const parts = typeof h === "string" ? h.split(".") : [];
    if (parts.length !== 4) throw new HttpError(401, "no_auth", `missing ${AUTH} header`);
    const [c, e, ts, sig] = parts;
    if (Number(c) !== cid) throw new HttpError(401, "bad_auth", "campaign mismatch");
    const eid = Number(e);
    await svc.authenticate({ method: req.method, path: req.url.split("?")[0], cid, eid, ts: Number(ts), sig });
    return { cid, eid };
  };

  const requester = (req: FastifyRequest) => {
    const cid = cidOf(req);
    const t = req.headers[REQUESTER];
    svc.requireRequester(cid, typeof t === "string" ? t : undefined);
    return cid;
  };

  app.get("/api/info", async () => ({
    chain_id: svc.ctx.chainId,
    contract: svc.ctx.contract,
    operator: svc.chain.operator,
    ...opts.info,
  }));

  app.get("/api/arbiters", async () => ({ arbiters: (await svc.chain.config()).arbiters, operator: svc.chain.operator }));

  // Requester
  app.post("/api/drafts", async (req) => svc.createDraft(req.body as object));
  app.get("/api/drafts/:id/spec", async (req) => svc.draftSpec((req.params as { id: string }).id));
  app.post("/api/drafts/:id/register", async (req) => {
    const { tx_hash } = (req.body ?? {}) as { tx_hash?: string };
    if (typeof tx_hash !== "string" || !/^[0-9A-Fa-f]{64}$/.test(tx_hash)) throw new HttpError(400, "bad_tx", "tx_hash is required");
    return svc.registerCampaign((req.params as { id: string }).id, tx_hash.toUpperCase());
  });
  app.get("/api/campaigns/:cid/review", async (req) => svc.review(requester(req)));
  app.get("/api/campaigns/:cid/disputes", async (req) => svc.disputes(cidOf(req)));
  app.get("/api/campaigns/:cid/close-msg", async (req) => svc.closeMsg(requester(req)));

  app.post("/api/campaigns/:cid/evaluation", async (req) => svc.publishEvaluation(requester(req), req.body));
  app.get("/api/campaigns/:cid/evaluation", async (req) => svc.evaluation(cidOf(req)));

  // Public
  app.get("/api/terms/:hash", async (req, reply) => reply.type("text/plain; charset=utf-8").send(svc.terms((req.params as { hash: string }).hash)));
  app.get("/api/tx/:hash", async (req) => {
    const hash = (req.params as { hash: string }).hash;
    if (!/^[0-9A-Fa-f]{64}$/.test(hash)) throw new HttpError(400, "bad_tx", "bad tx hash");
    const t = await svc.chain.tx(hash.toUpperCase());
    if (!t) throw new HttpError(404, "tx_not_found", "not on chain yet");
    return t;
  });
  app.get("/api/campaigns", async () => svc.listCampaigns());
  app.get("/api/campaigns/:cid", async (req) => svc.campaign(cidOf(req)));
  app.get("/api/campaigns/:cid/can-enroll", async (req) => {
    const { address } = req.query as { address?: string };
    if (!address) throw new HttpError(400, "bad_address", "address is required");
    return svc.chain.canEnroll(cidOf(req), address);
  });
  app.get("/api/campaigns/:cid/onchain", async (req) => {
    // Everything the verifier needs from the chain, in one call.
    const cid = cidOf(req);
    const [campaign, certificate, rounds, enrollments] = await Promise.all([
      svc.chain.campaign(cid),
      svc.chain.certificate(cid),
      svc.chain.rounds(cid),
      svc.chain.enrollments(cid),
    ]);
    return { campaign, certificate, rounds, enrollments };
  });
  app.get("/api/campaigns/:cid/stats.json", async (req) => svc.stats(cidOf(req)));
  app.get("/api/campaigns/:cid/gold.json", async (req) => svc.goldFile(cidOf(req)));
  app.get("/api/campaigns/:cid/audit.json", async (req) => svc.auditBundle(cidOf(req)));
  app.get("/api/campaigns/:cid/README.md", async (req, reply: FastifyReply) =>
    reply.type("text/markdown; charset=utf-8").send(await svc.datasetCard(cidOf(req))),
  );
  app.get("/api/campaigns/:cid/export.jsonl", async (req, reply: FastifyReply) =>
    reply.type("application/x-ndjson; charset=utf-8").header("content-disposition", `attachment; filename="humanloop-${cidOf(req)}.jsonl"`).send(await svc.exportJsonl(cidOf(req))),
  );

  // Worker (session-key authenticated)
  app.get("/api/campaigns/:cid/work/next", async (req) => {
    const { cid, eid } = await worker(req);
    return svc.nextTask(cid, eid);
  });
  app.post("/api/campaigns/:cid/work/answer", async (req) => {
    const { cid, eid } = await worker(req);
    return svc.submitAnswer(cid, eid, req.body as never);
  });
  app.post("/api/campaigns/:cid/work/finish", async (req) => {
    const { cid, eid } = await worker(req);
    return svc.finishBatch(cid, eid);
  });
  app.get("/api/campaigns/:cid/work/batches/:seq", async (req) => {
    const { cid, eid } = await worker(req);
    return svc.batchForReceipt(cid, eid, Number((req.params as { seq: string }).seq));
  });
  app.post("/api/campaigns/:cid/work/batches/:seq/receipt", async (req) => {
    const { cid, eid } = await worker(req);
    const { sig } = (req.body ?? {}) as { sig?: string };
    if (typeof sig !== "string") throw new HttpError(400, "bad_signature", "sig is required");
    return svc.submitReceipt(cid, eid, Number((req.params as { seq: string }).seq), sig);
  });
  app.get("/api/campaigns/:cid/work/me", async (req) => {
    const { cid, eid } = await worker(req);
    return svc.workerStatus(cid, eid);
  });

  // The web app, if built.
  if (opts.webDist && existsSync(opts.webDist)) {
    await app.register(fastifyStatic, { root: opts.webDist, wildcard: false });
    app.setNotFoundHandler((req, reply) => {
      if (req.url.startsWith("/api/")) return reply.status(404).send({ error: "not_found", message: "no such endpoint" });
      return reply.sendFile("index.html");
    });
  }
  return app;
}
