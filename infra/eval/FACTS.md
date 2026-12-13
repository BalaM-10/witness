# Figures the agent added that appear nowhere on the ticket (Dec 12, 2026)

Claimcheck lists specifics the agent added (times, dates, ticket keys, amounts, counts with a unit, percentages, numbers of 3+ digits) that nothing on the ticket backs: the description before the agent, people's comments, attachment names, links, the summary and the ticket's own key. Small bare counts ("3 steps") are ignored. It never turns a criterion green or red; if every criterion passed, the ticket goes to a person instead of Verified, and the Done gate says why.

## Run over the 24 held-out tickets (HOLD-1..24, the agent's real output)

Sources used: each ticket's original request and criteria (no comments or attachments existed on these tickets).

| Ticket | Flagged | What it was |
|---|---|---|
| HOLD-1 | 18:45, 19:30, 95 minutes, HOLD-7 | Timeline and root cause copied from another ticket (HOLD-7); found by hand in the held-out test, now caught by rule |
| HOLD-19 | 8 timestamps (14:00 … 15:15), 2 dates | Timeline invented; the ticket gave none |
| HOLD-8 | $8, $13, $80, $6, 2 weeks, 4 weeks | Vendor prices and timelines invented; the ticket asked for pricing with no figures given |
| HOLD-5, HOLD-17 | 500ms, 5 minutes | Thresholds in a runbook the ticket didn't give |
| HOLD-3 | 15 minutes, 100 | Thresholds in a checklist template |
| HOLD-9, HOLD-21 | 24 hours | A deadline in a checklist item ("within 24 hours"); a person may well accept it |
| other 16 | none | |

One false alarm in the first run (HOLD-10 flagged its own key) was fixed by treating the ticket's own key as known.

## Where did a figure come from? (Dec 12)

For each flagged figure (up to 5 per ticket), Claimcheck now searches the same project for another ticket with the very same figure and shows "Also appears on HOLD-7". Jira's text search finds candidates; Claimcheck then reads each one and keeps it only if it holds the same figure (same unit, time zone, year), so "18:45 UTC" never matches "18:45 PST". Only ticket keys are kept.

On the live site:

- **HOLD-1** wrote "approx. 45-minute total checkout outage". Nothing on HOLD-1 says 45 minutes; HOLD-7's description does ("a 45-minute outage for checkout"), and so does its word-for-word copy HOLD-19. This copy was missed at first because "45-minute" with a hyphen wasn't read as a figure; fixed, with a test on the real wording.
- HOLD-1's times (18:45, 19:30 UTC) and HOLD-19's ten timestamps appear on no other ticket in the project: invented, not copied. Claimcheck shows no "also appears" for them.
- HOLD-1's copied root cause (connection pool exhaustion from HOLD-7) is wording, not a figure, so this search can't see it. The agent's own comment names HOLD-7, which is flagged as a ticket key not on HOLD-1.

## Limits

- It checks that a figure came from somewhere on the ticket, not that it is right; a figure copied correctly from a comment passes.
- Figures are matched like with like: money needs money, a percentage needs a percentage, a full date needs the same year, and a time with a time zone needs that zone (or a time with none). "9am" matches "09:00", and simple number words ("three hours") are read. Digits inside a ticket key never back a figure.
- It does not see compound number words ("forty-five minutes") or names of people.
- Small bare counts ("3 steps") are left alone on purpose; they are too common to flag.
- Sources are this ticket only. A figure the agent took from a linked Confluence page or another ticket is flagged until a person checks it.
