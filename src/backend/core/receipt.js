/**
 * Builds the receipt shown on the ticket and decides the overall verdict.
 */
import { RESULT } from './checks.js';
import { assessContract, coverageLine } from './quality.js';
import { findField } from './fields.js';

export const VERDICT = {
  VERIFIED: 'verified',          // every criterion verified, no open damage
  NEEDS_REVIEW: 'needs_review',  // nothing failed, but some criteria can't be checked
  FAILED: 'failed',              // something claimed is not done, or damage is open
  NO_CONTRACT: 'no_contract',    // the ticket has no acceptance criteria to check
};

export const IDENTITY = {
  OWN_ACCOUNT: 'own_account',
  AS_PERSON: 'as_person',
  TEST_AGENT: 'test_agent',
  AGENT_SESSION: 'agent_session',
};

export function buildReceipt({ job, results, damage, claim, checkedAt }) {
  const counts = {
    verified: results.filter((r) => r.result === RESULT.VERIFIED).length,
    notDone: results.filter((r) => r.result === RESULT.NOT_DONE).length,
    cantVerify: results.filter((r) => r.result === RESULT.CANT_VERIFY).length,
    damage: damage.filter((d) => d.byAgent && !d.restored).length,
    total: results.length,
    byPerson: results.filter((r) => r.confirmedBy).length,
  };
  const criteria = results.map((r) => ({
    ...r,
    claimed: claim ? claim.claimedIds.includes(r.id) : false,
    falseClaim: Boolean(claim?.claimedIds.includes(r.id) && r.result === RESULT.NOT_DONE),
    admitted: Boolean(claim?.admittedIds?.includes(r.id)),
  }));
  return {
    version: 1,
    issueKey: job.issueKey,
    jobId: job.jobId,
    attempt: job.attempt || 1,
    agent: job.agent,
    identity: job.identity,
    claim: claim || null,
    criteria,
    damage,
    counts,
    verdict: verdictFor(counts),
    coverage: coverageLine(counts),
    quality: assessContract(job.contract),
    override: job.override || null,
    checkedAt,
  };
}

/**
 * A person's answer on a criterion the rules couldn't decide. It applies only
 * while the evidence is the same as when the person answered: if the ticket
 * changed, the criterion goes back to the person.
 */
export function applyConfirmations(results, confirmations = {}, keyOf, basis = null) {
  return results.map((r) => {
    if (r.result !== RESULT.CANT_VERIFY) return r;
    const answer = confirmations[keyOf(r)];
    if (!answer || answer.evidence !== hashText(r.evidence)) return r;
    // The answer covers the ticket as the person saw it; any edit since sends it back to them.
    if (!answer.basis || answer.basis !== basis) return r;
    return {
      ...r,
      result: answer.ok ? RESULT.VERIFIED : RESULT.NOT_DONE,
      evidence: `${r.evidence} ${answer.ok ? 'A person confirmed it is done.' : 'A person said it is not done.'}${answer.note ? ` Note: "${answer.note}"` : ''}`,
      confirmedBy: answer.by,
      confirmedAt: answer.at,
      confirmedOk: answer.ok,
    };
  });
}

// Fields that change without anyone touching the work (board order, sprint moves): a person's answer survives them.
const VOLATILE_FIELD = /\b(rank|sprint|last viewed|updated|development|\[chart\]|time in status|flagged)\b/i;

/** What a person saw when they answered: the description, labels, fields, files and links. */
export function basisOf(state) {
  if (!state) return null;
  return hashText([
    state.descriptionText || '',
    [...(state.labels || [])].map((l) => String(l).toLowerCase()).sort().join(','),
    JSON.stringify(Object.keys(state.fields || {}).filter((k) => !VOLATILE_FIELD.test(k)).sort().map((k) => [k, state.fields[k]])),
    (state.attachments || []).map((a) => `${a.id}:${a.filename}`).sort().join(','),
    [...(state.links || [])].sort().join(','),
  ].join('|'));
}

export function verdictFor(counts) {
  // With no criteria there is no way to tell a requested edit ("tidy the
  // wording") from an unwanted one, so a person decides; nothing is "failed".
  if (counts.total === 0) return VERDICT.NO_CONTRACT;
  if (counts.notDone > 0 || counts.damage > 0) return VERDICT.FAILED;
  if (counts.cantVerify > 0) return VERDICT.NEEDS_REVIEW;
  return VERDICT.VERIFIED;
}

/**
 * Decision for the "Done" gate (workflow validator).
 * Tickets no agent has worked on pass as normal. Once an agent has worked on a
 * ticket, Done needs a current "Verified" receipt or a person's recorded
 * decision. Anything else (not checked yet, still working, failed, no
 * criteria, needs a person, changed since it was verified) is blocked with
 * the reason.
 *
 * `live` is what the validator read from Jira just now:
 *   agentSeen: an agent session is in the ticket's history
 *   agentRunning: the newest session has not ended
 *   changed: watched fields that differ from what was verified
 */
export function gateDecision(receipt, live = {}) {
  const open = 'Open the Claimcheck panel on this ticket';
  // Fails closed when Claimcheck can't see whether an agent worked here.
  if (live.unreadable && !receipt?.override) {
    return { allow: false, message: `Claimcheck: Jira's record of agent sessions on this ticket can't be read, so Claimcheck can't tell whether an AI agent worked on it. ${open}, press "Check this ticket now", and record a decision to allow Done.` };
  }
  if (live.incomplete && !receipt) {
    return { allow: false, message: `Claimcheck: this ticket's history is too long to read in full, so Claimcheck can't rule out AI agent work. ${open}, press "Check this ticket now", and record a decision to allow Done.` };
  }
  // Even with a check on file, a history too long to read could hide a later agent session.
  if (live.incomplete && !receipt.override) {
    return receipt.reviewReason === 'history'
      ? { allow: false, message: `Claimcheck: this ticket's history is too long to read in full, so Claimcheck can't rule out other AI agent work. ${open} and confirm the work to allow Done.` }
      : { allow: false, message: `Claimcheck: this ticket's history is now too long to read in full, so Claimcheck can't rule out AI agent work after its check. ${open}, click Re-check, and confirm the work to allow Done.` };
  }
  if (!receipt) {
    if (live.agentRunning) return { allow: false, message: `Claimcheck: an AI agent is still working on this ticket. Wait for it to finish, then open the Claimcheck panel on this ticket.` };
    if (live.agentSeen) return { allow: false, message: `Claimcheck: an AI agent worked on this ticket and its work has not been checked yet. ${open}; it checks the work when it opens.` };
    return { allow: true, message: null };
  }
  if (live.changedAfterOverride?.length) {
    return { allow: false, message: `Claimcheck: the ${live.changedAfterOverride.join(', ')} changed after a person allowed Done. ${open} and check it again.` };
  }
  if (live.newSession) {
    return live.newSession.running
      ? { allow: false, message: `Claimcheck: an AI agent started working on this ticket again and is still working. Wait for it to finish, then open the Claimcheck panel on this ticket.` }
      : { allow: false, message: `Claimcheck: an AI agent worked on this ticket again after it was checked, and that work has not been checked yet. ${open}; it checks the work when it opens.` };
  }
  if (receipt.override) return { allow: true, message: null };
  const changed = [...new Set([...(receipt.stale?.fields || []), ...(live.changed || [])])];
  if (receipt.stale || changed.length) {
    return { allow: false, message: `Claimcheck: the ticket changed after it was verified (${changed.join(', ') || 'edited'}). ${open} and click Re-check.` };
  }
  switch (receipt.verdict) {
    case VERDICT.VERIFIED:
      return { allow: true, message: null };
    case VERDICT.NO_CONTRACT:
      // A person checking a ticket by hand is not gated; an agent's work is.
      if (receipt.identity === IDENTITY.AS_PERSON) return { allow: true, message: null };
      return { allow: false, message: `Claimcheck: an AI agent worked on this ticket, but it has no acceptance criteria to check against. ${open}, review what the agent changed, and confirm the work to allow Done.` };
    case 'working':
      return { allow: false, message: `Claimcheck: the agent's work has not been checked yet. ${open} and click Re-check.` };
    case VERDICT.NEEDS_REVIEW: {
      if (receipt.reviewReason === 'history') {
        return { allow: false, message: `Claimcheck: Jira's record of agent work on this ticket can't be fully read. ${open}, check the ticket, and confirm the work to allow Done.` };
      }
      if (receipt.reviewReason === 'already_true') {
        return { allow: false, message: `Claimcheck: every criterion was already met before the agent started, so the agent's work isn't what passed them. ${open}, check what the agent changed, and confirm the work to allow Done.` };
      }
      if (receipt.reviewReason === 'unsupported') {
        return { allow: false, message: `Claimcheck: every criterion passed, but the agent added figures that appear nowhere on the ticket. ${open}, check them, and confirm the work to allow Done.` };
      }
      const n = receipt.counts.cantVerify;
      return { allow: false, message: `Claimcheck: ${n} acceptance ${n > 1 ? 'criteria need' : 'criterion needs'} a person to confirm. ${open} and confirm the work to allow Done.` };
    }
    default: {
      const parts = [];
      if (receipt.counts.notDone) parts.push(`${receipt.counts.notDone} acceptance ${receipt.counts.notDone > 1 ? 'criteria' : 'criterion'} not done`);
      if (receipt.counts.damage) parts.push(`${receipt.counts.damage} damaged item${receipt.counts.damage > 1 ? 's' : ''} not restored`);
      return { allow: false, message: `Claimcheck: the agent's work is not verified (${parts.join(', ')}). ${open} to fix it or record an override.` };
    }
  }
}

/** Verdicts a person settles by confirming the work (not overriding a failure). */
export function needsConfirmation(receipt) {
  if (!receipt || receipt.override) return false;
  return receipt.verdict === VERDICT.NEEDS_REVIEW
    || (receipt.verdict === VERDICT.NO_CONTRACT && receipt.identity !== IDENTITY.AS_PERSON);
}

/** Message when the gate can't read its own records: block rather than let unchecked work through. */
export const GATE_ERROR_MESSAGE = 'Claimcheck could not read its check for this ticket, so Done is blocked to be safe. Try again in a minute. If it keeps happening, a Jira admin can remove the Claimcheck rule from this transition.';

/** Ticket fields whose change makes an earlier "Verified" out of date. */
export const WATCHED_FIELDS = ['description', 'labels', 'priority', 'status', 'attachment', 'Attachment', 'Link', 'issuelinks', 'RemoteIssueLink'];

/** Marks a verified receipt as out of date when a watched field changed. Returns the receipt or null. */
export function markStale(receipt, changedFields, at) {
  if (!receipt || receipt.verdict !== VERDICT.VERIFIED || receipt.override) return null;
  const watchesStatus = Boolean(receipt.fingerprint?.status);
  const fields = [...new Set(changedFields
    .filter((f) => WATCHED_FIELDS.includes(f) && (f !== 'status' || watchesStatus))
    .map((f) => f.toLowerCase()))];
  if (!fields.length) return null;
  return { ...receipt, stale: { at, fields } };
}

/** Short stable hash (FNV-1a) so a receipt can remember text without storing it. */
export function hashText(value) {
  let h = 0x811c9dc5;
  const s = String(value ?? '');
  for (let i = 0; i < s.length; i += 1) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16);
}

/**
 * What the ticket looked like when it was verified, small enough to keep in
 * the receipt. Status is only remembered when a criterion checks it, so
 * moving the ticket along the board does not undo a "Verified".
 */
export function fingerprintOf(state, criteria = [], { commentIds = [] } = {}) {
  const sorted = (xs) => [...(xs || [])].map(String).sort();
  const uses = (types) => criteria.some((c) => types.includes(c.check?.type) || (c.check?.parts || []).some((p) => types.includes(p.type)));
  const watchesStatus = uses(['status']);
  // Comments a criterion rested on: deleting or editing one counts as a change.
  const comments = commentIds.length
    ? hashText(commentIds.map((id) => {
      const c = (state.comments || []).find((x) => String(x.id) === String(id));
      return `${id}:${c ? c.text : 'deleted'}`;
    }).join('|'))
    : null;
  // Pull requests and builds: a reopened PR or a failing build counts as a change.
  const dev = uses(['pr_merged', 'build_passing'])
    ? hashText(JSON.stringify(state.dev || 'unavailable'))
    : null;
  return {
    description: hashText(state.descriptionText),
    labels: hashText(sorted(state.labels).join('|')),
    priority: state.priority || null,
    attachments: hashText(sorted((state.attachments || []).map((a) => a.id)).join('|')),
    links: hashText(sorted(state.links).join('|')),
    status: watchesStatus ? (state.status || null) : null,
    fields: fieldsHash(state, criteria),
    comments,
    dev,
  };
}

/** Hash of the Jira fields the criteria name ("set the due date", "don't change the assignee"), or null. */
function fieldsHash(state, criteria) {
  const named = new Set();
  const walk = (check) => {
    if (!check) return;
    if ((check.type === 'field' || check.type === 'unchanged') && !['priority', 'status', 'labels', 'description'].includes(check.field)) named.add(check.field);
    (check.parts || []).forEach(walk);
  };
  criteria.forEach((c) => walk(c.check));
  if (!named.size) return null;
  const values = [...named].sort().map((f) => {
    const name = findField(state.fieldNames || [], f);
    return `${f}=${name ? (state.fields?.[name] || '') : ''}`;
  });
  return hashText(values.join('|'));
}

/** Names of fingerprint fields that differ between then and now. */
export function fingerprintChanges(then, now) {
  if (!then || !now) return [];
  return Object.keys(then).filter((k) => then[k] != null && then[k] !== now[k]);
}

/**
 * Running tally per agent: how many jobs are verified and how many failed.
 * Jobs in neither group are waiting for a person (needs review) or in progress.
 */
export function updateTally(tally, receipt, previousVerdict) {
  const next = { jobs: 0, verified: 0, failed: 0, ...tally };
  if (!previousVerdict) next.jobs += 1;
  for (const [field, verdict] of [['verified', VERDICT.VERIFIED], ['failed', VERDICT.FAILED]]) {
    const was = previousVerdict === verdict;
    const is = receipt.verdict === verdict;
    if (is && !was) next[field] += 1;
    if (!is && was) next[field] = Math.max(0, next[field] - 1);
  }
  return next;
}

/** One line for the panel, e.g. "Track record: 1 verified, 2 not verified, 1 needs review". */
export function tallyLine(tally) {
  if (!tally?.jobs) return '';
  const failed = tally.failed || 0;
  const review = Math.max(0, tally.jobs - tally.verified - failed);
  const parts = [`${tally.verified} verified`];
  if (failed) parts.push(`${failed} not verified`);
  if (review) parts.push(`${review} needs review`);
  return `Track record: ${parts.join(', ')}`;
}
