/**
 * Where a made-up figure came from.
 *
 * When the agent adds a figure that nothing on its ticket backs, Claimcheck
 * looks for the same figure on other tickets in the same project. A match
 * often means the agent copied from the wrong ticket (HOLD-1 took its timeline
 * from HOLD-7). Only ticket keys are kept, never another ticket's text, and
 * Jira's own permissions decide who can open them.
 */
import { jira } from './jira.js';
import { loadIssueState } from './issueState.js';
import { containsFact, searchWords } from '../core/facts.js';

const MAX_FACTS = 5;
const MAX_CANDIDATES = 4;

export async function traceFacts(issueKey, facts = []) {
  if (!facts.length) return facts;
  const project = String(issueKey).split('-')[0];
  if (!/^[A-Z][A-Z0-9_]+$/.test(project)) return facts;
  const texts = new Map();
  const textOf = async (key) => {
    if (!texts.has(key)) {
      const { state } = await loadIssueState(key);
      texts.set(key, [state.descriptionText, ...(state.comments || []).map((c) => c.text)].join('\n'));
    }
    return texts.get(key);
  };

  const out = [];
  for (const [i, fact] of facts.entries()) {
    if (i >= MAX_FACTS) { out.push(fact); continue; }
    if (fact.kind === 'ticket') { out.push(fact); continue; }
    const words = searchWords(fact.value);
    if (!words) { out.push(fact); continue; }
    try {
      const jql = `project = "${project}" AND key != "${issueKey}" AND text ~ "\\"${words}\\"" ORDER BY updated DESC`;
      const keys = await jira.searchKeys(jql, MAX_CANDIDATES);
      const foundOn = [];
      for (const key of keys) {
        // Jira's text search is loose ("18:45" finds "18 45"); keep only tickets with the very same figure.
        if (containsFact(await textOf(key), fact)) foundOn.push(key);
      }
      out.push(foundOn.length ? { ...fact, foundOn: foundOn.slice(0, 3) } : fact);
    } catch (error) {
      console.warn(`[witness] could not search for "${fact.value}" beyond ${issueKey}: ${error.message}`);
      out.push(fact);
    }
  }
  return out;
}
