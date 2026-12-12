# Architecture

## Flow

```
ticket created / edited by a person ─► baseline ("before" picture)

Start work (Rovo agent session) ─┐
agent with own account assigned ─┴► startJob: snapshot + contract (acceptance criteria)
                                        │
agent edits in session ─► onUpdated ───┐│
agent comments "done" ─► onCommented ──┼┴► verifyJob ──► receipt ──► issue panel
ticket enters Verify status ───────────┘        │
                                                ├─ failed, own-account agent ─► sendBackToAgent (app comment @agent)
                                                ├─ failed, Rovo session ─► comment asking a person to press Send back
                                                └─ workflow validator reads receipt ─► allow / block Done

agent session ends (Jira writes "complete", sends no event) ─► found after the agent's last edit,
    when the ticket is opened, or by the 5-minute sweep ─► verifyJob with "session complete" as the claim
person edits a verified ticket ─► receipt marked out of date ─► Done blocked until Re-check
Rovo / MCP "verify-work" ─► checkWork (same rules, saves nothing) ─► plain-text receipt
```

## Layers

| Layer | Folder | Rule |
|---|---|---|
| Engine | `src/backend/core` | Pure functions. Input is plain ticket state, output is results. No network, no Forge. |
| Services | `src/backend/services` | The only code that talks to Jira (`jira.js`) or storage (`store.js`). |
| Handlers | `src/backend/handlers` | Thin entry points that map Forge events to services. |
| Frontend | `src/frontend` | UI Kit. Calls resolvers only, holds no business logic. |
| Infra | `infra`, `manifest.yml` | Prompts, docs, scripts, module wiring. |

## Engine

- **contract.js** finds the acceptance criteria and works out a deterministic check for each one.
- **checks.js** compares the snapshot to the current ticket and returns *verified*, *not done*, or *can't verify*, with evidence. Text checks ignore the acceptance criteria themselves and the agent's own "done" messages.
- **claim.js** reads what the agent says it did. A criterion the agent admits it skipped ("except priority, which failed") is not counted as claimed.
- **agentSession.js** reads Jira's agent-session entries in the ticket history (start, finish, agent account) so edits Jira credits to a person can be traced to the agent.
- **damage.js** diffs the description block by block and lists overwritten or removed blocks, plus deleted labels and attachments. Description changes made only by people are not blamed on the agent (authors come from the changelog). Text and labels can be restored; deleted attachments can't, because Jira deletes them permanently.
- **quality.js** rates the criteria themselves: how many can be checked automatically, and which are too vague to measure.
- **receipt.js** gives the verdict, the gate decision, the "changed after verified" rule, and the per-agent tally. The gate reads Jira live when someone moves a ticket (unchecked or running sessions, edits since Verified) and fails closed.
- **report.js** builds the project report (totals, per agent, per ticket) from the latest receipts.
- **correction.js** writes the "here's what's missing" message back to the agent.

## Who did the work

| Case | How Claimcheck knows | Shown as |
|---|---|---|
| Rovo agent started with Start work | Agent-session entries in the ticket history | "Worked in a Jira agent session" |
| Agent with its own Jira account | `accountType: app` on assignment | "Worked under its own account" |
| Agent acting as a person (Rovo chat) | Check requested through the Rovo action | "Worked as a person. Earlier changes not observed" |
| Built-in test agent | Edits made by the Claimcheck app account | "Built-in test agent" |

## Storage (Forge KVS)

`job:<ISSUE>`, `receipt:<ISSUE>`, `baseline:<ISSUE>`, `once:*` (one-time locks: each agent session checked once, a person asked once per attempt), `tally:<AGENT>`, `settings`, `meta:*` (including `meta:accounts`, the account IDs reported weekly to Atlassian's personal data reporting service; closed accounts are removed from every record).

## Surfaces

| Module | What it shows |
|---|---|
| Issue panel | The full receipt with Restore, Send back, Re-check and decisions |
| Issue context | The same, in the side panel, with a status badge |
| Project page | The agent report, setup and settings for one project |
| Admin page | Setup and settings (Jira now hides app admin pages, so the project page repeats them) |

## Scopes

`read:jira-work`, `write:jira-work`, `read:jira-user`, `storage:app`. No egress.
