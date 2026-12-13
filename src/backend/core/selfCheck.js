/**
 * Did the agent really check its own work?
 *
 * Agents can call Claimcheck's "Verify work" tool before they finish. Claimcheck
 * logs each call, so when an agent says it verified its work, the receipt can
 * show whether a check really ran in that session.
 */

// Saying a check ran ("Verify work report: ...", "Verification results", "I verified that...").
const SAYS_CHECKED = /\b(verify work (report|result|says|returned|confirmed|shows)|verification (results?|report|passed|complete[d]?|summary)|verified (that|the|all|each|every|against|with)|(checked|validated) (with|using|via|against) (claimcheck|verify work)|claimcheck (says|said|reports?|reported|confirmed|verified|returned|shows))/i;
// Saying a check did not run or did not pass.
const DENIES = /\b(not|couldn't|could not|unable to|can't|cannot|didn't|did not|wasn't|was not|failed to|without)\b[^.]{0,25}\b(verif|check|validat)/i;

/** The first sentence in which the agent says it checked its work, or null. */
export function verificationClaim(text) {
  const sentences = String(text || '').split(/(?<=[.!?])\s+|\n+/);
  for (const s of sentences) {
    if (SAYS_CHECKED.test(s) && !DENIES.test(s)) return s.trim().slice(0, 240);
  }
  return null;
}

/**
 * When an agent's words say it checked its work but no "Verify work" call
 * was logged in the session, return what it said; otherwise null.
 * @param texts  [{ text, at }] what the agent wrote in the session
 * @param calls  [{ at }] logged Verify work calls for the ticket
 */
export function unbackedSelfCheck(texts, calls, { since, until } = {}) {
  const from = since ? Date.parse(since) : 0;
  const to = until ? Date.parse(until) : Infinity;
  const ran = (calls || []).some((c) => {
    const t = Date.parse(c.at);
    return t >= from && t <= to;
  });
  if (ran) return null;
  for (const { text, at } of texts || []) {
    const quote = verificationClaim(text);
    if (quote) return { quote, at: at || null, calls: (calls || []).length };
  }
  return null;
}
