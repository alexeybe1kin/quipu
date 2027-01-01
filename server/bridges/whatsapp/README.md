# WhatsApp bridge with call results

`calls.patch` is a change to mautrix-whatsapp v0.2611.0 (AGPL-3.0-or-later, like the bridge). It adds
`pkg/connector/callresult.go` with tests, and a few lines in `handlewhatsapp.go`. Without it the bridge only says that a call came in.

| Call | What WhatsApp sends a linked device | What the chat shows |
|---|---|---|
| Came in, nobody answered | end of call with no reason or `timeout` | Missed voice call |
| Came in, answered on the phone | `accepted_elsewhere` | Voice call, Ended (no length) |
| Came in, declined on the phone | `rejected_elsewhere` | Voice call, Declined |
| You called | call log entry | length, or No answer |

These meanings come from other whatsmeow projects' reports, not from a live test of this patch. Known gaps: no length for
answered incoming calls, group calls only partly, nothing for calls that ended over 15 minutes before the bridge saw them.

## Running it
1. `docker build -t quipu/whatsapp:v0.2611.0-calls .` in this folder.
2. Back up the bridge's data folder, then change only the `image:` line of the bridge. The data folder and login stay as they are.
3. To go back, restore the `image:` line. The patch changes no database or config.

Never run two bridges on the same WhatsApp login. For each new bridge version: change the version in both places of the
Dockerfile and rebuild. If the patch no longer applies the build stops, and the official image still works.
