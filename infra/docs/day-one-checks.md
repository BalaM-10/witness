# Day-one checks on a live site

Run these once after each deploy. They confirm the platform behaves the way Claimcheck expects. Watch logs with `forge logs -e development --since 10m -n 200` in a second Git Bash window.

| # | Check | How | Expected |
|---|---|---|---|
| 1 | Agent session is detected | Open a sample ticket, **Start work**, pick a Rovo agent | Log: `agent session <id> by <agent> (baseline found)`. Panel shows the agent's work. |
| 2 | Agent "done" is checked | Let the agent finish | Log: `checked agent session work, verdict ...` or `agent claimed done, verdict ...` |
| 3 | A person is asked to send it back | Leave a criterion undone | Claimcheck comment asks you to press **Send back to agent**. Log: `asked a person to send the work back` |
| 4 | Send back reaches the agent | Press **Send back to agent** | Comment posted in your name, mentioning the agent. The agent starts a new session; log shows `agent resumed ... attempt 2` |
| 5 | Done gate blocks failed work | Add the validator, then try Done on a failed ticket | Transition refused with the Claimcheck message |
| 6 | Done gate blocks "needs a person" | Postmortem ticket after the test agent | Refused until **I checked it, allow Done** |
| 7 | Done gate blocks changed work | On a verified ticket remove a label, then try Done straight away (within seconds) | Refused, naming *labels*, until **Re-check** |
| 8 | Done gate allows | Verify or record a decision, then try again | Transition allowed |
| 9 | Rovo check is read-only | In Rovo chat ask *Claimcheck* "check the work on this ticket" twice | Same answer both times, ending "This check changed nothing" |
| 10 | MCP tools answer | MCP Inspector: call `verify-work` with a ticket key | Plain-text receipt. With a ticket you can't see: "you don't have permission" |
| 11 | Restore works | Press Restore on overwritten text | Original text back in the description |
| 12 | Pull request check (only if GitHub/Bitbucket/GitLab is connected) | Criterion "The pull request is merged" | Merged PR: Verified. Declined PR: Not done. If the log shows `development[pullrequests].merged > 0 unavailable`, the check falls back to "a person should check" |

| 13 | Project page | Project navigation → Claimcheck | Report lists the checked tickets; setup buttons work |
| 14 | Side-panel badge | Open a checked ticket | Claimcheck in the side panel shows e.g. "Not verified 2/3" (Jira may not show badges in the newest ticket view) |
| 15 | Clear track records | Project page → Clear track records | "Cleared N track records"; panel no longer shows old counts |
| 16 | Unchecked session blocks Done | Start work with a Rovo agent, let it finish, and try Done without opening the ticket | Refused: "worked on this ticket and its work has not been checked yet" |
| 17 | Running session blocks Done | Try Done while the agent is still working | Refused: "still working on this ticket" |
| 18 | No criteria needs a person | Start work on a ticket with no acceptance criteria, then try Done | Refused until **I checked it, allow Done** |
| 19 | Gate status shows | Project page after any Done attempt with the gate on | Green "Done gate is on" |
| 20 | Missing gate is caught | In a project without the gate, move a failed ticket to Done | Comment "Closed without verification"; project page shows red "Done gate is not on" |

If check 1 fails, note the agent's account id and add it under **Other agent account ids** on the Claimcheck setup page.
