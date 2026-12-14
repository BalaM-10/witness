/**
 * Orchestrates an agent "job" on a ticket:
 *   start (snapshot + contract) -> claim -> verify -> receipt
 *   restore damage / send back to the agent / override the gate.
 * All decisions come from the pure engine in ../core.
 */
import { jira } from './jira.js';
import { store } from './store.js';
import { loadIssueState, snapshotOf, descriptionAuthorsSince, loadDevInfo } from './issueState.js';
import { readContract, needsDevInfo, inferCheck, labelsToRemove, applyRuleEdits, criterionKey } from '../core/contract.js';
import { evaluateCriteria, RESULT } from '../core/checks.js';
import { parseClaim, isCompletionClaim } from '../core/claim.js';
import { unbackedSelfCheck } from '../core/selfCheck.js';
import { unreadableSessionMarkers } from '../core/agentSession.js';
import { traceFacts } from './provenance.js';
import { findDamage, findAdditions } from '../core/damage.js';
import { addedText, unsupportedFacts, unaskedFieldChanges } from '../core/facts.js';
import { restoreBlock } from '../core/restore.js';
import { buildReceipt, updateTally, tallyLine, IDENTITY, VERDICT, fingerprintOf, needsConfirmation, applyConfirmations, hashText, basisOf } from '../core/receipt.js';
import { correctionDoc, buildCorrection } from '../core/correction.js';
import { assessContract } from '../core/quality.js';
import { paragraph, mention, text, docFromBlocks } from '../core/adf.js';

export async function getAppAccountId() {
  const cached = await store.getMeta('appAccountId');
  if (cached) return cached;
  const me = await jira.getAppAccount();
  await store.saveMeta('appAccountId', me.accountId);
  return me.accountId;
}

/**
 * Starts watching an agent's work on a ticket.
 * @param agent { id, name, kind: 'agent' | 'test' | 'person-invoked' }
 */
export async function startJob(issueKey, agent, { identity, note, baseline, startedAt } = {}) {
  const { state } = await loadIssueState(issueKey);
  const previous = await store.getJob(issueKey);
  const snapshot = baseline || snapshotOf(state);
  const contract = applyRuleEdits(readContract(snapshot.description || state.description), await store.getRules(issueKey));
  // PR and build criteria: record what was already merged or passing before the agent started.
  if (needsDevInfo(contract) && snapshot.dev === undefined) snapshot.dev = await loadDevInfo(issueKey).catch(() => null);
  const job = {
    issueKey,
    jobId: `${issueKey}-${Date.now()}`,
    agent,
    agentIds: [...new Set([agent.id, ...(agent.actsAs ? [agent.actsAs] : [])])],
    identity: identity || IDENTITY.OWN_ACCOUNT,
    note: note || null,
    startedAt: startedAt || new Date().toISOString(),
    snapshot,
    contract,
    attempt: 1,
    status: 'working',
    restoredLog: [],
    override: null,
    history: [{ at: new Date().toISOString(), event: 'started', by: agent.name }],
    previousJobId: previous?.jobId || null,
  };
  await store.saveJob(job);
  await store.saveReceipt(pendingReceipt(job));
  for (const id of job.agentIds) await store.noteAccount(id);
  return job;
}

/** Records the ticket as it is now, as the "before" picture for future agent work. */
export async function refreshBaseline(issueKey) {
  const { state } = await loadIssueState(issueKey);
  await store.saveBaseline(issueKey, snapshotOf(state));
}

/** True while a job is open (agent still working or not yet verified). */
export function isOpen(job) {
  return Boolean(job) && job.status !== 'verified' && !job.override;
}

function pendingReceipt(job) {
  return {
    version: 1,
    issueKey: job.issueKey,
    jobId: job.jobId,
    attempt: job.attempt,
    agent: job.agent,
    identity: job.identity,
    claim: null,
    criteria: job.contract.criteria.map((c) => ({ ...c, result: 'pending', evidence: 'Waiting for the agent to report back.' })),
    damage: [],
    counts: { verified: 0, notDone: 0, cantVerify: 0, damage: 0, total: job.contract.criteria.length },
    verdict: 'working',
    quality: assessContract(job.contract),
    override: null,
    checkedAt: new Date().toISOString(),
  };
}

/** Builds a receipt for a job from the ticket as it is now. Saves nothing. */
async function evaluateJob(issueKey, job, { claimText, previousClaim } = {}) {
  const { state } = await loadIssueState(issueKey, { dev: needsDevInfo(job.contract) });
  const ctx = { agentIds: job.agentIds, since: job.startedAt, until: commentWindowEnd(job) };

  const results = applyConfirmations(evaluateCriteria(job.contract.criteria, job.snapshot, state, ctx), job.confirmations, criterionKey, basisOf(state));
  // Criteria already met before the agent started prove nothing about the agent's work.
  if (job.identity !== IDENTITY.AS_PERSON) {
    const before = evaluateCriteria(job.contract.criteria, job.snapshot, job.snapshot, ctx);
    results.forEach((r, i) => { if (r.result === RESULT.VERIFIED && !r.confirmedBy && before[i]?.result === RESULT.VERIFIED) r.alreadyTrue = true; });
  }
  const descriptionAuthors = await descriptionAuthorsSince(issueKey, job.startedAt);
  const asked = labelsToRemove(job.contract.criteria);
  const open = findDamage(job.snapshot, state, { descriptionAuthors, agentIds: job.agentIds })
    .filter((d) => !(d.kind === 'label_removed' && asked.includes(String(d.value).toLowerCase())))
    .filter((d) => !job.restoredLog.some((r) => r.kind === d.kind && r.beforeText === d.beforeText));
  const damage = [...open, ...job.restoredLog];

  const foundClaim = claimText !== undefined ? claimText : latestClaimComment(state, job);
  const claim = foundClaim !== undefined
    ? parseClaim(foundClaim, job.contract.criteria)
    : previousClaim || null;

  const receipt = buildReceipt({ job, results, damage, claim, checkedAt: new Date().toISOString() });
  // Lets the Done gate see an edit made after this check, even before Jira's event arrives.
  receipt.evidenceComments = evidenceCommentIds(state, ctx, job.contract.criteria);
  receipt.fingerprint = fingerprintOf(state, job.contract.criteria, { commentIds: receipt.evidenceComments });
  if (receipt.verdict === VERDICT.NO_CONTRACT) receipt.added = findAdditions(job.snapshot, state);
  Object.assign(receipt, factCheck(job, state, ctx));
  receipt.unsupported = await traceFacts(issueKey, receipt.unsupported);
  receipt.unbackedSelfCheck = await selfCheckClaim(issueKey, job, state, ctx, foundClaim);
  // Verified criteria with made-up figures in the work still need a person to look.
  if (receipt.verdict === VERDICT.VERIFIED && receipt.unsupported.length) {
    receipt.verdict = VERDICT.NEEDS_REVIEW;
    receipt.reviewReason = 'unsupported';
  }
  // Jira's history too long or in a format Claimcheck can't read: other agent work can't be ruled out.
  // A history read that fails counts the same as one that can't be fully read: no Verified on it.
  const history = await jira.getRecentChangelog(issueKey).catch(() => ({ failed: true }));
  if ((history.failed || history.incomplete || unreadableSessionMarkers(Array.isArray(history) ? history : []) > 0)
    && [VERDICT.VERIFIED, VERDICT.NO_CONTRACT].includes(receipt.verdict)) {
    receipt.verdict = VERDICT.NEEDS_REVIEW;
    receipt.reviewReason = 'history';
  }
  // Every criterion the rules passed was already true before the agent started: the agent's
  // "done" rests on nothing it did, so a person looks.
  const byRule = receipt.criteria.filter((c) => c.result === RESULT.VERIFIED && !c.confirmedBy);
  if (receipt.verdict === VERDICT.VERIFIED && byRule.length && byRule.every((c) => c.alreadyTrue)) {
    receipt.verdict = VERDICT.NEEDS_REVIEW;
    receipt.reviewReason = 'already_true';
  }
  return receipt;
}

/**
 * Start work: Jira credits the agent's comments to the person who started it,
 * so after the session ends a comment by that person is the person's, not the agent's.
 * A short grace covers comments that land just after Jira records the end.
 */
function commentWindowEnd(job) {
  if (job.identity !== IDENTITY.AGENT_SESSION || !job.endedAt) return undefined;
  return new Date(Date.parse(job.endedAt) + 2 * 60 * 1000).toISOString();
}

/** Ids of the agent comments that criteria can rest on, so deleting or editing one is noticed. */
function evidenceCommentIds(state, ctx, criteria) {
  if (!usesComments(criteria)) return [];
  const since = ctx.since ? Date.parse(ctx.since) : 0;
  const until = ctx.until ? Date.parse(ctx.until) : Infinity;
  return (state.comments || [])
    .filter((c) => (!ctx.agentIds || ctx.agentIds.includes(c.authorId)) && Date.parse(c.created || 0) >= since && Date.parse(c.created || 0) <= until)
    .map((c) => String(c.id));
}

const usesComments = (criteria) => (criteria || []).some(function walk(c) {
  const check = c.check || c;
  return ['comment', 'mentions', 'not_mentions'].includes(check?.type) || (check?.type === 'all' && (check.parts || []).some((p) => walk({ check: p })));
});

/** Figures the agent added that nothing on the ticket backs, and fields it changed that no criterion asked for. */
function factCheck(job, state, ctx) {
  const since = Date.parse(job.startedAt || 0);
  const until = ctx.until ? Date.parse(ctx.until) : Infinity;
  const byAgent = (c) => (!job.agentIds || job.agentIds.includes(c.authorId)) && Date.parse(c.created || 0) >= since && Date.parse(c.created || 0) <= until;
  const comments = state.comments || [];
  const added = [
    ...addedText(job.snapshot?.descriptionText, state.descriptionText),
    ...comments.filter(byAgent).map((c) => c.text),
  ];
  const sources = [
    job.snapshot?.descriptionText,
    job.issueKey,
    state.fields?.summary,
    ...comments.filter((c) => !byAgent(c)).map((c) => c.text),
    ...(state.attachments || []).map((a) => a.filename),
    ...(state.links || []),
  ];
  return {
    unsupported: unsupportedFacts(added, sources),
    unasked: unaskedFieldChanges(job.snapshot, state, job.contract.criteria),
  };
}

/** An agent that says it verified its work, with no Verify work call in the session to back it. */
async function selfCheckClaim(issueKey, job, state, ctx, claimText) {
  if (job.identity === IDENTITY.AS_PERSON) return null;
  const since = Date.parse(job.startedAt || 0);
  const until = ctx.until ? Date.parse(ctx.until) : Infinity;
  const texts = (state.comments || [])
    .filter((c) => (!job.agentIds || job.agentIds.includes(c.authorId)) && Date.parse(c.created || 0) >= since && Date.parse(c.created || 0) <= until)
    .map((c) => ({ text: c.text, at: c.created }));
  if (claimText) texts.push({ text: claimText, at: job.endedAt || null });
  // Only calls made as the agent (or the person it acts for) count; someone else checking the ticket doesn't.
  const calls = (await store.getVerifyCalls(issueKey)).filter((c) => !job.agentIds || (c.by && job.agentIds.includes(c.by)));
  return unbackedSelfCheck(texts, calls, { since: job.startedAt, until: ctx.until });
}

/** Checks the agent's claim against the ticket and saves a new receipt. */
export async function verifyJob(issueKey, { claimText, source, currentRules = false } = {}) {
  const job = await store.getJob(issueKey);
  if (!job) return null;
  const previous = await store.getReceipt(issueKey);
  let previousClaim = previous?.claim;
  if (currentRules) {
    // Same criteria (same wording and ids), read again with today's rules.
    job.contract = { ...job.contract, criteria: job.contract.criteria.map((c) => ({ ...c, check: (c.ruleBy || !(c.raw || c.text)) ? c.check : inferCheck(c.raw || c.text) })) };
    if (previousClaim?.text) previousClaim = { ...parseClaim(previousClaim.text, job.contract.criteria), source: previousClaim.source };
  }
  const receipt = await evaluateJob(issueKey, job, { claimText, previousClaim });
  if (receipt.claim && claimText !== undefined) receipt.claim.source = source === 'session-end' ? 'session' : 'agent';
  receipt.source = source || 'check';
  await store.saveReceipt(receipt);

  const prevVerdict = previous && previous.jobId === job.jobId && previous.verdict !== 'working' ? previous.verdict : null;
  const tally = updateTally(await store.getTally(job.agent.id), receipt, prevVerdict);
  await store.saveTally(job.agent.id, tally);

  job.status = receipt.verdict === VERDICT.VERIFIED ? 'verified' : 'checked';
  job.history.push({ at: receipt.checkedAt, event: 'checked', verdict: receipt.verdict });
  await store.saveJob(job);
  return { ...receipt, tally, tallyText: tallyLine(tally) };
}

/**
 * Read-only check for agents (Rovo action and MCP tool "verify-work").
 * Same rules as verifyJob, but nothing is saved: no receipt, no job, no
 * change to anyone's track record. Calling it twice gives the same answer.
 */
export async function checkWork(issueKey, { claimText, agentName } = {}) {
  let job = await store.getJob(issueKey);
  let note = null;
  if (!job) {
    const { state } = await loadIssueState(issueKey);
    const baseline = await store.getBaseline(issueKey);
    const snapshot = baseline?.snapshot || snapshotOf(state);
    note = baseline
      ? 'Compared with the ticket as Claimcheck last recorded it.'
      : 'Claimcheck had no earlier picture of this ticket, so it can only check what is on the ticket now, not what changed.';
    job = {
      issueKey,
      jobId: `check-${issueKey}`,
      agent: { id: 'caller', name: agentName || 'Calling agent', kind: 'person-invoked' },
      agentIds: null, // unknown caller: any comment since the baseline counts
      identity: IDENTITY.AS_PERSON,
      startedAt: baseline?.at || new Date(0).toISOString(),
      snapshot,
      contract: applyRuleEdits(readContract(snapshot.description || state.description), await store.getRules(issueKey)),
      attempt: 1,
      restoredLog: [],
      override: null,
    };
  }
  const receipt = await evaluateJob(issueKey, job, { claimText });
  return { ...receipt, readOnly: true, note: note || job.note || null };
}

/**
 * A person sets the rule for one criterion on this ticket (tag text such as
 * "label payments"), or clears it with an empty tag. Recorded with who and when.
 * If an agent's work was already checked, it is checked again under the new rule.
 */
export async function setCriterionRule(issueKey, key, tag, by, { suggestedBy = null } = {}) {
  const rules = await store.getRules(issueKey);
  const clean = String(tag || '').replace(/^\[?check:\s*/i, '').replace(/\]$/, '').trim();
  if (clean) rules[key] = { tag: clean, by, at: new Date().toISOString(), ...(suggestedBy ? { suggestedBy } : {}) };
  else delete rules[key];
  await store.saveRules(issueKey, rules);

  const job = await store.getJob(issueKey);
  if (!job) return null;
  const { state } = await loadIssueState(issueKey);
  const fresh = readContract(job.snapshot?.description || state.description);
  const byKey = new Map(applyRuleEdits(fresh, rules).criteria.map((c) => [criterionKey(c), c.check]));
  job.contract = {
    ...job.contract,
    criteria: job.contract.criteria.map((c) => {
      const k = criterionKey(c);
      if (k !== key) return c;
      const rule = rules[k];
      return rule
        ? { ...c, check: byKey.get(k) || c.check, ruleBy: rule.by, ruleAt: rule.at, suggestedBy: rule.suggestedBy }
        : { ...c, check: inferCheck(c.raw || c.text), ruleBy: undefined, ruleAt: undefined };
    }),
  };
  job.history.push({ at: new Date().toISOString(), event: 'rule', by, criterion: key, tag: clean || null, ...(suggestedBy ? { suggestedBy } : {}) });
  await store.saveJob(job);
  if (job.status === 'working') {
    const receipt = await store.getReceipt(issueKey);
    if (receipt?.verdict === 'working') await store.saveReceipt(pendingReceipt(job));
    return null;
  }
  return verifyJob(issueKey, { source: 'rule' });
}

/**
 * A person answers one criterion the rules couldn't decide: done (ok) or not.
 * Saved with who, when and the evidence they saw, then the work is re-checked.
 */
export async function confirmCriterion(issueKey, key, ok, by, note) {
  const job = await store.getJob(issueKey);
  const receipt = await store.getReceipt(issueKey);
  const row = receipt?.criteria.find((c) => criterionKey(c) === key);
  if (!job || !row) throw new Error('Nothing to confirm on this ticket.');
  if (row.result !== 'cant_verify' && !row.confirmedBy) throw new Error('Claimcheck already decided this criterion by rule.');
  const evidence = row.confirmedBy ? job.confirmations?.[key]?.evidence : hashText(row.evidence);
  job.confirmations = { ...(job.confirmations || {}) };
  const { state } = await loadIssueState(issueKey);
  if (ok === null) delete job.confirmations[key];
  else job.confirmations[key] = { ok: Boolean(ok), by, at: new Date().toISOString(), evidence, basis: basisOf(state), note: note ? String(note).slice(0, 300) : null };
  job.history.push({ at: new Date().toISOString(), event: ok === null ? 'unconfirmed' : 'confirmed', by, criterion: key, ok });
  await store.saveJob(job);
  return verifyJob(issueKey, { source: 'confirm' });
}

/** The agent's latest "done" comment since the job started, if any. */
function latestClaimComment(state, job) {
  const since = Date.parse(job.startedAt);
  const claims = (state.comments || [])
    .filter((c) => (!job.agentIds || job.agentIds.includes(c.authorId)) && Date.parse(c.created || 0) >= since && isCompletionClaim(c.text));
  return claims.length ? claims[claims.length - 1].text : undefined;
}

export async function getReceiptWithTally(issueKey) {
  const receipt = await store.getReceipt(issueKey);
  if (!receipt) return null;
  const tally = receipt.agent?.id ? await store.getTally(receipt.agent.id) : null;
  return { ...receipt, tally, tallyText: tallyLine(tally) };
}

/** Puts back one damaged item, then re-checks. */
export async function restoreDamage(issueKey, damageId, actor) {
  const job = await store.getJob(issueKey);
  const receipt = await store.getReceipt(issueKey);
  const item = receipt?.damage.find((d) => d.id === damageId);
  if (!job || !item) throw new Error('Nothing to restore.');
  if (item.restored) return verifyJob(issueKey);

  if (item.kind === 'label_removed') {
    await jira.addLabels(issueKey, [item.value]);
  } else {
    const { state } = await loadIssueState(issueKey);
    const { doc, reason } = restoreBlock(state.description, item);
    if (!doc) throw new Error(reason);
    await jira.updateFields(issueKey, { description: doc });
  }

  await store.noteAccount(actor);
  job.restoredLog.push({ ...item, restored: true, restoredBy: actor, restoredAt: new Date().toISOString(), byAgent: true });
  job.history.push({ at: new Date().toISOString(), event: 'restored', item: item.beforeText?.slice(0, 80), by: actor });
  await store.saveJob(job);
  await jira.addComment(issueKey, docFromBlocks([
    paragraph(text('Claimcheck restored text the agent had '), text(item.kind === 'removed' ? 'removed' : 'overwritten'), text(', at the request of '), mention(actor, 'user'), text('.')),
  ]));
  return verifyJob(issueKey);
}

/** Tells the agent exactly what is missing (W-09). Returns what was sent. */
export async function sendBackToAgent(issueKey, { runTestAgentFix, asPerson = false } = {}) {
  const job = await store.getJob(issueKey);
  const receipt = await store.getReceipt(issueKey);
  if (!job || !receipt) throw new Error('No agent work to send back.');
  const settings = await store.getSettings();
  if (job.attempt >= settings.maxAttempts) {
    throw new Error(`The agent has already had ${job.attempt} attempts. A person should take over.`);
  }
  const isTest = job.agent.kind === 'test';
  const doc = correctionDoc(receipt, isTest ? null : job.agent.id, job.agent.name);
  // Rovo agents only answer mentions made by a person, not by an app.
  await (asPerson && !isTest ? jira.addCommentAsUser(issueKey, doc) : jira.addComment(issueKey, doc));
  job.attempt += 1;
  job.status = 'sent_back';
  job.history.push({ at: new Date().toISOString(), event: 'sent_back', attempt: job.attempt });
  await store.saveJob(job);

  if (isTest && runTestAgentFix) return runTestAgentFix(issueKey, job.attempt);
  return { sent: buildCorrection(receipt).lines, receipt: await getReceiptWithTally(issueKey) };
}

/** Records a person's decision to accept unverified work (W-10 override). */
export async function overrideGate(issueKey, reason, actor) {
  const job = await store.getJob(issueKey);
  const receipt = await store.getReceipt(issueKey);
  if (!job || !receipt) throw new Error('No receipt to override.');
  const kind = needsConfirmation(receipt) ? 'confirmed' : 'accepted';
  const { state } = await loadIssueState(issueKey, { dev: needsDevInfo(job.contract) });
  // What the person accepted: a later edit means they accepted something else.
  const fingerprint = fingerprintOf(state, receipt.criteria || [], { commentIds: receipt.evidenceComments || [] });
  const override = { by: actor, reason: reason.slice(0, 500), at: new Date().toISOString(), kind, fingerprint };
  job.override = override;
  await store.noteAccount(actor);
  job.history.push({ at: override.at, event: 'override', by: actor });
  receipt.override = override;
  await store.saveJob(job);
  await store.saveReceipt(receipt);
  await jira.addComment(issueKey, docFromBlocks([
    paragraph(mention(actor, 'user'), text(kind === 'confirmed'
      ? (receipt.verdict === VERDICT.NO_CONTRACT
        ? ` confirmed the agent's work. The ticket has no acceptance criteria Claimcheck can check. What they checked: ${override.reason}`
        : ` confirmed the criteria Claimcheck could not check automatically. What they checked: ${override.reason}`)
      : ` accepted this work without full verification. Reason: ${override.reason}`)),
  ]));
  return getReceiptWithTally(issueKey);
}
