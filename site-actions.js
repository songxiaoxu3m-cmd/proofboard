// Registers ProofBoard's operations with the agent runtime.
// agent-manifest.json loads this module through "actions.module". Only the names in
// "actions.agentTools" become model tools, called website_<name>.
// Imported by the same URL index.html loads, so actions share the page's state.
import { App } from "./script.js";
import { DECISIONS, opportunitySchema } from "./js/proofboard-core.js";

class SiteActions {
  static registerActions(actions) {
    actions.register({
      name: "get_board_state",
      description: "Read the visitor's ProofBoard: today's date, board version, every scored opportunity with verdict/EV/red flags/checklist, receipt summaries, the scoring method, and what ProofBoard cannot do. Call it before answering about the board, and again in each turn that needs it: the visitor can also use the page. Changes nothing.",
      effect: "read",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      execute: () => App.page.getState(),
    });
    actions.register({
      name: "score_opportunity",
      description: "Score one opportunity from fields the visitor gave, without adding it to the board. Returns verdict (pursue/verify_first/skip), expected-value range and per hour, red-flag score with reasons, and a proof checklist. Ask the visitor for any field they have not given; use unknown/unclear where they have not checked, never invent platform facts. Changes nothing.",
      effect: "read",
      inputSchema: opportunitySchema(),
      execute: (args) => App.page.scoreOnly(args),
    });
    actions.register({
      name: "add_opportunity",
      description: "Call it only when the visitor asks to add or track an opportunity. Scores it and adds it to the visible board, keeping existing entries. Same fields as website_score_opportunity; ask for missing fields instead of guessing. Returns the added entry with its id and score, and the new board version, or ok false with a reason.",
      effect: "write",
      inputSchema: opportunitySchema(),
      execute: (args) => App.page.addOpportunity(args),
    });
    actions.register({
      name: "create_receipt",
      description: "Freeze a local verifiable decision receipt (JSON + SHA-256, computed in the browser; nothing is uploaded) for one board opportunity. In the turn you call it, first call website_get_board_state and wait for its result: pass its current version as expectedVersion and an opportunity id from it. decision defaults to the verdict. The browser asks the visitor to confirm. Receipts cannot be edited afterwards.",
      effect: "irreversible",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["opportunityId", "expectedVersion"],
        properties: {
          opportunityId: { type: "string", minLength: 1, maxLength: 40, description: "Opportunity id from website_get_board_state, such as opp-1." },
          expectedVersion: { type: "integer", minimum: 0, description: "Latest board version in this turn, from website_get_board_state or a change made after it." },
          decision: { type: "string", enum: DECISIONS, description: "Optional decision to freeze; defaults to the score's verdict." },
        },
      },
      execute: (args) => App.page.createReceipt(args),
    });
    actions.register({
      name: "clear_board",
      description: "Remove every opportunity and receipt from the visitor's board in this tab. Cannot be undone. In the turn you call it, first call website_get_board_state and wait for its result: pass its current version as expectedVersion. The browser asks the visitor to confirm.",
      effect: "irreversible",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["expectedVersion"],
        properties: {
          expectedVersion: { type: "integer", minimum: 0, description: "Latest board version in this turn, from website_get_board_state." },
        },
      },
      execute: (args) => App.page.clearBoard(args),
    });
  }
}

export const registerActions = SiteActions.registerActions;
