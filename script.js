// ProofBoard page. The buttons/forms here and the agent actions in
// site-actions.js call the same App.page methods, so both follow one set of rules.
import { buildReceipt, scoreOpportunity, validateOpportunity, DECISIONS } from "./js/proofboard-core.js";

const FIELDS = ["platform", "title", "rewardUsd", "paidPlaces", "entrants", "deadline",
  "entryFeeUsd", "effortHours", "escrowEvidence", "eligibilityFit", "payoutRoute",
  "skillFit", "aiRules"];

const VERDICT_LABEL = { pursue: "Pursue", verify_first: "Verify first", skip: "Skip" };
const money = (n) => `$${Number(n).toLocaleString("en-US", { maximumFractionDigits: 2 })}`;

class ProofBoardPage {
  constructor() {
    this.version = 0;
    this.nextId = 1;
    this.opportunities = [];
    this.receipts = [];
    this.el = {};
    for (const id of ["opp-form", "form-error", "example-btn", "clear-btn", "board",
      "board-summary", "receipts", ...FIELDS.map((f) => `f-${f}`)]) {
      this.el[id] = document.getElementById(id);
    }
    this.el["opp-form"].addEventListener("submit", (event) => {
      event.preventDefault();
      const input = {};
      for (const field of FIELDS) input[field] = this.el[`f-${field}`].value;
      const result = this.addOpportunity(input);
      this.el["form-error"].textContent = result.ok ? "" : result.reason;
    });
    this.el["example-btn"].addEventListener("click", () => {
      const result = this.loadExample();
      this.el["form-error"].textContent = result.ok ? "" : result.reason;
    });
    this.el["clear-btn"].addEventListener("click", () => {
      const result = this.clearBoard({ expectedVersion: this.version });
      this.el["form-error"].textContent = result.ok ? "" : result.reason;
    });
    this.render();
  }

  /** Plain-JSON state for the agent and tests. Copies, never live objects. */
  getState() {
    const now = new Date();
    return {
      today: now.toISOString().slice(0, 10),
      version: this.version,
      opportunities: this.opportunities.map((o) => ({
        ...o, score: scoreOpportunity(o, now),
      })),
      receipts: this.receipts.map((r) => ({
        sha256: r.sha256, decision: r.decision, verdict: r.verdict,
        createdAt: r.createdAt, title: r.opportunity.title, platform: r.opportunity.platform,
      })),
      method: "EV = reward x win chance (paidPlaces/(entrants+1), scaled by skill and eligibility) "
        + "x payout chance (scaled by escrow evidence and payout route), minus entry fee. "
        + "All inputs are the visitor's; ProofBoard fetches no platform data and invents none.",
      cannotDo: [
        "fetch live listings, entrant counts or escrow status from any platform",
        "verify that a platform will actually pay",
        "submit entries, create accounts, or move money",
        "store the board anywhere but this tab",
      ],
    };
  }

  /** Score without touching the board. Refuses bad input with {ok:false,...}. */
  scoreOnly(input) {
    const checked = validateOpportunity(input);
    if (!checked.ok) return checked;
    return { ok: true, opportunity: checked.value, score: scoreOpportunity(checked.value) };
  }

  /** Score and add to the visible board. */
  addOpportunity(input, { hypothetical = false } = {}) {
    const checked = validateOpportunity(input);
    if (!checked.ok) return checked;
    const entry = {
      id: `opp-${this.nextId++}`,
      hypothetical,
      ...checked.value,
    };
    entry.score = scoreOpportunity(entry);
    this.opportunities.push(entry);
    this.version += 1;
    this.el["form-error"].textContent = "";
    this.render();
    return { ok: true, version: this.version, added: { ...entry }, boardSize: this.opportunities.length };
  }

  /** A clearly labelled invented example, so visitors can see a full audit. */
  loadExample() {
    const deadline = new Date(Date.now() + 21 * 86400000).toISOString().slice(0, 10);
    return this.addOpportunity({
      platform: "Hypothetical Example Platform",
      title: "Hypothetical example: build a public-data dashboard",
      rewardUsd: 2000, paidPlaces: 3, entrants: 40, deadline,
      entryFeeUsd: 0, effortHours: 12,
      escrowEvidence: "platform_held", eligibilityFit: "likely",
      payoutRoute: "clear", skillFit: "strong", aiRules: "disclosure_required",
    }, { hypothetical: true });
  }

  /** Read-only check for createReceipt; the dialog and the operation share it. */
  checkCreateReceipt(args = {}) {
    const entry = this.opportunities.find((o) => o.id === args.opportunityId);
    if (!entry) {
      return { ok: false, reason: `No opportunity with id ${args.opportunityId} is on the board. Read the board again.`, field: "opportunityId" };
    }
    if (args.expectedVersion !== this.version) {
      return { ok: false, reason: `The board changed (version ${this.version}, you confirmed ${args.expectedVersion}). Read it again before creating a receipt.`, field: "expectedVersion" };
    }
    const decision = args.decision ?? scoreOpportunity(entry).verdict;
    if (!DECISIONS.includes(decision)) {
      return { ok: false, reason: `decision must be one of: ${DECISIONS.join(", ")}.`, field: "decision" };
    }
    return { ok: true, entry, decision, score: scoreOpportunity(entry) };
  }

  /** Freeze a local verifiable receipt. Irreversible: receipts are never edited. */
  async createReceipt(args = {}) {
    const check = this.checkCreateReceipt(args);
    if (!check.ok) return check;
    const { score, ...opportunity } = check.entry;
    const receipt = await buildReceipt({
      opportunity,
      score: check.score,
      decision: check.decision,
      boardVersion: this.version,
      createdAt: new Date().toISOString(),
    });
    this.receipts.push(receipt);
    this.version += 1;
    this.render();
    return { ok: true, version: this.version, receipt };
  }

  /** Read-only check for clearBoard. */
  checkClearBoard(args = {}) {
    if (args.expectedVersion !== this.version) {
      return { ok: false, reason: `The board changed (version ${this.version}, you confirmed ${args.expectedVersion}). Read it again before clearing.`, field: "expectedVersion" };
    }
    if (this.opportunities.length === 0 && this.receipts.length === 0) {
      return { ok: false, reason: "The board is already empty; there is nothing to clear.", field: "expectedVersion" };
    }
    return { ok: true, opportunities: this.opportunities.length, receipts: this.receipts.length };
  }

  /** Remove every opportunity and receipt from this tab. Cannot be undone. */
  clearBoard(args = {}) {
    const check = this.checkClearBoard(args);
    if (!check.ok) return check;
    this.opportunities = [];
    this.receipts = [];
    this.version += 1;
    this.render();
    return { ok: true, version: this.version, cleared: check };
  }

  render() {
    const board = this.el.board;
    const sorted = [...this.opportunities]
      .sort((a, b) => b.score.expectedValueUsd.perHourMid - a.score.expectedValueUsd.perHourMid);
    this.el["board-summary"].textContent = this.opportunities.length
      ? `${this.opportunities.length} opportunit${this.opportunities.length === 1 ? "y" : "ies"} scored, `
        + `best EV/hour first. Board version ${this.version}.`
      : "Nothing scored yet. Your board lives only in this tab.";
    board.replaceChildren(...sorted.map((o) => this.card(o)));

    const receiptsEl = this.el.receipts;
    if (!this.receipts.length) {
      const p = document.createElement("p");
      p.textContent = "No receipts yet. Score an opportunity, then create its receipt.";
      receiptsEl.replaceChildren(p);
    } else {
      receiptsEl.replaceChildren(...this.receipts.map((r) => this.receiptCard(r)));
    }
  }

  card(o) {
    const s = o.score;
    const el = document.createElement("article");
    el.className = "card";
    const h = document.createElement("h3");
    h.textContent = o.title;
    const meta = document.createElement("p");
    meta.className = "meta";
    meta.textContent = `${o.platform} · ${money(o.rewardUsd)} · ${o.paidPlaces} paid place(s) · `
      + `${o.entrants} entrants · deadline ${o.deadline} · ${o.effortHours}h effort`
      + (o.hypothetical ? " · HYPOTHETICAL EXAMPLE — not a real listing" : "");
    if (o.hypothetical) meta.className = "meta hypo";
    const verdict = document.createElement("span");
    verdict.className = `verdict verdict-${s.verdict}`;
    verdict.textContent = VERDICT_LABEL[s.verdict];

    const stats = document.createElement("div");
    stats.className = "stats";
    const stat = (value, label) => {
      const d = document.createElement("div");
      d.className = "stat";
      const b = document.createElement("b"); b.textContent = value;
      const sp = document.createElement("span"); sp.textContent = label;
      d.append(b, sp);
      return d;
    };
    stats.append(
      stat(`${money(s.expectedValueUsd.low)} … ${money(s.expectedValueUsd.high)}`, "expected value range"),
      stat(`${money(s.expectedValueUsd.perHourMid)}/h`, "EV per hour (mid)"),
      stat(String(s.redFlagScore), "red-flag score / 100"),
      stat(String(s.entrantsPerPaidPlace), "entrants per paid place"),
    );

    const flags = document.createElement("ul");
    flags.className = "flags";
    for (const f of s.redFlags) {
      const li = document.createElement("li");
      li.textContent = `+${f.points} — ${f.label}`;
      flags.append(li);
    }
    if (!s.redFlags.length) {
      const li = document.createElement("li");
      li.textContent = "No red flags from these inputs. Still demand the proof below.";
      flags.append(li);
    }

    const checklist = document.createElement("ul");
    checklist.className = "checklist";
    for (const c of s.proofChecklist) {
      const li = document.createElement("li");
      const mark = document.createElement("strong");
      mark.className = `status-${c.status}`;
      mark.textContent = c.status === "satisfied" ? "✓ " : c.status === "missing" ? "✗ " : "? ";
      li.append(mark, c.item);
      checklist.append(li);
    }

    const btn = document.createElement("button");
    btn.type = "button";
    btn.textContent = "Create decision receipt (local JSON + SHA-256)";
    btn.addEventListener("click", async () => {
      const result = await this.createReceipt({ opportunityId: o.id, expectedVersion: this.version });
      this.el["form-error"].textContent = result.ok ? "" : result.reason;
    });
    el.append(h, meta, verdict, stats, flags, checklist, btn);
    return el;
  }

  receiptCard(r) {
    const el = document.createElement("div");
    el.className = "receipt";
    const p = document.createElement("p");
    p.textContent = `${r.opportunity.title} — decision: ${VERDICT_LABEL[r.decision]} `
      + `(verdict ${VERDICT_LABEL[r.verdict]}, red flags ${r.redFlagScore}) · ${r.createdAt}`;
    const code = document.createElement("code");
    code.textContent = `SHA-256 ${r.sha256}`;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.textContent = "Download receipt JSON";
    btn.addEventListener("click", () => {
      const blob = new Blob([JSON.stringify(r, null, 2)], { type: "application/json" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `proofboard-receipt-${r.sha256.slice(0, 12)}.json`;
      a.click();
      URL.revokeObjectURL(a.href);
    });
    el.append(p, code, btn);
    return el;
  }
}

export class App {
  static page = new ProofBoardPage();
}
