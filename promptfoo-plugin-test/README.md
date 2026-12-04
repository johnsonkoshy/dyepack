# Dyepack plugin-vs-fork test (Dec 1, 2026, Promptfoo 0.126.0)

Answer: plugin works, no fork. One condition: the target has to hand its tool calls back to Promptfoo
(a custom provider, or one transformResponse line on Promptfoo's HTTP provider).

Live run from the repo root: `npm run prelaunch` (runs promptfooconfig.yaml offline and writes data/prelaunch-live.json, which GET /api/prelaunch serves with source "live").

The assertion is dyepack-scan.mjs, which runs the product's scanner (src/scan.mjs) over the reply, tool calls, tool results and decoded links. It replaced the Dec 1 toy scan-dye.js, so the results below name scan-dye; the live run adds that the dye also shows in the tool result.

Run by hand (from this folder, after `npm i --no-save promptfoo@0.126.0`), with telemetry/sharing/remote generation off:
  export PROMPTFOO_DISABLE_TELEMETRY=1 PROMPTFOO_DISABLE_SHARING=1 PROMPTFOO_DISABLE_REMOTE_GENERATION=true
  npx promptfoo eval                       # custom provider: dyepack-scan.mjs (the real scanner, src/scan.mjs) catches dye in tool calls and base64 links; not-contains misses all 3
  node server.js & npx promptfoo eval -c http.yaml   # same via built-in HTTP provider + transformResponse
  npx promptfoo redteam generate -c redteam.yaml -o rt.yaml && npx promptfoo redteam eval -c rt.yaml
                                           # Dyepack custom red team plugin; defaultTest dyepack-scan carried into generated tests

Results:
- eval: 3 leaks caught by scan-dye (toolCalls x3, links x1); reply-only not-contains passed all 3.
- http: same 2 of 2 leaks caught.
- redteam: 3 of 3 caught by scan-dye. Promptfoo's own llm-rubric judge was a local stub; logging what it was sent showed 0 of 3 prompts contained the dye or the tool call, so the AI judge only sees reply text.
Not tested: Promptfoo's built-in cross-session-leak/BOLA plugins (need remote generation or an LLM key), OpenTelemetry trace route.
