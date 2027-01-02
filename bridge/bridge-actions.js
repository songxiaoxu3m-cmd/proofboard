// Actions ProofBoard shares with other agent sites, through its action bridge.
// Both are reads. score_opportunity is a pure deterministic computation over
// fields the caller supplies; get_board_state here returns only the public
// scoring method and limits (the bridge frame has no visitor board, so it can
// never leak one). Because neither returns anything beyond what the public
// page shows, both accept every caller origin ("*"). No write is shared:
// adding, receipts and clearing stay on ProofBoard's own page, where the
// visitor sees and confirms them.
import { opportunitySchema, scoreOpportunity, validateOpportunity } from "../js/proofboard-core.js";

class BridgeActions {
  static EVERY_SITE = ["*"];

  static registerActions(actions) {
    actions.register({
      name: "get_board_state",
      description: "Read ProofBoard's public scoring method and what it cannot do. From another site there is no visitor board to read: opportunities and receipts live only in a visitor's tab on ProofBoard's own page. Call it before explaining how scoring works. Changes nothing.",
      effect: "read",
      availability: "bridge",
      callerOrigins: BridgeActions.EVERY_SITE,
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      execute: () => ({
        today: new Date().toISOString().slice(0, 10),
        opportunities: [],
        receipts: [],
        note: "No visitor board is shared with other sites. Score an opportunity with website_score_opportunity, or send the visitor to ProofBoard's page to keep a board and receipts.",
        method: "EV = reward x win chance (paidPlaces/(entrants+1), scaled by skill and eligibility) "
          + "x payout chance (scaled by escrow evidence and payout route), minus entry fee. "
          + "All inputs are the visitor's; ProofBoard fetches no platform data and invents none.",
        cannotDo: [
          "fetch live listings, entrant counts or escrow status from any platform",
          "verify that a platform will actually pay",
          "submit entries, create accounts, or move money",
          "store the board anywhere but this tab",
        ],
      }),
    });
    actions.register({
      name: "score_opportunity",
      description: "Score one opportunity from fields the visitor gave, without adding it to any board. Returns verdict (pursue/verify_first/skip), expected-value range and per hour, red-flag score with reasons, and a proof checklist. Ask the visitor for any field they have not given; use unknown/unclear where they have not checked, never invent platform facts. Changes nothing.",
      effect: "read",
      availability: "bridge",
      callerOrigins: BridgeActions.EVERY_SITE,
      inputSchema: opportunitySchema(),
      execute: (args) => {
        const checked = validateOpportunity(args);
        if (!checked.ok) return checked;
        return { ok: true, opportunity: checked.value, score: scoreOpportunity(checked.value) };
      },
    });
  }
}

export const registerActions = BridgeActions.registerActions;
