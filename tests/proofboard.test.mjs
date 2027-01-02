// ProofBoard-specific tests: deterministic scoring (hand-computed), validation
// refusals, receipt hashing/tamper evidence, bridge sharing, clear_board.
// Run with the rest: node --test "tests/*.test.mjs"
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { StubDocument } from "./stub_document.mjs";
import { StubOption } from "./stub_option.mjs";
import {
  scoreOpportunity, validateOpportunity, verifyReceipt,
} from "../js/proofboard-core.js";

globalThis.document = StubDocument.fromHtml(
  await readFile(new URL("../index.html", import.meta.url), "utf8"), "http://localhost:8080/");
globalThis.Option = StubOption;
const { App } = await import("../script.js");
const { AssistantMount } = await import("../site.js");
const bridge = await import("../bridge/bridge-actions.js");

const NOW = new Date("2026-12-24T00:00:00Z");
const GOOD = {
  platform: "ExampleBounties", title: "Dashboard challenge", rewardUsd: 2000,
  paidPlaces: 3, entrants: 40, deadline: "2027-01-14", entryFeeUsd: 0,
  effortHours: 12, escrowEvidence: "platform_held", eligibilityFit: "likely",
  payoutRoute: "clear", skillFit: "strong", aiRules: "disclosure_required",
};

test("scoring is deterministic and matches hand-computed EV", () => {
  const a = scoreOpportunity(GOOD, NOW);
  const b = scoreOpportunity(GOOD, NOW);
  assert.deepEqual(a, b);
  // win = 3/41 * 1.8 * 0.9 = 0.11854; payout = 0.85; EV = 2000*0.11854*0.85 = 201.51
  assert.equal(a.expectedValueUsd.mid, 201.51);
  assert.equal(a.expectedValueUsd.perHourMid, 16.79);
  assert.ok(a.expectedValueUsd.low < a.expectedValueUsd.mid);
  assert.ok(a.expectedValueUsd.high > a.expectedValueUsd.mid);
  // red flags: platform-held 6 + likely eligibility 6 + disclosure 4
  assert.equal(a.redFlagScore, 16);
  assert.equal(a.verdict, "pursue");
  assert.equal(a.entrantsPerPaidPlace, 13.33);
});

test("unfunded, crowded, fee-charging opportunity is a skip with named flags", () => {
  const s = scoreOpportunity({
    ...GOOD, rewardUsd: 500, paidPlaces: 1, entrants: 500, entryFeeUsd: 25,
    effortHours: 20, escrowEvidence: "none_found", eligibilityFit: "unclear",
    payoutRoute: "unclear", skillFit: "weak", aiRules: "unknown",
  }, NOW);
  assert.equal(s.verdict, "skip");
  // 30 escrow + 18 eligibility + 14 payout + 10 AI + 10 fee + 10 crowd
  assert.equal(s.redFlagScore, 92);
  assert.ok(s.redFlags.some((f) => /only a promise/.test(f.label)));
  assert.equal(s.proofChecklist.find((c) => /Escrow/.test(c.item)).status, "missing");
});

test("sponsor promise with decent maths is verify_first, never pursue", () => {
  const s = scoreOpportunity({ ...GOOD, escrowEvidence: "sponsor_promise" }, NOW);
  assert.equal(s.verdict, "verify_first");
});

test("ineligible, AI-prohibited and expired are always skip", () => {
  assert.equal(scoreOpportunity({ ...GOOD, eligibilityFit: "ineligible" }, NOW).verdict, "skip");
  assert.equal(scoreOpportunity({ ...GOOD, aiRules: "prohibited" }, NOW).verdict, "skip");
  const expired = scoreOpportunity({ ...GOOD, deadline: "2026-12-01" }, NOW);
  assert.equal(expired.verdict, "skip");
  assert.equal(expired.deadlinePassed, true);
});

test("validation refuses bad input by field and changes nothing", () => {
  for (const [patch, field] of [
    [{ platform: "  " }, "platform"],
    [{ rewardUsd: -5 }, "rewardUsd"],
    [{ paidPlaces: 0 }, "paidPlaces"],
    [{ entrants: 1.5 }, "entrants"],
    [{ deadline: "next Friday" }, "deadline"],
    [{ escrowEvidence: "probably" }, "escrowEvidence"],
    [{ effortHours: 0 }, "effortHours"],
  ]) {
    const r = validateOpportunity({ ...GOOD, ...patch });
    assert.equal(r.ok, false, JSON.stringify(patch));
    assert.equal(r.field, field);
  }
  const before = App.page.getState();
  const refused = App.page.addOpportunity({ ...GOOD, title: "" });
  assert.equal(refused.ok, false);
  assert.deepEqual(App.page.getState().opportunities, before.opportunities);
  assert.equal(App.page.getState().version, before.version);
});

test("scoreOnly leaves the board untouched", () => {
  const before = App.page.getState();
  const r = App.page.scoreOnly(GOOD);
  assert.equal(r.ok, true);
  assert.equal(r.score.verdict, "pursue");
  assert.deepEqual(App.page.getState(), before);
});

test("hypothetical example is labelled hypothetical in state and page", () => {
  const r = App.page.loadExample();
  assert.equal(r.ok, true);
  assert.equal(r.added.hypothetical, true);
  assert.match(r.added.title, /Hypothetical example/);
  const boardText = JSON.stringify(document.getElementById("board").children,
    (k, v) => (k === "handlers" ? undefined : v));
  assert.match(boardText, /HYPOTHETICAL EXAMPLE/);
});

test("receipt hash verifies, and tampering breaks it", async () => {
  const added = App.page.addOpportunity(GOOD);
  assert.equal(added.ok, true);
  const made = await App.page.createReceipt({
    opportunityId: added.added.id, expectedVersion: App.page.version,
  });
  assert.equal(made.ok, true);
  assert.match(made.receipt.sha256, /^[0-9a-f]{64}$/);
  assert.equal(made.receipt.decision, made.receipt.verdict);
  assert.equal(await verifyReceipt(made.receipt), true);
  const tampered = { ...made.receipt, decision: "pursue", redFlagScore: 0 };
  assert.equal(await verifyReceipt(tampered), false);
  // Stale version and unknown id refuse without storing another receipt.
  const count = App.page.receipts.length;
  assert.equal((await App.page.createReceipt({
    opportunityId: added.added.id, expectedVersion: App.page.version + 1,
  })).ok, false);
  assert.equal((await App.page.createReceipt({
    opportunityId: "opp-9999", expectedVersion: App.page.version,
  })).ok, false);
  assert.equal(App.page.receipts.length, count);
});

test("bridge shares only reads, scores identically, leaks no board", async () => {
  const definitions = [];
  bridge.registerActions({ register: definitions.push.bind(definitions) });
  assert.deepEqual(definitions.map((d) => d.name).sort(),
    ["get_board_state", "score_opportunity"]);
  for (const d of definitions) {
    assert.equal(d.effect, "read");
    assert.equal(d.availability, "bridge");
    assert.deepEqual(d.callerOrigins, ["*"]);
  }
  const score = definitions.find((d) => d.name === "score_opportunity");
  const viaBridge = score.execute(GOOD);
  assert.equal(viaBridge.ok, true);
  assert.equal(viaBridge.score.verdict, "pursue");
  const state = definitions.find((d) => d.name === "get_board_state").execute();
  assert.deepEqual(state.opportunities, []);
  assert.deepEqual(state.receipts, []);
  assert.match(state.note, /No visitor board is shared/);
});

test("clear_board dialog details, refusal, and approved clear", () => {
  assert.ok(App.page.opportunities.length > 0);
  const stale = AssistantMount.dialogContent({
    action: "clear_board", origin: "http://localhost:8080", effect: "irreversible",
    arguments: { expectedVersion: App.page.version + 5 },
  });
  assert.match(stale.refusal, /board changed/);
  const good = AssistantMount.dialogContent({
    action: "clear_board", origin: "http://localhost:8080", effect: "irreversible",
    arguments: { expectedVersion: App.page.version },
  });
  assert.equal(good.refusal, undefined);
  assert.equal(Number(good.details["Opportunities removed"]), App.page.opportunities.length);
  const cleared = App.page.clearBoard({ expectedVersion: App.page.version });
  assert.equal(cleared.ok, true);
  assert.equal(App.page.opportunities.length, 0);
  assert.equal(App.page.receipts.length, 0);
  // Clearing an empty board refuses.
  assert.equal(App.page.clearBoard({ expectedVersion: App.page.version }).ok, false);
});

test("page form adds through the same operation and shows refusals", () => {
  const set = (id, value) => { document.getElementById(id).value = value; };
  const future = new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10);
  set("f-platform", "ExampleBounties"); set("f-title", "Form bounty");
  set("f-rewardUsd", "800"); set("f-paidPlaces", "2"); set("f-entrants", "20");
  set("f-deadline", future); set("f-entryFeeUsd", "0"); set("f-effortHours", "6");
  set("f-escrowEvidence", "verified_escrow"); set("f-eligibilityFit", "confirmed");
  set("f-payoutRoute", "clear"); set("f-skillFit", "moderate"); set("f-aiRules", "allowed");
  document.getElementById("opp-form").dispatch("submit", { preventDefault() {} });
  assert.equal(App.page.opportunities.at(-1).title, "Form bounty");
  assert.equal(document.getElementById("form-error").textContent, "");
  set("f-title", "");
  document.getElementById("opp-form").dispatch("submit", { preventDefault() {} });
  assert.match(document.getElementById("form-error").textContent, /title is required/);
});
