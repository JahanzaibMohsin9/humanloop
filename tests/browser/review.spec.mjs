import { test, expect } from "@playwright/test";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import records from "../../web/src/records.json" with { type: "json" };

// Pin the original delivery independently of the web bundle and its verifier.
const original = "humanloop-campaign-7";
const zipHash = "8170385b7740e363a8c93a1afb487778c0dacc31c8148fab6aa978fc5a2f130a";
const jsonlHash = "4cfab8645f2caf13603ad4e2f82485072e3d01579e4167f58db3d3fd73fc79a4";
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
const button = (page, name) => page.getByRole("button", { name, exact: true });

test.beforeEach(async ({ context, page, baseURL }) => {
  // Only the static preview is available. Never depend on wallets, live APIs or ME Hub.
  await context.route(/^https?:/, async (route) => {
    const url = new URL(route.request().url());
    const local = url.origin === baseURL && !url.pathname.startsWith("/api/");
    expect.soft(local, "Unexpected network dependency " + url.href).toBe(true);
    return local ? route.continue() : route.abort();
  });
  page.on("pageerror", (error) => expect.soft(error, "Uncaught browser error").toBeUndefined());
});

async function download(page, control, name) {
  const pending = page.waitForEvent("download");
  await control.click();
  const file = await pending;
  expect(file.suggestedFilename()).toBe(name);
  expect(await file.failure()).toBeNull();
  return readFile(await file.path());
}

async function fitsWidth(page) {
  await page.evaluate(() => document.fonts.ready);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
}

async function stage(page, number) {
  await expect(page.getByText(`Step ${number} of 7`, { exact: true })).toBeVisible();
  const next = page.locator(".r-bottom button").last();
  await expect(next).toBeEnabled();
  await fitsWidth(page);
  // Check before Playwright has a chance to scroll the next control into view.
  await expect(next).toBeInViewport({ ratio: 1 });
  await expect(page.locator(".stage-content h2")).toBeInViewport({ ratio: 1 });
  const content = await page.locator(".stage-content").boundingBox();
  const nav = await page.locator(".r-bottom").boundingBox();
  expect(content.y + content.height, "Sticky controls obscure the stage").toBeLessThanOrEqual(nav.y + 1);
}

async function tour(page) {
  const click = (name) => button(page, name).click();
  const next = button(page, "Continue");
  const panel = page.locator(".stage-content");
  await expect(panel).toContainText("Meeting summary");
  await stage(page, 1);
  await click("Test the votes");
  await expect(next).toBeDisabled();
  await click("Flip one vote");
  await expect(panel).toContainText("4 – 4 · tie");
  await expect(panel).toContainText("Import blocked");
  await stage(page, 2);

  await next.click();
  await expect(next).toBeDisabled();
  await click("Replay duplicate enrollment");
  await expect(panel).toContainText("Block 5738916 · Code 5");
  await stage(page, 3);

  await next.click();
  await click("Reveal ruling");
  await expect(panel.locator(".dispute-rows .refused")).toHaveCount(5);
  await expect(panel).toContainText("0 MEC paid for this batch · 0 training rows");
  await stage(page, 4);

  await next.click();
  await click("Verify proof pack");
  await expect(panel).toContainText("65 dataset checks passed");
  await expect(panel.getByText("✓ Passed", { exact: true })).toHaveCount(4);
  await stage(page, 5);

  await next.click();
  await click("Train reranker");
  await expect(panel).toContainText("Trained on 8 verified pairs");
  await click("Edit a row and retry");
  await expect(panel).toContainText("Training blocked");
  await click("Restore and train");
  await expect(panel).toContainText("Trained on 8 verified pairs");
  await stage(page, 6);

  await next.click();
  await expect(panel).toContainText("Hold release");
  await expect(panel).toContainText("2 of 8 rows retained");
  await click("Run example");
  await expect(panel).toContainText("Returned 0 · Expected -2");
  await expect(page.getByText("Complete", { exact: true })).toBeVisible();
  await stage(page, 7);
  const proof = await download(page, button(page, "Download proof pack"), original + ".zip");
  expect(digest(proof)).toBe(zipHash);
  await click("Restart tour");
  await expect(page.getByText("Complete", { exact: true })).toHaveCount(0);
  await stage(page, 1);
}

for (const [width, height] of [[1280, 720], [1366, 768], [1920, 1080]]) {
  test(`Focus view at ${width}×${height} finishes and exports the signed pack`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto("/#/judge");
    await button(page, "Focus view").click();
    await expect(page.locator("header")).toBeHidden();
    await tour(page);
    await page.keyboard.press("Escape");
    await expect(page.locator("header")).toBeVisible();
  });
}

test("downloaded standalone tour works in a fresh offline browser context", async ({ page, browser }, info) => {
  await page.goto("/#/judge");
  const saved = page.waitForEvent("download");
  await page.getByRole("link", { name: "Save offline tour" }).click();
  const file = await saved;
  expect(file.suggestedFilename()).toBe("judge-offline.html");
  const path = info.outputPath("judge-offline.html");
  await file.saveAs(path);
  expect(digest(await readFile(path))).toBe(digest(await readFile("web/dist/judge-offline.html")));
  const offline = await browser.newContext({ offline: true, viewport: { width: 1366, height: 768 } });
  try {
    const local = await offline.newPage();
    local.on("pageerror", (error) => expect.soft(error).toBeUndefined());
    await local.goto(pathToFileURL(path).href);
    await expect(local.locator("body")).toContainText("This file runs locally");
    await tour(local);
  } finally {
    await offline.close();
  }
});

test("Playground accepts an exact delivery, blocks both edits and rechecks local files", async ({ page }) => {
  await page.goto("/#/playground");
  const output = page.locator(".px-console");
  const pass = output.getByRole("heading", { name: "Verified original" });
  const fail = output.getByRole("heading", { name: "Import blocked" });
  await expect(pass).toBeVisible();
  await expect(output).toContainText(/Verified preferences\s*8/);
  await expect(output).toContainText(/Derived rows\s*2/);
  const zip = await download(page, button(page, "Original proof ZIP ↓"), original + ".zip");
  const data = await download(page, button(page, "Save this JSONL"), original + ".jsonl");
  expect(digest(zip)).toBe(zipHash);
  expect(digest(data)).toBe(jsonlHash);
  const starter = await download(page, page.getByRole("link", { name: "Download starter" }), "humanloop-starter.zip");
  expect(digest(starter)).toBe(digest(await readFile("web/dist/humanloop-starter.zip")));

  for (const [scenario, count] of [["Delete a row", 7], ["Edit an answer", 8]]) {
    await button(page, scenario).click();
    await expect(fail).toBeVisible();
    await expect(output).toContainText("Supplied training file differs");
    await expect(output).toContainText("0 rows imported");
    const changed = await download(page, button(page, "Save this JSONL"), original + "-modified.jsonl");
    expect(digest(changed)).not.toBe(jsonlHash);
    expect(changed.toString().trim().split("\n")).toHaveLength(count);
    await button(page, "Original").click();
    await expect(pass).toBeVisible();
  }

  await button(page, "Your files").click();
  await page.getByLabel(/Proof pack · ZIP/).setInputFiles({ name: "pack.zip", mimeType: "application/zip", buffer: zip });
  const training = page.getByLabel(/Training data · JSONL/);
  const supply = (buffer) => training.setInputFiles({ name: "input.jsonl", mimeType: "application/x-ndjson", buffer });
  await supply(data);
  await expect(pass).toBeVisible();
  await supply(data.subarray(data.indexOf(10) + 1));
  await expect(fail).toBeVisible();
  await expect(output).toContainText("Supplied training file differs");
});

// Each entry is either a transaction height list or the non-transaction evidence type.
const journeys = {
  7: [
    ["Escrow funded", [5738894]],
    ["Two IDs enrolled", [5738898, 5738906]],
    ["Second seat refused", [5738913, 5738916]],
    ["Choices signed", "Signed evidence"],
    ["Settlement recorded", "Saved contract state"],
    ["Certificate issued", [5741243]],
    ["Dataset reconstructed", "Browser verification"],
    ["Release decision", "Retrospective review"],
  ],
  8: [
    ["Escrow funded", [5739487]],
    ["Worker enrolled", [5739490]],
    ["Choices signed", "Signed evidence"],
    ["Two rows challenged", [5739502]],
    ["Challenge upheld", [5739506]],
    ["Settlement recorded", "Saved contract state"],
    ["Certificate issued", [5741061]],
    ["Dataset reconstructed", "Browser verification"],
  ],
};

for (const cid of [7, 8]) {
  test(`Evidence timeline keeps campaign ${cid} receipts and analysis separate`, async ({ page }) => {
    await page.goto(`/#/timeline/${cid}`);
    const entry = page.locator(".tl-grid article");
    const nav = page.getByRole("navigation", { name: "Evidence stages" });
    for (const [i, [title, source]] of journeys[cid].entries()) {
      if (i) await entry.getByRole("link", { name: "Next step" }).click();
      await expect(entry.getByRole("heading")).toHaveText(title);
      await expect(nav.locator('[aria-current="step"]')).toHaveAttribute("href", `#/timeline/${cid}/${i}`);
      const receipts = entry.locator(".tl-receipt");
      if (typeof source === "string") {
        await expect(receipts).toHaveCount(0);
        await expect(entry.locator(".tl-fact")).toContainText(source);
        await expect(entry).toContainText("no separate transaction proof");
        continue;
      }
      await expect(receipts).toHaveCount(source.length);
      for (const [index, height] of source.entries()) {
        const record = records.find((r) => r.cid === cid && r.height === height);
        const receipt = receipts.nth(index);
        const refused = height === 5738913 || height === 5738916;
        await expect(receipt).toContainText(refused ? "Refused · Code 5" : "Succeeded · Code 0");
        await expect(receipt.locator("code")).toHaveText(record.hash);
        await expect(receipt.getByRole("link", { name: `Block ${height}` })).toHaveAttribute(
          "href", "https://beta-hub-1317.explorer-testnet.me/cosmos/tx/v1beta1/txs/" + record.hash,
        );
      }
    }
    const other = cid === 7 ? 8 : 7;
    await entry.getByRole("link", { name: `Campaign ${other}` }).click();
    await expect(entry).toContainText(`Campaign 0${other} · Step 1 of 8`);
  });
}

test("A testnet outage leaves saved evidence usable and clearly labeled", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route("**/api/campaigns", (route) => route.fulfill({ json: [] }));
  await page.route("https://beta-hub-1317.explorer-testnet.me/**", (route) => route.abort());
  await page.goto("/");
  await expect(page.locator(".certified-stats b")).toHaveText(["5", "18", "3", "234"]);
  await button(page, "Change one vote").click();
  await expect(page.locator(".replay-note")).toContainText("Invalid signature");
  await fitsWidth(page);
  await button(page, "Restore original").click();
  await page.goto("/#/benchmark/7");
  await button(page, "Check saved #7 instead").click();
  await expect(page.getByText("Saved · 14 Dec 2026")).toBeVisible();
  await expect(page.getByText("Verified live", { exact: true })).toHaveCount(0);
  await fitsWidth(page);
  const proof = await download(page, button(page, "Download proof pack"), original + ".zip");
  expect(digest(proof)).toBe(zipHash);
  await page.getByRole("link", { name: /Inspect the quality review/ }).click();
  await expect(page.locator(".q-response")).toBeVisible();
  await fitsWidth(page);
});

for (const width of [320, 390]) {
  test(`Mobile navigation and review pages fit ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.goto("/#/submission");
    await expect(page.getByRole("heading", { name: "Explore the evidence" })).toBeVisible();
    await fitsWidth(page);
    await button(page, "Navigation").click();
    await page.getByRole("link", { name: "Developers", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Verified original" })).toBeVisible();
    await fitsWidth(page);
    await button(page, "Edit an answer").click();
    await expect(page.getByRole("heading", { name: "Import blocked" })).toBeVisible();
    await fitsWidth(page);
    await page.goto("/#/timeline/7/2");
    await expect(page.locator(".tl-receipt")).toHaveCount(2);
    await fitsWidth(page);
    await page.goto("/#/judge");
    await expect(page.locator(".tour-prompts")).toBeVisible();
    await fitsWidth(page);
    await button(page, "Release decision").click();
    await button(page, "Run example").click();
    await expect(page.locator(".tour-example")).toContainText("Returned 0");
    await fitsWidth(page);
  });
}
