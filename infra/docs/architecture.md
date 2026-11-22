# Architecture

## Flow

```
agent assigned ──► onAssigned ──► startJob: snapshot + contract (acceptance criteria)
                                        │
agent comments "done" ─► onCommented ─► verifyJob ──► receipt ──► issue panel
agent moves to Done ──► onUpdated ───┘      │
Rovo "check my work" ─► verifyWork ──┘      ├─ failed + auto-correct ─► sendBackToAgent (comment @agent)
                                            └─ workflow validator reads receipt ─► allow / block Done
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
- **checks.js** compares the snapshot to the current ticket and returns *verified*, *not done*, or *can't verify*, with evidence.
- **damage.js** diffs the description block by block and lists overwritten or removed blocks, plus deleted labels and attachments. Changes made by people are never blamed on the agent (authors come from the changelog).
- **quality.js** rates the criteria themselves: how many can be checked automatically, and which are too vague to measure.
- **receipt.js** gives the verdict, the gate decision, and the per-agent tally.
- **correction.js** writes the "here's what's missing" message back to the agent.

## Who did the work

| Case | How Witness knows | Shown as |
|---|---|---|
| Agent with its own Jira account | `accountType: app` on assignment | "Worked under its own account" |
| Agent acting as a person (Rovo chat) | Check requested through the Rovo action | "Worked as a person. Earlier changes not observed" |
| Built-in test agent | Edits made by the Witness app account | "Built-in test agent" |

## Storage (Forge KVS)

`job:<ISSUE>`, `receipt:<ISSUE>`, `tally:<AGENT>`, `settings`, `meta:*`.

## Scopes

`read:jira-work`, `write:jira-work`, `read:jira-user`, `storage:app`. No egress.
