# Captain integration

Captain is the hub that runs a company's AI agent teams. These files show how Captain hands each finished agent run to Dyepack.

- `dyepack.ts`: keeps every tool call and tool result on the run, and sends the whole response to Dyepack's `POST /api/inspect` before Captain reduces it to text. A hold becomes a failed **Dyepack leak check**, which blocks approval like any other failed check. If Dyepack can't be reached, the check fails closed. Off unless `DYEPACK_URL` is set.
- `captain-runs.patch`: the small change to Captain's run handling that calls it.

They are here for reading. The demo in the root of this repo runs on its own and doesn't need Captain.
