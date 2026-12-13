# Suggested rules (Dec 12, 2026)

**Problem.** On the 12 held-out tickets, most criteria were worded so that Claimcheck had no rule for them ("Clear recommendation with the top two reasons"), so they went to a person every time. HOLD-14 ended "Checked automatically: 0 of 5".

**What Claimcheck does now.** For each criterion without a rule, the panel offers a suggested rule, with what it would check and the rule text. A person clicks **Use this rule** or **Dismiss**, or **Use all** for the whole ticket. Nothing changes until a person accepts, and the accepted rule records who accepted it and where the suggestion came from.

Suggestions come from two places:

- **The wording**, read by fixed patterns: named sections ("sections for Timeline, Root Cause, Impact, and Action Items"), lists of things to cover ("covering pricing model, SDKs, targeting rules, …"), counts ("with the top two reasons", "at least three"), and a heading named by the criterion ("Root cause stated in plain language" → a "Root cause" heading).
- **The Claimcheck Rovo agent**, when asked "Suggest rules for the criteria you can't check". It calls the *Suggest rule* action; Claimcheck rejects any rule it can't run, and saves the rest as suggestions only.

The check itself stays rule-based: no AI decides whether work is done.

## On the held-out criteria

| | Criteria (of 57) |
|---|---|
| Rule read from the wording (no suggestion needed) | 18 |
| Suggested rule offered | 29 |
| Left to a person on purpose | 10 |

Left to a person: negative or conditional wording ("No recommendation anywhere", "rather than being quietly folded in"), and judgement ("Every claim traces back to a specific comment or attachment", "Every item names an owner").

If a person accepted every suggestion, 47 of 57 criteria would have an automatic rule, up from 18.

## Limits

- **A suggested rule checks structure, not content.** "Root cause stated in plain language" becomes "there is a Root cause heading with real text under it"; it can't tell whether the root cause is right. Each suggestion says this, and a person decides whether that is enough before accepting it. Once accepted, the rule is used like any rule a person wrote.
- Heading names are guessed from the wording. Matching is loose (any shared word of four or more letters counts), but an agent that titles the section very differently will fail the rule.
- These numbers are how many criteria get a suggestion, not how often the suggestions are right on real agent output. The patterns were written while looking at these 57 criteria, so this is a tuned result, not a held-out one.
