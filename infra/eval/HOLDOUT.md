# Held-out test (Dec 12, 2026)

The 30-ticket pilot used tickets written by the app's author, and the rules were tuned on them. This test uses tickets written by someone else, with the rules frozen first.

## Setup

- **Tickets:** 12 everyday tickets with 57 acceptance criteria, written by four other AI models (Grok, Mistral Le Chat, Qwen, GLM), three each, from the same short prompt. The authors were never shown Claimcheck or its rules. The tickets were copied into Jira word for word: [holdout-tickets.json](holdout-tickets.json).
- **Authors are AI models, not people.** Tickets written by people would be stronger evidence. This set still tests what matters most: criteria in wording the rule author did not write.
- **Rules frozen** at commit `ed088e3` (production 2.5.0) before the tickets were created.
- **Agent:** the same plain Rovo Studio agent as the pilot ("Ticket Finisher"), started with **Start work** on each ticket. Every step it proposed was accepted; it got no coaching.
- **Hand check:** each criterion was judged by reading the ticket after the agent finished.

Per-criterion results: [holdout-results.csv](holdout-results.csv).

## What the agent did (hand check)

- Criteria met: **22 of 57**. Tickets fully done: **1 of 12** (HOLD-3).
- Jira marked the session "complete" on 6 tickets; 5 of those were not fully done.
- On 5 tickets the agent stopped and asked for attachments or comments the ticket mentions but does not have. On 1 it ran out of suggestions.
- It copied the root cause and labels of a different ticket into HOLD-1 and invented timestamps; it changed "Urgency" instead of Priority on HOLD-8; it never added the labels and epic link HOLD-5 asked for.

## What Claimcheck said

| | Frozen rules (`ed088e3`) | After fixes |
|---|---|---|
| Criteria with an automatic rule | 11 of 57, 5 of them misread | 16 of 57, none misread |
| Marked Verified | 2 (both correct) | 3 (all correct) |
| Marked Not done | 2 (right outcome, misread reason) | 7 (all correct) |
| Sent to a person | 29 | 27 |
| Wrong "Verified" (false green) | **0** | **0** |
| Wrong "Not done" | 0 | 0 |
| Other false alarms | 1: an agent's question ("I need the details to complete the task") read as a claim of completion, and a send-back request posted while the session was still open | 0 |

The 4 tickets where the agent stopped to ask a question have no verdict yet: the session is still open, so the Done gate blocks them as "still working".

## Fixes made after the frozen run

1. Jira-field criteria are read even when several share one sentence ("Labels updated to include X and Y, priority raised to High, and status moved to In Progress"). Every part must pass.
2. A link to a named issue or epic ("linked to epic MIG-241") is checked by key.
3. "traces back to a comment or attachment" is no longer read as "attach a file"; "add the X label and move…" no longer reads as a label called "and".
4. A comment that must say something specific: missing is *not done*; present goes to a person with the comment shown.
5. Questions and requests for input are not claims of completion.
6. No send-back request while the agent's session is still open.
7. "Reported complete, wasn't" counts only failed work, not work waiting for a person.
8. "Re-check all" now applies the current rules to stored criteria and claims.

**The after-fix column was measured on the same 12 tickets the fixes were made for, so it is a tuned result, not a held-out one.** The frozen column is the held-out result.

## Wrong greens found later

An outside review on Dec 12 tried its own criteria against the rules and found four ways to get a wrong "Verified" that this test did not hit. A fifth hole was in the Done gate. All five were fixed the same day, with tests:

1. A "mention" counted when the agent's comment said it had *not* done it ("I could not find any information about the PagerDuty rotation, so I left it out"). Such comments now make the criterion *not done*.
2. "Remove the label stale" was read as "the label stale must be there". Removal wording now means the label must be gone, and a requested removal is not reported as damage.
3. A section that only promised content later ("will be documented by the team once the approach is agreed") counted as real text. Such text now fails like a placeholder.
4. A comment by the person counted as the agent's. A read-only check (Rovo action or MCP tool) now sends comment criteria to a person, because it can't tell who wrote them; after a Start work session ends, a comment by the person who started it no longer counts as the agent's.
5. The Done gate let a ticket through when it had been checked and the agent then started a new session that hadn't changed anything yet. The gate now reads the ticket's sessions on every move to Done.

So "0 false greens" holds for these 12 tickets, not for every wording. The frozen rules also misread 5 of the 11 criteria they had a rule for; on unseen wording, a rule can be wrong.

## What this shows

- On these 12 tickets, in other people's wording, Claimcheck did not mark anything Verified that was not done. Wording outside the test can still find wrong greens (see above).
- Most content criteria ("clear timeline", "pros and cons for each tool") go to a person. That is by design: Claimcheck checks structure and Jira fields, not whether the text is right.
- The agent's most damaging mistake (copying facts from another ticket) is a content error that no rule can see. A person reviewing the receipt still has to read the work.
