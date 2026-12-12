# Witness

**AI agents say "done". Witness checks.**

Teams now hand Jira tickets to AI agents. The agent says "done" and moves on. Jira logs every change the agent made, but nobody compares what the agent *said* it did with what actually changed. Someone still has to open the ticket and find out. Often the claim isn't true: one acceptance criterion was skipped, or the agent overwrote part of the description while it worked.

> Requires an Atlassian Cloud site with Jira and Rovo enabled.

Witness is a Forge app for Jira. It does five things:

1. **Watches.** Witness keeps a picture of each ticket as it was before an agent starts. That covers Rovo agents started with Jira's **Start work** and agents that have their own Jira account. Jira sends apps no event when an agent session ends, so Witness also looks for finished sessions every five minutes: a session that changed nothing is still checked, and Jira's "complete" is treated as the agent's claim.
2. **Checks.** When the agent says it's done, Witness checks every acceptance criterion against the ticket itself. The checks are fixed rules, not another AI's opinion, and each result shows its evidence (the file, the link, the text). Each criterion comes out as *verified*, *not done*, or *can't verify*. Anything the rules can't decide goes to a person.
3. **Sends it back.** When work is missing, Witness writes exactly what to fix on the ticket. Rovo agents only respond to people, so for them a person clicks **Send back to agent** and the message is posted in that person's name. Agents with their own account can be sent back automatically.
4. **Checks at the right moment.** When a ticket enters a review status such as *Verify* or *In Review*, Witness checks it automatically, whoever moved it.
5. **Guards Done.** Once an agent has worked on a ticket, a workflow rule only lets it move to Done when the work is verified, or when a person records what they checked (or an override with a reason). Work still in progress, work that failed, work that needs a person, and work that changed after it was verified are all blocked. If Witness can't read its own records, it blocks rather than letting unchecked work through. Tickets no agent has touched are not affected.

Every receipt says how much of it rests on automatic checks ("Checked automatically: 3 of 4, 1 needs a person"). If a ticket's criteria are too vague for a green receipt to mean much, Witness warns you before any agent starts.

Each project gets a **Witness page** in its navigation: a report of agent work (tickets checked, right the first time, sent back, false claims caught, unwanted changes found, per agent), plus setup and settings. A small status badge ("Not verified 2/3") also appears with Witness in each ticket's side panel.

Witness also spots collateral damage: text overwritten, sections removed, labels or attachments deleted. Text and labels go back with one click. Jira deletes attachments permanently, so for those Witness tells you what was lost.

### What Witness does not do

- It checks what the acceptance criteria ask for on the ticket (plus pull request and build status from Jira's development panel). It does not review code quality.
- When a criterion doesn't name the file or page ("Attach the test report"), any new attachment or link counts. Witness shows which one was added so a person can see it is the right one. Name the file, for example *Attach "test-report.pdf"*, and Witness checks the name.
- To tell a Rovo agent's edits from the person who started it, Witness reads the agent-session entries Jira writes in the ticket history. Jira doesn't document these, so if they change, Witness falls back to its "before" picture and treats the person's edits as unattributed.

## Try it in two minutes

1. Install the app (see below), then open any project and choose **Witness** in the project's navigation.
2. Press **Create sample tickets**.
3. Open one of the tickets. In the Witness panel press **Try it: run the test agent**.
4. The test agent, *Shortcut Sam*, follows a fixed script that cuts corners on purpose. Witness catches it: the agent claimed everything was done, but one criterion is not done and one paragraph was overwritten. Done is blocked.
5. Press **Restore**, then **Send back to agent**. Sam fixes the rest and the receipt turns green.

Shortcut Sam is a scripted test agent, so anyone can see the whole loop in two minutes. With a real agent, open a sample ticket, choose **Start work** and pick any Rovo agent.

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
│       ├── project/          Project page (UI Kit): agent report, setup, settings
│       ├── shared/           Settings form used by both pages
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
| Add a "Rollback plan" section to the description | a heading with that name exists and has real text under it (an empty section or a placeholder such as "(Add rollback plan here)" counts as not done) |
| Mention "PagerDuty rotation" in the description | the text is in the description, outside the acceptance criteria themselves |
| Link the pull request | a new issue link or web link (shown on the receipt) |
| Attach "test-report.pdf" | a new attachment with that name |
| Attach the test report | a new attachment (its name is shown so a person can confirm it) |
| Move to In Review | the status |
| The pull request is merged | a connected pull request is merged and none is still open (GitHub, Bitbucket or GitLab connected to Jira). If Jira can't say whether it was merged, a person decides |
| CI build is passing | a connected build passed and none is failing |
| Make sure the wording is clear | **can't verify**: a person decides |

To be exact, add a tag such as `[check: label payments]` or `[check: section "Rollback plan"]`.

## Rovo and outside agents

- **Witness** (Rovo agent): ask *"check the work on this ticket"*.
- **Shortcut Sam** (Rovo agent): the test agent, for trying Witness in chat.
- **MCP server**: `verify-work` and `get-receipt` are exposed to MCP-compatible tools, so a coding agent can check its own work before it says done. Both are read-only: `verify-work` runs the same checks as the panel but saves nothing, so calling it twice gives the same answer. Both only answer about tickets the caller can see. A Jira admin turns this on under **admin.atlassian.com → Apps → Sites → your site → Connected apps → Witness**.

## Data

Everything stays inside Atlassian. Witness uses Forge storage and the Jira REST API, and makes no outside calls. It reports the account IDs it stores to Atlassian's personal data reporting service once a week and removes closed accounts (see [PRIVACY.md](PRIVACY.md)). Outside tools reach the MCP tools through Atlassian's own MCP endpoint, after an admin allows it.
