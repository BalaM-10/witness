# Claimcheck

**AI agents say "done". Claimcheck checks.**

Teams now hand Jira tickets to AI agents. The agent says "done" and moves on. Jira logs every change the agent made, but nobody compares what the agent *said* it did with what actually changed. Someone still has to open the ticket and find out. Often the claim isn't true: one acceptance criterion was skipped, or the agent overwrote part of the description while it worked.

> Requires an Atlassian Cloud site with Jira and Rovo enabled.

Claimcheck is a Forge app for Jira. It does five things:

1. **Watches.** Claimcheck keeps a picture of each ticket as it was before an agent starts. That covers Rovo agents started with Jira's **Start work** and agents that have their own Jira account. Jira sends apps no event when an agent session ends, so Claimcheck also looks for finished sessions every five minutes: a session that changed nothing is still checked, and Jira's "complete" is treated as the agent's claim.
2. **Checks.** When the agent says it's done, Claimcheck checks every acceptance criterion it has a reliable rule for against the ticket itself. The agent doesn't have to submit anything or cooperate: Claimcheck reads what actually changed. The checks are fixed rules, not another AI's opinion, and each result shows its evidence (the file, the link, the text). Each criterion comes out as *verified*, *not done*, or *can't verify*. Anything the rules can't decide goes to a person.
3. **Sends it back.** When work is missing, Claimcheck writes exactly what to fix on the ticket. Rovo agents only respond to people, so for them a person clicks **Send back to agent** and the message is posted in that person's name. Agents with their own account can be sent back automatically.
4. **Checks at the right moment.** When a ticket enters a review status such as *Verify* or *In Review*, Claimcheck checks it automatically, whoever moved it.
5. **Guards Done.** Once an agent has worked on a ticket, a workflow rule only lets it move to Done when the work is verified, or when a person records what they checked (or an override with a reason). The rule reads Jira at the moment someone moves the ticket:
   - an agent session in the ticket history that hasn't been checked yet, or is still running, blocks Done;
   - agent work on a ticket with no acceptance criteria needs a person to confirm it;
   - a verified ticket is compared with how it looks now, so an edit made seconds before the move counts;
   - failed work and work that needs a person are blocked with the reason.

   If Claimcheck can't read its records or the ticket history, it blocks rather than letting unchecked work through. Tickets no agent has touched are not affected.

Every receipt says how much of it rests on automatic checks ("Checked automatically: 3 of 4, 1 needs a person"). If a ticket's criteria are too vague for a green receipt to mean much, Claimcheck warns you before any agent starts.

Each project gets a **Claimcheck page** in its navigation: a report of agent work (tickets checked, right the first time, sent back, false claims caught, unwanted changes found, per agent), plus setup and settings. A small status badge ("Not verified 2/3") also appears with Claimcheck in each ticket's side panel.

Claimcheck also spots collateral damage: text overwritten, sections removed, labels or attachments deleted. Text and labels go back with one click. Jira deletes attachments permanently, so for those Claimcheck tells you what was lost.

### What Claimcheck does not do

- It checks what the acceptance criteria ask for on the ticket (plus pull request and build status from Jira's development panel). It does not review code quality.
- When a criterion doesn't name the file or page ("Attach the test report"), any new attachment or link counts. Claimcheck shows which one was added so a person can see it is the right one. Name the file, for example *Attach "test-report.pdf"*, and Claimcheck checks the name.
- To tell a Rovo agent's edits from the person who started it, Claimcheck reads the agent-session entries Jira writes in the ticket history. Jira doesn't document these. If an entry is in a format Claimcheck can't read, the panel says so ("Can't tell which edits were the agent's") instead of quietly crediting the agent's edits to the person.
- The background check every five minutes covers tickets Claimcheck has seen in the last 30 days, up to the 100 most recent. Older tickets are still checked when someone opens them, and the Done gate always reads the ticket's history itself, so it never depends on the background check.
- The Done gate is a workflow rule that only a person can add. The project page shows whether it is on: it says so once the gate has run, and if an unverified ticket reaches Done anyway, Claimcheck marks it "Closed without verification" on the ticket and the project page.
- The checks are rules over the ticket's text and fields. They prove structure, not meaning: a section with real-looking text under it passes, even if the text is wrong. That is why every receipt shows the evidence, and why anything the rules can't decide goes to a person.
- During a Start work session, Jira credits the agent's edits and comments to the person who started it. Claimcheck uses the session's time window to tell them apart, so an edit or comment that person makes by hand while the session runs is counted as the agent's.
- Acceptance criteria are read from the description (an "Acceptance criteria", "Definition of done" or "Done when" heading). A separate custom field for criteria isn't read yet.
- Wording that turns a criterion around or makes it conditional ("avoid", "omit", "unless", "if … otherwise", "once QA signs off", "High or Critical"), field changes with a condition ("Set priority to High when …", "Add the label where …"), and wording that asks to change a section rather than have it ("Rename", "Merge", "Clear", "Update the X section with …") go to a person, unless the wording is one of the few negative forms Claimcheck reads exactly ("Do not add the X label", "Remove the "Y" section"). A condition attached to a text criterion ("Mention X when Y") is not caught: the mention is checked, the condition is not.
- A section only counts if it has new text: placeholders ("TBA", "XXX", "{{…}}", "Pending.", "… goes here"), the heading repeated as its body, or a new heading placed above text that was already on the ticket don't count.
- In a Start work session the agent works as the person who started it, so a *Verify work* call made as that person counts as the agent's own check.
- Every criterion already met before the agent started is shown as "True before the agent started". If the agent's work passes only on those, a person confirms it.

## How it differs

| | What it does | Claimcheck |
|---|---|---|
| Jira agent sessions | Show that an agent's session started and finished | Treats "finished" as a claim and checks it against the acceptance criteria |
| Code Reviewer (formerly Rovo Dev code review) | Checks a pull request's code against the linked work item | Checks the ticket itself: sections, fields, links, attachments, plus PR and build status |
| Jira's *My agent sessions* | Lists sessions that are finished and waiting for review | Says whether "finished" is true, criterion by criterion |
| Agent Ready (Marketplace) | Agents work through its MCP tools; a person ticks each criterion beside its test, then accepts or sends back | The agent needs no extra steps: Claimcheck reads the native session and checks the ticket by rules |
| Definition-of-Done checklist apps | People tick boxes; a validator blocks Done until they do | Nobody ticks boxes: the rules read the ticket, and the agent needs no extra steps |
| Evidence-submission apps | The agent submits evidence through tools; people accept it | The agent submits nothing; Claimcheck reads what changed, finds damage and restores it |
| Agent approval and audit apps | Approve or log an agent's actions before or as they happen | Checks the result after the agent finishes |

## Pilot

A plain Rovo Studio agent was started with **Start work** on 30 everyday tickets (10 kinds × 3), with no coaching. The tickets and criteria were written by the author, and the rules were tuned on the same tickets, so treat this as a tuned pilot, not a benchmark.

- Finished correctly: 13 of 30. Criteria met: 56 of 96.
- Jira marked the session "complete" on 15 tickets that were not done.
- The pilot's per-ticket hand check isn't in the repo; the held-out runs below are, ticket by ticket.
- Claimcheck's verdict matched a hand check on all 30 (after fixing two false greens the pilot found: placeholder sections, and "Non-goals" matching "Goals").
- Sent back 7 failed tickets: criteria met went from 5 of 23 to 17 of 23; 2 of the 7 tickets reached Verified.

### Held-out test

12 tickets (57 criteria) written by four other AI models, never shown Claimcheck, with the rules frozen first. Same agent, same no-coaching setup. The agent met 22 of 57 criteria and fully finished 1 ticket; Jira marked 6 sessions "complete", 5 of them not done. No criterion Claimcheck marked Verified was wrong in these runs; criteria sent to a person were not graded. This is a small sample, not a false-positive rate. The frozen rules read only 6 of the 57 criteria correctly and misread 5; after fixes (tuned on the same tickets) they read 16 with none misread. Outside reviews since then (Dec 12 to 14) found more wordings that gave a wrong "Verified" and more Done-gate gaps. Each is fixed with a test; others will exist. Details and per-criterion results: [infra/eval/HOLDOUT.md](infra/eval/HOLDOUT.md).

The app is deployed to Forge production for the pilot; it has no outside users yet.

### A second run: same platform, deeper reasoning

The same 12 tickets, fresh copies, run by a second Rovo agent (same platform and instructions) with Rovo's *Think deeper* reasoning instead of *Quick answers*: 5 sessions edited the ticket and completed, 1 added labels and stayed open, 6 changed nothing (3 ended in a broken reply, 2 asked for missing files, and one wrote "I have completed the task" in a reply that was never posted, with nothing changed in the ticket history, so Claimcheck had nothing to catch; the ticket simply wasn't Verified). Claimcheck marked 0 tickets and 3 criteria Verified, all correct by hand check (a small sample: 12 tickets); HOLD-26 copied HOLD-1's write-up word for word, and Claimcheck traced its figures back to HOLD-1. Details: [infra/eval/AGENT2.md](infra/eval/AGENT2.md).

### Figures not found on the ticket

Claimcheck lists specifics the agent added (times, dates, ticket keys, amounts, counts) that appear nowhere on the ticket, and fields it changed that no criterion asked for. On the held-out tickets it caught the timeline HOLD-1 copied from HOLD-7, an invented timeline on HOLD-19 and invented vendor prices on HOLD-8. A ticket with such figures goes to a person even when every criterion passed. For up to five figures Claimcheck also searches the same project, so a copy from the wrong ticket shows as "also appears on HOLD-7" (HOLD-1's "45-minute" outage came from HOLD-7). A match is a clue, not proof, and only tickets the viewer can open are named. Details: [infra/eval/FACTS.md](infra/eval/FACTS.md).

### Can the agent check itself?

We gave a copy of the same agent Claimcheck's *Verify work* tool and told it to use it before finishing, then ran it on fresh copies of the 12 held-out tickets. Rovo's own debug log shows it called the tool in **0 of 12** sessions (8 of them finished; 4 stopped to wait for a person); in 2 it told the person the work had been verified anyway, and in 1 it moved its own ticket to Done. Asked directly in chat, the same agent calls the tool and gets the real receipt, so the tool works; the agent just didn't use it. A control agent whose *only* instruction was "use Verify work and report what it returned" also skipped the tool in its *Start work* session (10 other tool calls, no *Verify work*) and called it at once in chat. This is one agent setup, not a general claim about Rovo; we did not test whether *Start work* sessions can reach app actions at all. A self-check is up to the agent. Claimcheck's check and the Done gate don't depend on it. Details: [infra/eval/SELFCHECK.md](infra/eval/SELFCHECK.md).

So Claimcheck now records each completed *Verify work* check and who asked for it. When an agent writes that it verified its work ("Verify work report: …", "Verification results: …") and no check was recorded for that agent on that ticket during its session, the receipt says so: *the agent says it checked its work, but no check ran*. HOLD-14 and HOLD-18 are exactly this case.

### Suggested rules

Criteria Claimcheck can't read get a suggested rule in the panel ("Clear recommendation with the top two reasons" → a Recommendation heading with at least 2 items), read from the wording or proposed by the Claimcheck Rovo agent. A person clicks **Use this rule** or **Dismiss**; nothing changes until they accept. On the 57 held-out criteria, with today's rules, 16 are read directly, 29 get a suggestion and 12 are left to a person on purpose (negations, conditions, judgement). Suggestions check structure, not whether the content is right, and say so. Details: [infra/eval/SUGGEST.md](infra/eval/SUGGEST.md).

### Search by result

Every ticket Claimcheck checks carries its result as an issue property, indexed for Jira search, so a team can build filters and dashboards on it:

```
claimcheckVerdict = "not-verified" AND statusCategory = Done
claimcheckFakeCheck = yes OR claimcheckFigures > 0
```

Fields: `claimcheckVerdict` (verified, not-verified, needs-person, no-criteria, working, allowed-by-person), `claimcheckNotDone`, `claimcheckNeedsPerson`, `claimcheckDamage`, `claimcheckOutOfDate`, `claimcheckFigures`, `claimcheckFakeCheck`, `claimcheckClosedUnverified`, `claimcheckCheckedAt`. Only counts and short codes are stored there, no ticket text.

## Try it in two minutes

1. Install the app (see below), then open any project and choose **Claimcheck** in the project's navigation.
2. Press **Create sample tickets**.
3. Open **Release 4.2 readiness: payments service**. In the Claimcheck panel press **Try it: run the test agent**. (Creating sample tickets needs permission to create tickets in the project; turning on the Done gate needs a Jira admin.)
4. The test agent, *Shortcut Sam*, follows a fixed script that cuts corners on purpose. Claimcheck catches it: the agent claimed everything was done, but one criterion is not done and one paragraph was overwritten. Done is blocked.
5. Press **Restore**, then **Send back to agent**. Sam fixes the rest and the receipt turns green.
6. Open the **Postmortem follow-up** sample. Before running Sam, the panel suggests a rule for "Short timeline of detection and recovery" (press **Use this rule** to accept it). After Sam runs, the receipt also lists figures that appear nowhere on the ticket (14:05 UTC; "35 minutes", which **also appears on** the credential-rotation sample), and flags Sam's "Verification results: all criteria pass" because Sam never called Verify work.

Shortcut Sam is a fault-injection tool, not a real agent: it follows a fixed script that makes the mistakes the pilot found in a real Rovo agent (placeholders, skipped criteria, overwritten text), so anyone can see the whole loop in two minutes. On the postmortem sample it also makes up two figures, copies one from another sample, and claims a check it never ran. With a real agent, open a sample ticket, choose **Start work** and pick any Rovo agent.

## Project layout

```
claimcheck/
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
open the workflow, click the transition into **Done**, add the rule, and save:

- **Team-managed space** (the default for a new free site): **Space settings → Work types → Task → Edit workflow**. Click the **Any** arrow into **Done**, then **+** next to **Validate details**, pick **Claimcheck verified work gate**, choose **Add**, then **Update workflow** (Jira offers to apply it to every work type; keep them all).
- **Company-managed project**: **Project settings → Workflows → edit** the workflow, select the transition into **Done**, choose **Add rule**, pick **Claimcheck verified work gate**, and save.

If the workflow has more than one transition into a Done status (for example "Close" and "Resolve"), add the rule to each one; a ticket that reaches Done through a transition without the rule is marked "Closed without verification".

## How a ticket tells Claimcheck what "done" means

Add a heading called **Acceptance criteria** (or **Definition of done** / **Done when**) and a list under it. Claimcheck understands everyday phrasing:

| Criterion | What Claimcheck checks |
|---|---|
| Add the label "payments" | the label is on the ticket |
| Set priority to High | the priority field |
| Add a "Rollback plan" section to the description | a heading with that name exists and has real text under it (an empty section or a placeholder such as "(Add rollback plan here)" counts as not done) |
| Mention "PagerDuty rotation" in the description | the text is in the description, outside the acceptance criteria themselves, or in an agent comment |
| Link the pull request | a new issue link or web link (shown on the receipt) |
| Attach "test-report.pdf" | a new attachment with that name |
| Attach the test report | a new attachment (its name is shown so a person can confirm it) |
| Move to In Review | the status |
| The pull request is merged | a connected pull request is merged and none is still open (GitHub, Bitbucket or GitLab connected to Jira). If Jira can't say whether it was merged, a person decides |
| CI build is passing | a connected build passed and none is failing |
| Remove the label "stale" | the label is gone (removing it is not reported as damage) |
| Set the due date to Dec 20 · Story points set to 5 · Assign it to Priya · Fix version is 2.5 | any Jira field by name, including custom fields (`Set "Customer impact" to High`) |
| Do not change the priority · Keep the labels as they are | the field is the same as before the agent started |
| List at least 3 risks | at least 3 list items or table rows under a matching section (or newly added). Too few is **not done**; enough goes to a person, because a count proves the shape, not that the items are right |
| Pros and cons for each of Jest, Vitest and Mocha | every name appears. Missing one is **not done**; all present goes to a person |
| Make sure the wording is clear | **can't verify**: a person decides |

**Check the reading before the agent starts.** The panel shows how Claimcheck read each criterion ("Read as: Label "payments" is on the ticket") and a checkable score for the ticket. If a reading is wrong, click **Change rule** and type the rule, for example `label payments`, `field Due date = Dec 20`, `count 3 in Risks` or `person`. The rule is saved for that ticket with who set it and when, and work already checked is checked again.

**Answer what the rules can't decide.** A criterion marked **can't verify** shows its evidence with **Done** and **Not done** buttons. The answer is recorded with who gave it and when, the receipt shows "answered by a person", and once every criterion is settled the Done gate follows the result. If the ticket changes after the answer, so the evidence is no longer what the person saw, the criterion goes back to them.

You can also write the rule into the criterion as a tag, such as `[check: label payments]` or `[check: section "Rollback plan"]`.

## Rovo and outside agents

- **Claimcheck** (Rovo agent): ask *"check the work on this ticket"*, or *"suggest rules for the criteria you can't check"* (suggestions wait for a person to accept them in the panel).
- **Shortcut Sam** (Rovo agent): the test agent, for trying Claimcheck in chat.
- **MCP server**: `verify-work` and `get-receipt` are exposed to MCP-compatible tools, so a coding agent can check its own work before it says done. Neither changes the ticket: `verify-work` runs the same checks as the panel and saves no receipt, so calling it twice gives the same answer. Claimcheck only notes the time of the call, so a later "I verified it" can be matched to a check that really ran. Both only answer about tickets the caller can see. A Jira admin turns this on under **admin.atlassian.com → Apps → Sites → your site → Connected apps → Claimcheck**.

## Data

Everything stays inside Atlassian. Claimcheck uses Forge storage and the Jira REST API, and makes no calls to third parties. It reports the account IDs it stores to Atlassian's personal data reporting service once a week and removes closed accounts (see [PRIVACY.md](PRIVACY.md)). Outside tools reach the MCP tools through Atlassian's own MCP endpoint, after an admin allows it.
