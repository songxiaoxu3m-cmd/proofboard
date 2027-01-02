// ProofBoard core: pure, deterministic opportunity scoring.
// No DOM, no network, no invented platform facts. The page, the site actions
// and the bridge all call these same functions, so every surface agrees.

export const ESCROW_LEVELS = ["verified_escrow", "platform_held", "sponsor_promise", "none_found", "unknown"];
export const ELIGIBILITY_LEVELS = ["confirmed", "likely", "unclear", "ineligible"];
export const PAYOUT_LEVELS = ["clear", "partial", "unclear", "none"];
export const SKILL_LEVELS = ["strong", "moderate", "weak"];
export const AI_RULES = ["allowed", "disclosure_required", "prohibited", "unknown"];
export const DECISIONS = ["pursue", "verify_first", "skip"];

// Probability the money actually arrives, by evidence the visitor has seen.
// These are explicit, inspectable assumptions, returned with every score.
const ESCROW_PAYOUT_FACTOR = {
  verified_escrow: 0.95,
  platform_held: 0.85,
  sponsor_promise: 0.55,
  none_found: 0.2,
  unknown: 0.35,
};
const PAYOUT_ROUTE_FACTOR = { clear: 1, partial: 0.8, unclear: 0.55, none: 0.25 };
const SKILL_FACTOR = { strong: 1.8, moderate: 1, weak: 0.5 };
const ELIGIBILITY_FACTOR = { confirmed: 1, likely: 0.9, unclear: 0.5, ineligible: 0 };

const round2 = (n) => Math.round(n * 100) / 100;
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));

/**
 * Validate one opportunity. Returns {ok:false, reason, field} or {ok:true, value}
 * with trimmed strings and numeric fields as numbers. Changes nothing.
 */
export function validateOpportunity(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return { ok: false, reason: "An opportunity must be an object of fields.", field: "opportunity" };
  }
  const text = (field, max) => {
    const v = typeof input[field] === "string" ? input[field].trim() : "";
    if (!v) return { error: { ok: false, reason: `${field} is required.`, field } };
    if (v.length > max) return { error: { ok: false, reason: `${field} must be at most ${max} characters.`, field } };
    return { value: v };
  };
  const num = (field, min, max, integer = false) => {
    const v = Number(input[field]);
    if (!Number.isFinite(v)) return { error: { ok: false, reason: `${field} must be a number.`, field } };
    if (integer && !Number.isInteger(v)) return { error: { ok: false, reason: `${field} must be a whole number.`, field } };
    if (v < min || v > max) return { error: { ok: false, reason: `${field} must be between ${min} and ${max}.`, field } };
    return { value: v };
  };
  const choice = (field, allowed) => {
    if (!allowed.includes(input[field])) {
      return { error: { ok: false, reason: `${field} must be one of: ${allowed.join(", ")}.`, field } };
    }
    return { value: input[field] };
  };

  const parts = [
    ["platform", text("platform", 60)],
    ["title", text("title", 140)],
    ["rewardUsd", num("rewardUsd", 0, 10000000)],
    ["paidPlaces", num("paidPlaces", 1, 10000, true)],
    ["entrants", num("entrants", 0, 10000000, true)],
    ["entryFeeUsd", num("entryFeeUsd", 0, 1000000)],
    ["effortHours", num("effortHours", 0.1, 10000)],
    ["escrowEvidence", choice("escrowEvidence", ESCROW_LEVELS)],
    ["eligibilityFit", choice("eligibilityFit", ELIGIBILITY_LEVELS)],
    ["payoutRoute", choice("payoutRoute", PAYOUT_LEVELS)],
    ["skillFit", choice("skillFit", SKILL_LEVELS)],
    ["aiRules", choice("aiRules", AI_RULES)],
  ];
  const value = {};
  for (const [field, part] of parts) {
    if (part.error) return part.error;
    value[field] = part.value;
  }
  const deadline = typeof input.deadline === "string" ? input.deadline.trim() : "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(deadline) || Number.isNaN(Date.parse(`${deadline}T23:59:59Z`))) {
    return { ok: false, reason: "deadline must be a date like 2027-01-11.", field: "deadline" };
  }
  value.deadline = deadline;
  return { ok: true, value };
}

/**
 * Score one validated opportunity as of `now` (a Date). Deterministic:
 * the same inputs and clock always produce the same score.
 */
export function scoreOpportunity(opp, now = new Date()) {
  const deadlineMs = Date.parse(`${opp.deadline}T23:59:59Z`);
  const hoursLeft = (deadlineMs - now.getTime()) / 3600000;
  const deadlinePassed = hoursLeft < 0;

  const entrantsPerPlace = round2(opp.entrants / opp.paidPlaces);
  const baseWin = opp.paidPlaces / (opp.entrants + 1);
  const winProbability = deadlinePassed
    ? 0
    : clamp(baseWin * SKILL_FACTOR[opp.skillFit] * ELIGIBILITY_FACTOR[opp.eligibilityFit], 0, 0.9);
  const payoutProbability = clamp(
    ESCROW_PAYOUT_FACTOR[opp.escrowEvidence] * PAYOUT_ROUTE_FACTOR[opp.payoutRoute], 0, 1);

  const evGross = opp.rewardUsd * winProbability * payoutProbability;
  const evNet = evGross - opp.entryFeeUsd;
  const evLow = opp.rewardUsd * (winProbability * 0.5) * (payoutProbability * 0.7) - opp.entryFeeUsd;
  const evHigh = opp.rewardUsd * clamp(winProbability * 1.6, 0, 0.95) * clamp(payoutProbability * 1.1, 0, 1)
    - opp.entryFeeUsd;
  const evPerHour = evNet / opp.effortHours;

  const flags = [];
  const flag = (points, label) => { if (points > 0) flags.push({ points, label }); };
  flag({ verified_escrow: 0, platform_held: 6, sponsor_promise: 14, unknown: 22, none_found: 30 }[opp.escrowEvidence],
    opp.escrowEvidence === "none_found"
      ? "No escrow or held funds found: the prize is only a promise."
      : opp.escrowEvidence === "unknown"
        ? "Escrow/payout evidence not checked yet."
        : opp.escrowEvidence === "sponsor_promise"
          ? "Prize rests on a sponsor promise, not held funds."
          : "Funds are platform-held, not independently verifiable escrow.");
  flag({ confirmed: 0, likely: 6, unclear: 18, ineligible: 30 }[opp.eligibilityFit],
    opp.eligibilityFit === "ineligible"
      ? "You appear ineligible: effort here cannot pay."
      : opp.eligibilityFit === "unclear"
        ? "Eligibility is unclear (region, age, account age, KYC)."
        : "Eligibility likely but not confirmed in the official rules.");
  flag({ clear: 0, partial: 7, unclear: 14, none: 20 }[opp.payoutRoute],
    opp.payoutRoute === "none"
      ? "No payout route identified (wallet, bank, KYC, tax)."
      : opp.payoutRoute === "unclear"
        ? "Payout route unclear: how and when winners get paid is unstated."
        : "Payout route only partly documented.");
  flag({ allowed: 0, disclosure_required: 4, unknown: 10, prohibited: 25 }[opp.aiRules],
    opp.aiRules === "prohibited"
      ? "AI assistance is prohibited for this entry: do not use an agent to produce it."
      : opp.aiRules === "unknown"
        ? "AI/automation rules not checked yet."
        : "AI use needs disclosure: plan the disclosure before building.");
  if (opp.entryFeeUsd > 0) {
    const ratio = opp.rewardUsd > 0 ? opp.entryFeeUsd / opp.rewardUsd : 1;
    flag(clamp(Math.round(ratio * 200), 3, 10),
      `Entry fee of $${opp.entryFeeUsd} is at risk before any judging.`);
  }
  if (deadlinePassed) flag(20, "The deadline has already passed.");
  else if (hoursLeft < 48) flag(8, "Under 48 hours left: rushed work rarely wins.");
  else if (hoursLeft < opp.effortHours) flag(12, "Less time left than the effort you estimated.");
  if (entrantsPerPlace > 100) flag(10, `${entrantsPerPlace} entrants per paid place: a lottery, not a contest.`);
  else if (entrantsPerPlace > 50) flag(6, `${entrantsPerPlace} entrants per paid place is crowded.`);

  const redFlagScore = clamp(flags.reduce((sum, f) => sum + f.points, 0), 0, 100);

  let verdict;
  if (deadlinePassed || opp.eligibilityFit === "ineligible" || opp.aiRules === "prohibited"
      || redFlagScore >= 55 || evNet <= 0) {
    verdict = "skip";
  } else if (redFlagScore < 30 && evPerHour >= 8
      && (opp.escrowEvidence === "verified_escrow" || opp.escrowEvidence === "platform_held")) {
    verdict = "pursue";
  } else {
    verdict = "verify_first";
  }

  const checklist = [
    {
      item: "Escrow or held-funds evidence (contract/tx, platform balance, sponsor confirmation)",
      status: opp.escrowEvidence === "verified_escrow" || opp.escrowEvidence === "platform_held"
        ? "satisfied" : "missing",
    },
    {
      item: "Official rules read on the organizer's own site (not a repost or chat message)",
      status: "check",
    },
    {
      item: "Payout history: past winners named and actually paid, with dates",
      status: opp.escrowEvidence === "verified_escrow" ? "check" : "missing",
    },
    {
      item: "Eligibility confirmed for you (region, age, account age, KYC, team size)",
      status: opp.eligibilityFit === "confirmed" ? "satisfied"
        : opp.eligibilityFit === "ineligible" ? "missing" : "check",
    },
    {
      item: "Payout route you can actually receive (wallet/bank, KYC, tax, minimums, timing)",
      status: opp.payoutRoute === "clear" ? "satisfied" : opp.payoutRoute === "none" ? "missing" : "check",
    },
    {
      item: "AI/automation rules checked, and disclosure planned if required",
      status: opp.aiRules === "allowed" ? "satisfied" : opp.aiRules === "unknown" ? "missing" : "check",
    },
    {
      item: "Judging criteria and who judges, in writing, before building",
      status: "check",
    },
    {
      item: "Deadline, timezone and submission format confirmed from the official page",
      status: deadlinePassed ? "missing" : "check",
    },
  ];

  return {
    verdict,
    redFlagScore,
    redFlags: flags,
    expectedValueUsd: {
      low: round2(evLow),
      mid: round2(evNet),
      high: round2(evHigh),
      perHourMid: round2(evPerHour),
    },
    winProbability: round2(winProbability * 100) / 100,
    payoutProbability: round2(payoutProbability * 100) / 100,
    entrantsPerPaidPlace: entrantsPerPlace,
    hoursToDeadline: round2(hoursLeft),
    deadlinePassed,
    proofChecklist: checklist,
    assumptions: [
      "Win chance starts at paidPlaces/(entrants+1), scaled by skill fit (strong x1.8, moderate x1, weak x0.5) and eligibility.",
      "Payout chance scales with escrow evidence (verified 0.95, platform-held 0.85, sponsor promise 0.55, unknown 0.35, none found 0.2) and payout-route clarity.",
      "EV range uses half/1.6x the win chance. It is a decision aid from your inputs, not a fact about the platform.",
    ],
  };
}

/** Canonical JSON: object keys sorted at every depth, so hashes are stable. */
export function canonicalJson(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(",")}}`;
}

/** SHA-256 hex of a string, via Web Crypto (browser and Node 22+). */
export async function sha256Hex(text) {
  const digest = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Build a local, verifiable decision receipt. The hash covers the canonical
 * JSON of everything except the hash itself, so anyone can recompute it.
 */
export async function buildReceipt({ opportunity, score, decision, boardVersion, createdAt }) {
  const body = {
    type: "proofboard.decision-receipt/v1",
    createdAt,
    boardVersion,
    decision,
    opportunity,
    verdict: score.verdict,
    redFlagScore: score.redFlagScore,
    expectedValueUsd: score.expectedValueUsd,
    proofChecklist: score.proofChecklist,
    note: "Local record created in the visitor's browser. It proves what was decided from these inputs, not that the platform will pay.",
  };
  const sha256 = await sha256Hex(canonicalJson(body));
  return { ...body, sha256 };
}

/** Recompute a receipt's hash and compare. Returns true only on an exact match. */
export async function verifyReceipt(receipt) {
  if (!receipt || typeof receipt.sha256 !== "string") return false;
  const { sha256, ...body } = receipt;
  return (await sha256Hex(canonicalJson(body))) === sha256;
}

/** JSON schema for one opportunity, shared by page actions and the bridge. */
export function opportunitySchema() {
  return {
    type: "object",
    additionalProperties: false,
    required: ["platform", "title", "rewardUsd", "paidPlaces", "entrants", "deadline",
      "entryFeeUsd", "effortHours", "escrowEvidence", "eligibilityFit", "payoutRoute",
      "skillFit", "aiRules"],
    properties: {
      platform: { type: "string", minLength: 1, maxLength: 60, description: "Platform name as the visitor gave it." },
      title: { type: "string", minLength: 1, maxLength: 140, description: "Opportunity title as the visitor gave it." },
      rewardUsd: { type: "number", minimum: 0, maximum: 10000000, description: "Reward in USD for the visitor's place." },
      paidPlaces: { type: "integer", minimum: 1, maximum: 10000, description: "How many places get paid." },
      entrants: { type: "integer", minimum: 0, maximum: 10000000, description: "Current entrants/submissions the visitor saw." },
      deadline: { type: "string", format: "date", description: "Deadline date YYYY-MM-DD (UTC) from the official page." },
      entryFeeUsd: { type: "number", minimum: 0, maximum: 1000000, description: "Entry fee in USD, 0 if none." },
      effortHours: { type: "number", minimum: 0.1, maximum: 10000, description: "Visitor's estimated effort in hours." },
      escrowEvidence: { type: "string", enum: ESCROW_LEVELS, description: "Evidence seen: verified_escrow, platform_held, sponsor_promise, none_found, or unknown if unchecked. Never guess." },
      eligibilityFit: { type: "string", enum: ELIGIBILITY_LEVELS, description: "Visitor's eligibility: confirmed, likely, unclear, ineligible." },
      payoutRoute: { type: "string", enum: PAYOUT_LEVELS, description: "Payout route clarity: clear, partial, unclear, none." },
      skillFit: { type: "string", enum: SKILL_LEVELS, description: "Visitor's skill fit: strong, moderate, weak." },
      aiRules: { type: "string", enum: AI_RULES, description: "AI rules: allowed, disclosure_required, prohibited, unknown if unchecked." },
    },
  };
}
