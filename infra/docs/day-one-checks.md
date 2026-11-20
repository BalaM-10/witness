# Day-one checks on a live site

Run these once after the first deploy. They confirm the platform behaves the way Witness expects. Watch logs with `forge logs --tail` in a second Git Bash window.

| # | Check | How | Expected |
|---|---|---|---|
| 1 | Agent assignment is detected | Assign a sample ticket to a Rovo agent | Log: `started watching <agent>`. Panel shows "Agent working". |
| 2 | Agent "done" comment is detected | Let the agent finish and comment | Log: `agent claimed done, verdict ...` |
| 3 | Send-back reaches the agent | Leave a criterion undone | Witness comment mentions the agent. Note whether the agent picks the work up again. |
| 4 | Done gate blocks | Add the validator, then try Done on a failed ticket | Transition refused with the Witness message |
| 5 | Done gate allows | Verify or override, then try again | Transition allowed |
| 6 | Rovo test agent can edit | In Rovo chat, ask *Shortcut Sam* "do this ticket" | Ticket edited, receipt shown in chat |
| 7 | Restore works | Press Restore on overwritten text | Original text back in the description |

If check 1 fails because the agent's account isn't `accountType: app`, note the agent's account id. Add it under **Other agent account ids** on the Witness setup page.
