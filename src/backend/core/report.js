/**
 * Project report: what AI agents did on a project's tickets, built from the
 * latest receipt of each ticket. Pure function, no Forge.
 */
import { VERDICT } from './receipt.js';

const VERDICT_GROUP = {
  [VERDICT.VERIFIED]: 'verified',
  [VERDICT.FAILED]: 'notVerified',
  [VERDICT.NEEDS_REVIEW]: 'needsPerson',
  working: 'working',
  [VERDICT.NO_CONTRACT]: 'noCriteria',
};

function emptyCounts() {
  return { tickets: 0, verified: 0, notVerified: 0, needsPerson: 0, working: 0, noCriteria: 0, falseClaims: 0, saidDoneWasnt: 0, sentBack: 0, verifiedFirstTime: 0, damage: 0, decidedByPerson: 0, outOfDate: 0, closedUnverified: 0, unsupported: 0, unasked: 0, fakeCheck: 0, copied: 0 };
}

function add(counts, r) {
  counts.tickets += 1;
  counts[VERDICT_GROUP[r.verdict] || 'working'] += 1;
  counts.falseClaims += (r.criteria || []).filter((c) => c.falseClaim).length;
  if (r.claim?.saysDone && r.verdict === VERDICT.FAILED && !r.override) counts.saidDoneWasnt += 1;
  if ((r.attempt || 1) > 1) counts.sentBack += 1;
  if (r.verdict === VERDICT.VERIFIED && (r.attempt || 1) === 1) counts.verifiedFirstTime += 1;
  counts.damage += (r.damage || []).filter((d) => d.byAgent).length;
  if (r.override) counts.decidedByPerson += 1;
  if (r.stale) counts.outOfDate += 1;
  if (r.closedUnverified) counts.closedUnverified += 1;
  if (r.unsupported?.length) counts.unsupported += 1;
  if (r.unasked?.length) counts.unasked += 1;
  if (r.unbackedSelfCheck) counts.fakeCheck += 1;
  if ((r.unsupported || []).some((f) => f.foundOn?.length)) counts.copied += 1;
}

/**
 * @param receipts latest receipt per ticket
 * @returns { totals, agents[], tickets[], headline }
 */
export function buildReport(receipts) {
  const list = (receipts || []).filter(Boolean);
  const totals = emptyCounts();
  const byAgent = new Map();
  for (const r of list) {
    add(totals, r);
    const id = r.agent?.id || 'unknown';
    if (!byAgent.has(id)) {
      byAgent.set(id, { id, name: r.agent?.name || 'Unknown agent', kind: r.agent?.kind || 'agent', counts: emptyCounts() });
    }
    add(byAgent.get(id).counts, r);
  }
  const agents = [...byAgent.values()].sort((a, b) => b.counts.tickets - a.counts.tickets);
  const tickets = list
    .map((r) => ({
      issueKey: r.issueKey,
      agentId: r.agent?.id || null,
      agentName: r.agent?.name || 'Unknown agent',
      isTest: r.agent?.kind === 'test',
      verdict: r.verdict,
      verified: r.counts?.verified || 0,
      total: r.counts?.total || 0,
      attempt: r.attempt || 1,
      falseClaims: (r.criteria || []).filter((c) => c.falseClaim).length,
      decidedByPerson: Boolean(r.override),
      outOfDate: Boolean(r.stale),
      closedUnverified: Boolean(r.closedUnverified),
      unsupported: (r.unsupported || []).length,
      unasked: (r.unasked || []).length,
      fakeCheck: Boolean(r.unbackedSelfCheck),
      copied: [...new Set((r.unsupported || []).flatMap((f) => f.foundOn || []))],
      checkedAt: r.checkedAt,
    }))
    .sort((a, b) => Date.parse(b.checkedAt || 0) - Date.parse(a.checkedAt || 0));
  return { totals, agents, tickets, headline: headline(totals) };
}

/** One plain sentence for the top of the page. */
export function headline(t) {
  if (!t.tickets) return 'No agent work checked in this project yet.';
  const done = t.tickets - t.working - t.noCriteria;
  const parts = [`Claimcheck checked agent work on ${t.tickets} ticket${t.tickets === 1 ? '' : 's'}.`];
  if (done > 0) {
    const notFirst = done - t.verifiedFirstTime;
    parts.push(`${t.verifiedFirstTime} of ${done} ${done === 1 ? 'was' : 'were'} right the first time${notFirst ? `; ${notFirst} needed a fix or a person` : ''}.`);
  }
  if (t.saidDoneWasnt) parts.push(`On ${t.saidDoneWasnt} ticket${t.saidDoneWasnt === 1 ? '' : 's'} the agent reported the work complete when it was not.`);
  else if (t.falseClaims) parts.push(`Agents claimed ${t.falseClaims} thing${t.falseClaims === 1 ? '' : 's'} were done that were not.`);
  return parts.join(' ');
}

/** Rate as a whole percent, or null when there is nothing to divide. */
export const rate = (part, whole) => (whole ? Math.round((part / whole) * 100) : null);
