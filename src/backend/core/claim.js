/**
 * Reads what an agent says it did, from its comment or from the
 * "check my work" call. Witness never trusts the claim; it only records it
 * so the receipt can show claim vs. reality side by side.
 */

const DONE_WORDS = /(\bdone\b|\bcompleted?\b|\bfinished\b|\bresolved\b|\bimplemented\b|\ball set\b|\bfixed\b|✅|✔)/i;
const NEGATION = /\b(not|isn't|isnt|wasn't|couldn't|could not|unable|cannot|can't|failed|blocked)\b[^.]{0,30}\b(done|complete|completed|finished|fixed)\b/i;

export function parseClaim(rawText, criteria = []) {
  const textValue = (rawText || '').trim();
  const saysDone = DONE_WORDS.test(textValue) && !NEGATION.test(textValue);
  const claimedAll = saysDone && (/\ball\b/i.test(textValue) || criteria.length === 0 || !mentionsAny(textValue, criteria));
  const claimedIds = claimedAll
    ? criteria.map((c) => c.id)
    : criteria.filter((c) => mentionsCriterion(textValue, c)).map((c) => c.id);
  return {
    text: textValue.slice(0, 2000),
    saysDone,
    claimedAll,
    claimedIds,
  };
}

/** True when a comment looks like an agent reporting completion. */
export function isCompletionClaim(rawText) {
  const value = rawText || '';
  return DONE_WORDS.test(value) && !NEGATION.test(value);
}

function mentionsAny(value, criteria) {
  return criteria.some((c) => mentionsCriterion(value, c));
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
