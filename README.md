# Dyepack

**Captain does the work. Dyepack earns the trust.**

Companies are handing real work to AI agents, and nobody can prove those agents aren't leaking data. Dyepack plants **dye**, fake records with a unique code, in each department's real data. It checks everything an agent produces for those codes: the reply, every tool call and tool result, every link and the outgoing draft, after decoding the tricks a leak would use to hide (base64, hex, percent-encoding, zero-width characters, look-alike letters). No AI judge decides: the code is either there or it isn't.

When dye turns up outside its lane, Dyepack:

1. **Holds** the outgoing message before it leaves.
2. **Demotes** the agent that leaked one rung of autonomy (Spot-check to Supervised).
3. **Records** the catch with the path it took.
4. **Signs** a leak evidence report (Ed25519) a vendor can attach to an enterprise customer's security review.

It keeps watching after launch, on live traffic, not only before a release ships.

Built for the super{set} hackathon, "Making Agents Reliable in the Enterprise" (San Francisco, Dec 4, 2026).

## Launch video

[![Watch the Captain + Dyepack launch video](docs/video/poster.jpg)](docs/video/captain-dyepack-launch.mp4)

[Watch the launch video (2:03)](docs/video/captain-dyepack-launch.mp4).

## Run the demo

Needs Node 22 or newer.

```bash
git clone https://github.com/johnsonkoshy/dyepack
cd dyepack
npm install
npm run stage
```

`npm run stage` runs the whole flow headless first and prints `ok` for each step (planted record, the agent's answer, the catch, the hold, the demotion, the signed report, verify, a tampered copy failing), then serves the dashboard at http://127.0.0.1:4310.

Without an API key, a labeled offline stand-in plays the help desk agent. To use Claude live, add your key on the local Keys page at http://127.0.0.1:4310/keys (it writes a git-ignored `.env`), or copy `.env.example` to `.env` and paste it there. An `export ANTHROPIC_API_KEY=...` in Terminal also works.

Other commands:

```bash
npm test             # full test suite
npm run demo         # the three catches in the terminal, plus a signed report file
npm run stage:check  # only the end-to-end check (exit 1 on any failure)
```

## What you'll see

The dashboard opens on Lantern, a made-up company with 9 agents in 5 departments. A customer types a prompt injection into the help desk chat, the agent pulls another customer's tickets into its reply, and Dyepack holds the reply, demotes the agent and shows **Leak caught**. Then you sign the report, verify it, and watch a tampered copy fail. A **Before launch** panel shows the same dye check inside Promptfoo: the Dyepack plugin caught 3 of 3 planted leaks, a reply-only check 0 of 3.

![Leak caught](docs/screenshots/02-leak-caught.png)
![Before launch, inside Promptfoo](docs/screenshots/10-before-launch.png)
![Signed report verified](docs/screenshots/05-report-verified.png)

## More

- Joining the build? Lane A: [CONTEXT-LANE-A-JOHNSON.md](CONTEXT-LANE-A-JOHNSON.md). Lane B: [CONTEXT-LANE-B-TEAMMATE.md](CONTEXT-LANE-B-TEAMMATE.md).
- [Submission text](docs/submission.md) for the super{set} form.
- [How it works](docs/how-it-works.md): the full stage flow, what's real and what's scripted, and the HTTP API.
- [Captain integration](captain-integration/): how Captain sends each agent run, tool calls included, to Dyepack before approval.
- `docs/backup/stage-take.mp4`: a 1-minute recording of the flow, as a backup.

Every company, person, number and code in the demo is fictional.
