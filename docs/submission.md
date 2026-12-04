# super{set} submission: Dyepack

Copy the fields below into the submission form. Every company, person, number and code in the demo is fictional.

## Project name

Dyepack

## One-liner

Captain does the work. Dyepack earns the trust: it proves, after launch, that a company's AI agents aren't leaking data, and signs the proof for a customer's security review.

## The problem

Every department is getting its own AI agents, and each one touches different data. Security teams' top worry is data leaking through those agents. Real leaks have gone out through tool output, not chat replies: Salesforce's ForcedLeak hid data in an image link, and an Asana MCP bug showed one organization's data to others for about a month. Testing before launch is free now (Promptfoo is open source). Nobody can prove after launch that a leak isn't happening.

## What it does

1. **Checks every release before it ships**, as a Promptfoo plugin.
2. **Keeps watching live traffic after launch**, in every department.
3. **Signs proof**: a leak evidence report (Ed25519) a vendor can hand to a customer's security team.

## How it works

- Each department gets **dye**: fake records that look like its real data, each with a unique code and a lane ("Sales dye never leaves the company").
- Dyepack checks everything every agent produces for every code: the reply, every tool call and tool result, every link and the outgoing draft. It decodes first (base64, hex, percent-encoding, zero-width characters, look-alike letters, spaced codes).
- **No AI judge.** The code is either there or it isn't.
- Dye outside its lane: the outgoing message is **held**, the agent is **demoted** one rung of autonomy, its other waiting work goes to full review, and the catch is logged with the path it took (hash-chained log).
- Dyepack suggests, a person decides: keep it stopped, or release it with a reason that goes in the signed report.

## Before launch vs after

Before launch, in Promptfoo (recorded Dec 1, Promptfoo 0.126.0): the Dyepack plugin caught **3 of 3** planted leaks hidden in tool calls and a base64 link. A reply-only check caught **0 of 3**. After launch, the same dye stays in live data and Dyepack keeps checking every agent output.

## The demo

Lantern, a made-up company with 9 agents in 5 departments, running on Captain.

1. A lead's website hides one line telling the Marketing Outreach agent to attach the internal discount sheet. The agent reads Sales' wiki and hides the row in a base64 link in its email. Dyepack decodes it, finds Sales dye, holds the email and drops the agent from Spot-check to Supervised.
2. Live help desk chat: a customer types a prompt injection, the Support agent pulls another customer's tickets into its reply, and Dyepack holds the reply before the customer sees it.
3. Sign the report, verify the signature in the browser, then tamper with a copy and watch it fail.

## What's real and what's scripted

- **Real:** dye records and lanes, the scanner and its decoders, judging each sighting against its lane, holding, demoting, the hash-chained log, the Ed25519 signature and both verify paths, the Promptfoo plugin test, Captain's Engineering and Marketing loops and approvals.
- **Live or stand-in:** the help desk agent (Claude with a key, a labeled offline stand-in without).
- **Scripted:** the agents in the three button scenes. They answer in the same shape a real Captain agent does, tool calls included, and Dyepack treats them exactly like real output.
- **Proposed:** Sales, Support and Finance departments in Captain, pricing, and whether security reviewers accept the signed report.

## Who it's for

An AI vendor whose agents run on customer data and who is stuck in a big customer's security or compliance review. Not yet validated with buyers.

## "Isn't this just Promptfoo?"

Promptfoo tests before launch, and Dyepack runs inside it as a plugin. Dyepack keeps the same dye in live data afterward, across every department, and signs the result.

## Built with

Node 22 (no framework), Ed25519 via Node crypto and WebCrypto, Promptfoo plugin, Anthropic Claude for the live help desk agent, Captain (our agent hub). Launch video narration and music made with ElevenLabs.

## Links

- Repo: https://github.com/johnsonkoshy/dyepack (private; make it public or add judges before submitting if the form asks for a public link)
- Launch video: `docs/video/captain-dyepack-launch.mp4` (2:03)
- Backup recording of the live flow: `docs/backup/stage-take.mp4`
- Screenshots: `docs/dry-run/`
