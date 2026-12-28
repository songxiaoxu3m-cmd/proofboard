# ProofBoard — escrow, or it didn't happen

An open agentic website for bounty and hackathon hunters: before you spend
hours on an opportunity, score whether it is **real** (funded, eligible,
payable) and **winnable** (field size, skill fit, effort). ProofBoard computes
a deterministic expected-value range, a red-flag score with named reasons, a
verdict — **pursue / verify first / skip** — and a proof checklist of evidence
to demand. A decision can be frozen as a local JSON receipt with a SHA-256
hash computed in the browser, so it cannot be quietly edited afterwards.

No account, no server, no live platform data fetched or invented: every input
is supplied by the visitor, every assumption is printed with the score, and
the one built-in example is labelled hypothetical everywhere it appears.

Built for the Open Agentic Web Challenge with the `agentify-website` skill
from the agentic-web spec repository (Apache-2.0). The browser runtime in
`runtime/` is that skill's runtime, copied unchanged.

## Run it locally

From the agentic-web repository root (the folder containing `skills/`), with
this site at `proofboard/`:

```shell
node skills/agentify-website/scripts/serve_site.mjs proofboard --port 8080
```

Then open <http://127.0.0.1:8080/>. ES modules and `fetch` need HTTP, so
`file://` will not work. The page works fully without the assistant; the
assistant needs the visitor's own LLM key, added in **⚙ AI model settings**
on the page (BYOK). On localhost the runtime copies saved setups, key
included, into a cookie any local site can read — use a low-spending-limit
key for local checks, then delete the saved setup and close the tab.

Rebuild / verify the agent network and run the tests (Node 22+):

```shell
node skills/agentify-website/scripts/build_network.mjs proofboard/proofboard.hocon --manifest proofboard/agent-manifest.json
node skills/agentify-website/scripts/build_network.mjs proofboard/proofboard.hocon --manifest proofboard/agent-manifest.json --check
node --test "proofboard/tests/*.test.mjs"
```

## How it works

- `js/proofboard-core.js` — pure, deterministic scoring (no DOM, no network).
  Win chance = paidPlaces/(entrants+1), scaled by skill fit and eligibility.
  Payout chance scales with escrow evidence (verified 0.95, platform-held
  0.85, sponsor promise 0.55, unknown 0.35, none found 0.2) and payout-route
  clarity. EV = reward × win × payout − entry fee, as a range and per hour.
  Red flags add points for missing escrow, unclear eligibility/payout,
  prohibited or unknown AI rules, entry fees, impossible deadlines and
  lottery-sized fields. `pursue` requires held funds, red flags < 30 and
  EV/hour ≥ $8; ineligible, AI-prohibited, expired or negative-EV is `skip`;
  everything else is `verify_first`. Also: canonical JSON, SHA-256 receipts
  (`proofboard.decision-receipt/v1`) and receipt verification.
- `script.js` — the page and its state (board, receipts, version counter).
  Buttons/forms and agent actions call the same `App.page` methods.
- `site-actions.js` — the five site actions (below), wrapping the page.
- `proofboard.hocon` — the agent network source of truth;
  `proofboard.network.json`, `agent-mcp.json`, `.well-known/*` and
  `bridge/action-bridge.html` + `bridge/agent-manifest.json` are generated
  by the build script. Never edit generated files by hand.
- `bridge/bridge-actions.js` — what other agent sites may call: the two
  reads only. `score_opportunity` is a pure computation over caller-supplied
  fields; bridge `get_board_state` returns only the public method and limits
  (there is no visitor board in the bridge frame, so none can leak). Both
  therefore accept every caller origin. Writes (add, receipt, clear) are
  never shared; they stay on this page where the visitor confirms them.
- `site.js` — mounts the assistant, with visitor-written confirmation
  dialogs for the two irreversible actions, showing real details from the
  page's own read-only checks.
- `agent-manifest.json`, `links.json`, `_headers` — public bundle files and
  Netlify-style hosting headers (see below).
- `tests/` — the skill's template tests adapted to ProofBoard, plus
  `proofboard.test.mjs` (hand-computed scoring, refusals, receipt tamper
  evidence, bridge sharing, clear-board dialog, form flow). 29 tests, no LLM
  calls: a scripted model drives the real runtime and page code.

### Agents and actions

| Agent | Job | Tools |
| --- | --- | --- |
| `proofboard_assistant` (front) | Triage, score, keep the board, explain verdicts | `website_get_board_state`, `website_score_opportunity`, `website_add_opportunity`, delegates to auditor |
| `proofboard_auditor` (specialist) | Deep audit, decision receipts, clearing — the only agent with irreversible actions (separate workflow + separate permissions) | `website_get_board_state`, `website_score_opportunity`, `website_create_receipt`, `website_clear_board` |

| Action | Effect | What it does |
| --- | --- | --- |
| `get_board_state` | read | Today, board version, scored opportunities, receipt summaries, method, limits |
| `score_opportunity` | read | Score supplied fields; changes nothing. Also shared via bridge |
| `add_opportunity` | write | Score and add to the visible board (only when the visitor asks) |
| `create_receipt` | irreversible | Freeze a local JSON + SHA-256 decision receipt; visitor confirms; version-checked |
| `clear_board` | irreversible | Remove all opportunities and receipts from the tab; visitor confirms; version-checked |

Agents ground facts only in tool results and the conversation. They must ask
for missing fields, use `unknown`/`unclear` where the visitor has not
checked, and never fill a field from their own knowledge of a platform. One
sample query deliberately asks for something ProofBoard cannot do (checking
real escrow and submitting an entry) so the honest decline is demonstrable.

### Privacy and limits

- The board and receipts live only in the visitor's tab. Receipt creation is
  local; nothing is uploaded. Downloading a receipt is a local file save.
- The assistant sends the visitor's messages, and the page data it reads, to
  the LLM provider the visitor picks with their own key.
- Static hosting only, with the skill's patched nsdeploy runtime. `write`
  actions run without a confirmation dialog (a known spec gap); irreversible
  actions always confirm. The network file, including instructions, is public.
- EV is a decision aid from visitor-supplied inputs and stated assumptions,
  not a fact about any platform and not financial advice.

## Judging-criteria mapping

- **Technological implementation** — a real two-agent Neuro SAN network
  (front + auditor specialist with separate permissions) over five typed
  site actions shared by UI and agents; deterministic scoring core reused by
  page, actions and cross-site bridge; canonical-JSON SHA-256 receipts
  verifiable offline; generated discovery files (`agent-manifest.json`,
  `agent-mcp.json`, `.well-known/nsdeploy*.json`); 29 Node tests including
  scripted-model tool runs, dialog/refusal flows and a per-call token budget
  check; clean `build_network.mjs --check`.
- **Design** — dark navy/cyan/violet identity, verdict-first cards with EV
  range, EV/hour, red-flag score and entrants-per-place at a glance, named
  red flags and a ✓/?/✗ proof checklist; the page is fully usable without
  the assistant or a key; confirmation dialogs name real consequences.
- **Potential impact** — bounty/hackathon hunters routinely burn days on
  unfunded, ineligible or lottery-sized opportunities. Pricing proof into
  EV, and letting *other* agent sites call the scorer through the bridge,
  turns one hunter's hard lesson into shared infrastructure for the agentic
  web: any assistant can ask ProofBoard "is this worth it?" before its user
  builds anything.
- **Quality of idea** — "escrow, or it didn't happen": instead of another
  listing aggregator with invented data, ProofBoard refuses to invent,
  scores the evidence itself, and freezes the decision in a tamper-evident
  receipt the hunter can revisit when the platform does or doesn't pay.

## Hosting

Any static host over HTTPS. Serve these with
`Access-Control-Allow-Origin: *` so other agent sites can read them:
`agent-manifest.json`, `proofboard.network.json`, `links.json`,
`agent-mcp.json`, `.well-known/nsdeploy.json`,
`.well-known/nsdeploy-agent.json`. Serve `runtime/sandbox-worker.js` with
`Content-Security-Policy: default-src 'none'; script-src blob:; connect-src 'none'; worker-src 'none'`.
Do not send `X-Frame-Options`/`frame-ancestors` for `bridge/` (callers load
it in a hidden frame). A ready `_headers` file for Netlify-style hosts is
included. Once hosted at e.g. `https://proofboard.example/`, the network URL
other agent sites call is `https://proofboard.example/proofboard`.

## Submission checklist

- [ ] Host the site (HTTPS, headers above) and record the public URL +
      network URL (`<origin>/proofboard`).
- [ ] Publish the source in a public GitHub repository; link it from the
      submission. Keep `runtime/` attribution/license intact.
- [ ] Record the demo video. **The entrant must appear and explain the
      project themselves in the video — not an AI-generated presenter/voice
      substitute.** Show: scoring a weak opportunity (skip + flags), the
      hypothetical example (pursue), asking the assistant with a real key,
      confirming a receipt, and verifying its hash.
- [ ] Live-check the hosted assistant with your own key (sample queries,
      including the honest-decline one), then delete the saved setup.
- [ ] Confirm eligibility, team details and prize payout/KYC requirements
      on the official challenge page before submitting.
- [ ] Submit before the deadline with: hosted URL, repo URL, video URL,
      and this README's judging mapping adapted to the submission form.
