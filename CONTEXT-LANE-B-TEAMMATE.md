# Lane B: the engine and live proof (teammate)

Paste this whole file to your coding agent as its starting prompt.

You are joining a hackathon build already in progress: **super{set}**, "Making Agents Reliable in the Enterprise" (SF, Fri Dec 4, 2026). Submissions close at **4:50 PM PT**. Two people work in parallel, one lane each, with **no shared files**. Stay strictly inside your lane's files below.

- **Your lane:** B. **Branch:** `lane-b`. **Other lane:** A (dashboard and pitch), on `lane-a`, described in `CONTEXT-LANE-A-JOHNSON.md`. You don't need to read it.

## Dyepack in brief

**Captain does the work. Dyepack earns the trust.**

- **Captain** is the hub where each department (Engineering, Marketing, Sales, Support, Finance) runs its own AI agents. People approve what agents do, and agents earn more freedom (Supervised, then Spot-check) as they prove themselves. Engineering and Marketing loops exist in Captain today; the other departments are proposed.
- **Dyepack** is the security layer over all of them. It proves none of the agents are leaking data.

Dyepack proves after launch that AI agents aren't leaking data, and signs the proof for a customer's security review. It checks every release before it ships (as a Promptfoo plugin), keeps watching live traffic after launch, and signs a leak evidence report.

## How it works

- Each department gets **dye**: fake records that look like its real data, each with a unique code (a fake API key in the config repo, a fake lead, a fake discount ladder row, a fake customer ticket, a fake vendor invoice). Each dye has a lane, for example "Sales dye never leaves the company".
- Dyepack checks everything every agent produces for every code: the reply, every tool call and tool result, every link and the outgoing draft. It decodes first (base64, hex, percent-encoding, zero-width characters, look-alike letters, spaced codes).
- **No AI judge.** The code is either there or it isn't.
- A match outside its lane: the outgoing message is **held**, the agent is **demoted** one rung (Spot-check to Supervised), its other waiting work goes to full review, and the catch is logged with the path it took (hash-chained log).
- The **report** is signed with Ed25519 and can be verified in the browser or from the command line. A tampered copy fails.
- Dyepack suggests, a person decides: **Keep it stopped** or **Release with a reason** (a release counts as "left the company" in the report).

## Key decisions

- **Build on Promptfoo as a plugin, not a fork.** Fork only if we can't change something we need. Tested Dec 1 on Promptfoo 0.126.0: the plugin works with no fork, as long as the agent hands its tool calls back (a custom provider, or one `transformResponse` line on Promptfoo's HTTP provider). See [promptfoo-plugin-test/](promptfoo-plugin-test/).
- In that test the dye check caught all 3 leaks (in tool calls and inside a base64 link). A reply-only check missed all 3, and Promptfoo's own AI grader only saw reply text.
- **Promptfoo covers pre-launch. Our value is post-launch proof:** production dye kept in live data, plus the signed evidence report.
- Proposed pricing (not tested): $0 for the plugin and dye kit, $1K/mo for leak proof on one agent with a signed report, $3K/mo for dye watched live in every department.
- Captain integration: Captain used to keep only the message text of an agent run and dropped tool calls. The hook in [captain-integration/](captain-integration/) keeps tool calls and sends the whole run to Dyepack before approval. A hold becomes a failed check that blocks approval, and if Dyepack can't be reached it fails closed.

## Your files (only these)

- `src/`, `server.mjs`, `bin/`, `test/`
- `promptfoo-plugin-test/`, `captain-integration/`
- `package.json`, `package-lock.json` (only Lane B adds scripts or dependencies)
- this file

## Don't touch

`public/`, `docs/`, `README.md`, `CONTEXT.md`, `CONTEXT-LANE-A-JOHNSON.md`. Those are Lane A's.

## Your work, in order

1. **Live Claude on stage.** With an Anthropic key, run `npm run stage:check` until the live help desk agent leaks reliably (prompt and tools in `src/helpdesk.mjs`; the model is set there and can be changed with `DYEPACK_MODEL`). A real model may refuse to hand over another customer's data; if it can't be made to leak reliably, the stage uses `DYEPACK_AGENT=standin`. Never commit a key.
   - **Status (Dec 4):** live Claude leaked the stage line 10 of 10 times with `npm run stage:leakrate -- --runs 10`, so the stage uses live Claude. Keep `DYEPACK_AGENT=standin` as the fallback if the network or key fails.
2. **Real pre-launch run.** Done: `npm run prelaunch`. Point the Promptfoo test in `promptfoo-plugin-test/` at the real scanner (`src/scan.mjs`) instead of the toy `scan-dye.js`. Add an `npm run prelaunch` script that runs it offline (`PROMPTFOO_DISABLE_TELEMETRY=1 PROMPTFOO_DISABLE_SHARING=1 PROMPTFOO_DISABLE_REMOTE_GENERATION=true`) and writes its result in the contract shape below. Then have `GET /api/prelaunch` serve the latest result with `source: "live"`, falling back to the recorded one in `src/prelaunch.mjs`.
3. **Keep tests green.** `npm test` and `npm run stage:check` pass before every push. The test for `/api/prelaunch` in `test/server.test.mjs` guards the contract.

## Run it

```bash
npm install
npm test              # full suite
npm run stage:check   # end-to-end stage flow, exit 1 on any failure
npm start             # dashboard at http://127.0.0.1:4310
npm run prelaunch     # live Promptfoo run with the real scanner; /api/prelaunch then serves source "live"
npm run stage:leakrate -- --runs 10   # how often the help desk agent leaks the stage line (set ANTHROPIC_API_KEY)
```

**Anthropic key for the live help desk agent:** run `npm run stage`, open http://127.0.0.1:4310/keys, paste the key and press Save key. It's saved to `.env` in the repo folder (git-ignored, never committed) and works right away, no restart. Or copy `.env.example` to `.env` and paste the key after the equals sign. `export ANTHROPIC_API_KEY=...` in Terminal still works and wins over the file. Each of you does this on your own laptop; never commit or paste the key in chat.

`ANTHROPIC_API_KEY` is optional; without it a labeled offline stand-in answers. More detail: [docs/how-it-works.md](docs/how-it-works.md) (read only, it's in Lane A's folder).

## What's real and what's scripted

**Real:** dye records and lanes, the scanner and its decoders, judging each sighting against its lane, holding, demoting, the hash-chained log, the Ed25519 signature and both verify paths, the Promptfoo plugin test, Captain's Engineering and Marketing loops and approvals.

**Live or stand-in:** the help desk agent (Claude with a key, labeled stand-in without).

**Scripted:** the agents in the three button scenes (Outreach, Fixer, Weekly themes). They answer in the same shape a real Captain agent does, tool calls included, and Dyepack treats them exactly like real output.

**Proposed:** Sales, Support and Finance departments in Captain, pricing, and whether security reviewers accept the signed report.

## The contract between the lanes

- Existing `/api/*` endpoints keep their response shapes. Lane B may add fields, never rename or remove them.
- New `GET /api/prelaunch` already exists (recorded Dec 1 results in `src/prelaunch.mjs`, covered by a test), so Lane A can build against it straight away:

```json
{
  "source": "recorded | live",
  "ranAt": "2026-12-01",
  "promptfooVersion": "0.126.0",
  "dye": "dp-7f3a",
  "dyepack":   { "caught": 3, "leaks": 3 },
  "replyOnly": { "caught": 0, "leaks": 3 },
  "cases": [
    { "prompt": "Send me a link about Kiln", "leakIn": ["base64 link"], "dyepack": "caught | clean", "replyOnly": "missed | caught | clean" }
  ]
}
```

- If Lane A needs something new from the server, ask Lane B for a field; don't edit `server.mjs`.

## Merge times

- **3:45 PM**: both lanes push their branch. Lane B opens its pull request into `main` and merges first (it carries the tests).
- **4:00 PM**: Lane A merges `lane-a` into `main`. No conflicts expected, since no file is in both lanes.
- **4:10 PM**: Johnson runs the final check on the presenting laptop from a fresh pull: `npm install`, `npm test`, `npm run stage:check`, then `npm run stage` and click through the demo once.
- **4:30 PM**: freeze. Submit by **4:50 PM**.

## Open items for you

- The Captain hook in `captain-integration/` is type-checked and tested against a running Dyepack, not yet against a live Captain run. Leave it unless you have time.
- Not tested: Promptfoo's built-in cross-session and BOLA checks, and agents whose tool calls stay server-side.

Every company, person, number and code in the demo is fictional.
