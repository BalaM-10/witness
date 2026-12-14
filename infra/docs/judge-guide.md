# Claimcheck: judge guide

**Requires:** an Atlassian Cloud site with Jira and Rovo enabled. Nothing else: no outside accounts, keys or services.

Time needed: about 3 minutes. No real AI agent is needed: the built-in test agent, Shortcut Sam, follows a fixed script that cuts corners on purpose. A real Rovo agent works too (see the end).

## Setup (1 minute)

1. Install Claimcheck on your Jira site from the link on the Devpost page.
2. Open any project and choose **Claimcheck** in the project's navigation (Jira no longer lists app admin pages under Jira settings).
3. Press **Create sample tickets**. You get three tickets labelled `claimcheck-demo`.
4. Required for steps 2 and 5 below (Jira admin): turn on the Done gate. in a team-managed space (the default on a new free site) open **Space settings → Work types → Task → Edit workflow**, click the **Any** arrow into **Done**, press **+** next to **Validate details**, pick **Claimcheck verified work gate**, choose **Add**, then **Update workflow**. In a company-managed project: **Project settings → Workflows**, edit, select the transition into Done, **Add rule**, pick the gate, save. (Jira only lets a person add workflow rules, so the app can't switch this on for you.)

## Walkthrough (2 minutes)

Open **"Release 4.2 readiness: payments service"** and find the **Claimcheck** panel.

| Step | What you do | What you should see |
|---|---|---|
| 1 | Press **Try it: run the test agent** | The agent comments "Done ✅ All acceptance criteria are complete". Claimcheck shows **Not verified**: 2 of 3 criteria verified, 1 not done (flagged *the agent said this was done*), and one paragraph overwritten. |
| 2 | Try to move the ticket to **Done** | Jira shows **Transition failed** with Claimcheck's reason, for example *the agent's work is not verified (1 acceptance criterion not done, 1 damaged item not restored)*. (Needs step 4 of setup.) |
| 3 | Press **Restore** on the overwritten text | The original paragraph is back in the description. A comment records who restored it. |
| 4 | Press **Send back to agent** | Claimcheck posts the exact list of what's missing. The agent does the rest. The receipt turns **Verified**, 3 of 3. |
| 5 | Move the ticket to **Done** | Allowed. |

Then open **"Postmortem follow-up: checkout timeouts on Nov 28"**. Before running the agent, the panel suggests a rule for *"Short timeline of detection and recovery"* (a "Timeline" section); press **Use this rule**. Run the test agent: the receipt is **Not verified 3 of 4** (no Timeline), flags *"Verification results: all criteria pass"* because no Verify work check ran, and lists figures not on the ticket (14:05 UTC, and "35 minutes", which *also appears on* the credential-rotation sample). Press **Restore**, then **Send back to agent**: all 4 criteria now pass, but Done stays blocked because of the figures until a person presses **I checked it, allow Done** and says what they checked.

To see the "changed after it was verified" guard: on a verified ticket, remove a label, then try Done. It is blocked until you press **Re-check**.

## With a real agent

Open a sample ticket, choose **Start work** and pick any Rovo agent (for example one you make in Rovo Studio and tell to complete the acceptance criteria). Jira credits the agent's edits to you, so Claimcheck reads Jira's agent-session entries in the ticket history to tell the agent's changes from yours. It checks as the agent works and when it says it's done. If work is missing, Claimcheck adds a comment asking you to press **Send back to agent**: Rovo agents only respond to people, so the message is posted in your name and the agent picks the work up again.

Agents that have their own Jira account are watched from the moment they are assigned, and can be sent back automatically (you can turn this off in setup).

Optional: add a status called **Verify** (or use **In Review**) before Done. When a ticket enters it, Claimcheck checks the work automatically, whoever moved it.

In Rovo chat, ask the **Claimcheck** agent *"check the work on this ticket"*. That check is read-only: it reports, and saves nothing.

## The project report

Back on the project's **Claimcheck** page, the report shows every ticket an agent worked on: how many were right the first time, how many were sent back, false claims caught and unwanted changes found, broken down by agent.
