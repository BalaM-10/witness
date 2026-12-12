/**
 * Reads what an agent says it did, from its comment or from the
 * "check my work" call. Claimcheck never trusts the claim; it only records it
 * so the receipt can show claim vs. reality side by side.
 */

const DONE_WORDS = /(\bdone\b|\bcompleted?\b|\bfinished\b|\bresolved\b|\bimplemented\b|\ball set\b|\bfixed\b|✅|✔)/i;
const NEGATION = /\b(not|isn't|isnt|wasn't|couldn't|could not|unable|cannot|can't|failed|blocked)\b[^.]{0,30}\b(done|complete|completed|finished|fixed)\b/i;

// A question, a request for input or a plan is not a report that the work is done
// ("I need the details to complete the task", "Could you confirm...?").
const NOT_A_CLAIM = /\?|\b(i am|i'm|we are|we're) (currently|still|now|working|starting|going)\b|\b(to|will|going to|in order to|before i can|so i can) (complete|finish|resolve|implement|fix)\b|\bcould you\b|\bcan you\b|\bplease (confirm|provide|share|attach|paste|send|clarify)\b|\bi (need|will need|still need)\b/i;

// Words that turn a mention into an admission ("priority failed", "except the label").
const GAP = /\b(except|not|couldn't|didn't|wasn't|isn't|won't|can't|unable|cannot|failed|fail(s|ing)?|skipped|pending|todo|to do|remaining|left (undone|open|out)|missing|blocked|still needs?)\b/i;

/**
 * What the agent says it did. A criterion counts as claimed when a part of the
 * message mentions it without admitting a gap; "all done" with no specifics
 * claims everything the agent did not admit to skipping.
 */
export function parseClaim(rawText, criteria = []) {
  const textValue = (rawText || '').trim();
  const saysDone = DONE_WORDS.test(textValue) && !NEGATION.test(textValue) && !NOT_A_CLAIM.test(textValue);
  const parts = textValue.split(/[.;!?\n]+|,\s*(?=(?:but|except|however)\b)|\b(?=except\b)|\b(?=but\b)/i).filter(Boolean);
  const admitted = new Set();
  const named = new Set();
  for (const part of parts) {
    for (const c of criteria) {
      if (!mentionsCriterion(part, c)) continue;
      if (GAP.test(part)) admitted.add(c.id);
      else named.add(c.id);
    }
  }
  for (const id of admitted) named.delete(id);
  const claimedAll = saysDone && (/\ball\b/i.test(textValue) || named.size === 0);
  const claimedIds = claimedAll
    ? criteria.map((c) => c.id).filter((id) => !admitted.has(id))
    : criteria.filter((c) => named.has(c.id)).map((c) => c.id);
  return {
    text: textValue.slice(0, 2000),
    saysDone,
    claimedAll,
    claimedIds,
    admittedIds: [...admitted],
  };
}

/** True when a comment looks like an agent reporting completion. */
export function isCompletionClaim(rawText) {
  const value = rawText || '';
  return DONE_WORDS.test(value) && !NEGATION.test(value) && !NOT_A_CLAIM.test(value);
}

function mentionsCriterion(value, criterion) {
  const words = criterion.text
    .toLowerCase()
    .split(/[^a-z0-9-]+/)
    .filter((w) => w.length > 4);
  if (words.length === 0) return false;
  const lower = value.toLowerCase();
  const hits = words.filter((w) => lower.includes(w)).length;
  return hits / words.length >= 0.5;
}
