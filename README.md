# Witness

**AI agents say "done". Witness checks.**

Teams now assign Jira tickets to AI agents. The agent comments "Done ✅" and moves on. Jira logs every change the agent made, but nobody compares what the agent *said* it did with what actually changed. Someone still has to open the ticket and find out. Often the claim isn't true: one acceptance criterion was skipped, or the agent overwrote part of the description while it worked.

Witness is a Forge app for Jira. It does four things:

> Requires an Atlassian Cloud site with Jira and Rovo enabled.

1. **Watches.** When an agent is assigned a ticket, Witness saves a snapshot of the ticket before any work starts.
2. **Checks.** When the agent says it's done, Witness checks every acceptance criterion against the ticket itself. The checks are plain rules, not another AI's opinion. Each criterion comes out as *verified*, *not done*, or *can't verify* (that last one goes to a person; Witness never guesses).
3. **Sends it back.** When work is missing, Witness tells the agent exactly what to fix, on the ticket, and checks again when the agent replies.
4. **Checks at the right moment.** When a ticket enters a review status such as *Verify* or *In Review*, Witness checks it automatically, whoever moved it.
5. **Guards Done.** A workflow rule stops the ticket from moving to Done until the work is verified, or until a person records an override with a reason.

Every receipt says how much of it rests on automatic checks ("Checked automatically: 3 of 4, 1 needs a person"). If a ticket's criteria are too vague for a green receipt to mean much, Witness warns you before any agent starts.

Witness also spots collateral damage, such as text overwritten, sections removed, or labels and attachments deleted by the agent. You can put each item back with one click.

## Try it in two minutes

1. Install the app (see below), then open **Jira settings → Apps → Witness setup**.
2. Pick a project and press **Create sample tickets**.
3. Open one of the tickets. In the Witness panel press **Try it: run the test agent**.
4. The test agent, *Shortcut Sam*, cuts corners on purpose. Witness catches it: the agent claimed everything was done, but one criterion is not done and one paragraph was overwritten. Done is blocked.
5. Press **Restore**, then **Send back to agent**. Sam fixes the rest and the receipt turns green.

## Project layout

```
witness/
├── manifest.yml              Forge modules, functions, resources, scopes
├── src/
│   ├── backend/
│   │   ├── core/             Pure verification engine. No Forge imports, fully unit tested
│   │   ├── services/         Jira REST, storage, jobs, test agent, setup
│   │   ├── handlers/         Entry points: triggers, resolvers, Rovo actions, workflow validator
│   │   └── index.js          Exports every function named in manifest.yml
│   └── frontend/
│       ├── panel/            Issue panel (UI Kit): the receipt on the ticket
│       ├── admin/            Admin page (UI Kit): setup and settings
│       └── assets/           Panel icon
├── infra/
│   ├── prompts/              Rovo agent prompts
│   ├── docs/                 Judge guide, architecture, day-one checks
│   └── scripts/              Deploy and install helpers (Git Bash)
└── tests/
    ├── core/                 Engine tests
    └── services/             End-to-end flow against an in-memory Jira
```

## Build and deploy (Git Bash on Windows)

```bash
npm install -g @forge/cli
forge login
cd witness
npm install
npm test
forge register        # first time only: writes your app id into manifest.yml
forge deploy
forge install         # choose Jira and your site
```

Or run `bash infra/scripts/deploy.sh` for the deploy steps.

Then add the Done gate by hand, once per workflow (Jira requires a person to do this):
open the workflow, select the transition into **Done**, choose **Add rule**, pick **Witness verified work gate**, and save.

## How a ticket tells Witness what "done" means

Add a heading called **Acceptance criteria** (or **Definition of done** / **Done when**) and a list under it. Witness understands everyday phrasing:

| Criterion | What Witness checks |
|---|---|
| Add the label "payments" | the label is on the ticket |
| Set priority to High | the priority field |
| Add a "Rollback plan" section to the description | a heading with that name exists |
| Mention "PagerDuty rotation" in the description | the text is present |
| Link the pull request | a new issue link or web link |
| Attach the test report | a new attachment |
| Move to In Review | the status |
| The pull request is merged | a connected pull request, none still open (GitHub, Bitbucket or GitLab connected to Jira) |
| CI build is passing | connected builds, none failing |
| Make sure the wording is clear | **can't verify**: a person decides |

To be exact, add a tag such as `[check: label payments]` or `[check: section "Rollback plan"]`.

## Rovo and outside agents

- **Witness** (Rovo agent): ask *"check the work on this ticket"*.
- **Shortcut Sam** (Rovo agent): the test agent, for trying Witness in chat.
- **MCP server**: `verify-work` and `get-receipt` are exposed so any coding agent can check its own work before it says done.

## Data

Everything stays inside Atlassian. Witness uses Forge storage and the Jira REST API, and makes no outside calls.
