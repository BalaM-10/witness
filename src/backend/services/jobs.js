/**
 * Orchestrates an agent "job" on a ticket:
 *   start (snapshot + contract) -> claim -> verify -> receipt
 *   restore damage / send back to the agent / override the gate.
 * All decisions come from the pure engine in ../core.
 */
import { jira } from './jira.js';
import { store } from './store.js';
import { loadIssueState, snapshotOf, descriptionAuthorsSince } from './issueState.js';
import { readContract, needsDevInfo } from '../core/contract.js';
import { evaluateCriteria } from '../core/checks.js';
import { parseClaim } from '../core/claim.js';
import { findDamage } from '../core/damage.js';
import { restoreBlock } from '../core/restore.js';
import { buildReceipt, updateTally, IDENTITY, VERDICT } from '../core/receipt.js';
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
export async function startJob(issueKey, agent, { identity, note } = {}) {
  const { state } = await loadIssueState(issueKey);
  const previous = await store.getJob(issueKey);
  const job = {
    issueKey,
    jobId: `${issueKey}-${Date.now()}`,
    agent,
    agentIds: [agent.id],
    identity: identity || IDENTITY.OWN_ACCOUNT,
    note: note || null,
    startedAt: new Date().toISOString(),
    snapshot: snapshotOf(state),
    contract: readContract(state.description),
    attempt: 1,
    status: 'working',
    restoredLog: [],
    override: null,
    history: [{ at: new Date().toISOString(), event: 'started', by: agent.name }],
    previousJobId: previous?.jobId || null,
  };
  await store.saveJob(job);
  await store.saveReceipt(pendingReceipt(job));
  return job;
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

/** Checks the agent's claim against the ticket and saves a new receipt. */
export async function verifyJob(issueKey, { claimText, source } = {}) {
  const job = await store.getJob(issueKey);
  if (!job) return null;
  const previous = await store.getReceipt(issueKey);
  const { state } = await loadIssueState(issueKey, { dev: needsDevInfo(job.contract) });
  const ctx = { agentIds: job.agentIds, since: job.startedAt };

  const results = evaluateCriteria(job.contract.criteria, job.snapshot, state, ctx);
  const descriptionAuthors = await descriptionAuthorsSince(issueKey, job.startedAt);
  const open = findDamage(job.snapshot, state, { descriptionAuthors, agentIds: job.agentIds })
    .filter((d) => !job.restoredLog.some((r) => r.kind === d.kind && r.beforeText === d.beforeText));
  const damage = [...open, ...job.restoredLog];

  const claim = claimText !== undefined
    ? parseClaim(claimText, job.contract.criteria)
    : previous?.claim || null;

  const receipt = buildReceipt({ job, results, damage, claim, checkedAt: new Date().toISOString() });
  receipt.source = source || 'check';
  await store.saveReceipt(receipt);

  const prevVerdict = previous && previous.jobId === job.jobId && previous.verdict !== 'working' ? previous.verdict : null;
  const tally = updateTally(await store.getTally(job.agent.id), receipt, prevVerdict);
  await store.saveTally(job.agent.id, tally);

  job.status = receipt.verdict === VERDICT.VERIFIED ? 'verified' : 'checked';
  job.history.push({ at: receipt.checkedAt, event: 'checked', verdict: receipt.verdict });
  await store.saveJob(job);
  return { ...receipt, tally };
}

export async function getReceiptWithTally(issueKey) {
  const receipt = await store.getReceipt(issueKey);
  if (!receipt) return null;
  const tally = receipt.agent?.id ? await store.getTally(receipt.agent.id) : null;
  return { ...receipt, tally };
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

  job.restoredLog.push({ ...item, restored: true, restoredBy: actor, restoredAt: new Date().toISOString(), byAgent: true });
  job.history.push({ at: new Date().toISOString(), event: 'restored', item: item.beforeText?.slice(0, 80), by: actor });
  await store.saveJob(job);
  await jira.addComment(issueKey, docFromBlocks([
    paragraph(text('Witness restored text the agent had '), text(item.kind === 'removed' ? 'removed' : 'overwritten'), text(', at the request of '), mention(actor, 'user'), text('.')),
  ]));
  return verifyJob(issueKey);
}

/** Tells the agent exactly what is missing (W-09). Returns what was sent. */
export async function sendBackToAgent(issueKey, { runTestAgentFix } = {}) {
  const job = await store.getJob(issueKey);
  const receipt = await store.getReceipt(issueKey);
  if (!job || !receipt) throw new Error('No agent work to send back.');
  const settings = await store.getSettings();
  if (job.attempt >= settings.maxAttempts) {
    throw new Error(`The agent has already had ${job.attempt} attempts. A person should take over.`);
  }
  const isTest = job.agent.kind === 'test';
  const doc = correctionDoc(receipt, isTest ? null : job.agent.id, job.agent.name);
  await jira.addComment(issueKey, doc);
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
  const override = { by: actor, reason: reason.slice(0, 500), at: new Date().toISOString() };
  job.override = override;
  job.history.push({ at: override.at, event: 'override', by: actor });
  receipt.override = override;
  await store.saveJob(job);
  await store.saveReceipt(receipt);
  await jira.addComment(issueKey, docFromBlocks([
    paragraph(mention(actor, 'user'), text(` accepted this work without full verification. Reason: ${override.reason}`)),
  ]));
  return getReceiptWithTally(issueKey);
}
