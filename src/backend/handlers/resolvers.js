/**
 * Resolvers called by the frontend (issue panel and admin page).
 * Every action that changes a ticket checks the signed-in user can edit it.
 */
import Resolver from '@forge/resolver';
import { jira } from '../services/jira.js';
import { store } from '../services/store.js';
import { getReceiptWithTally, verifyJob, restoreDamage, sendBackToAgent, overrideGate, startJob, refreshBaseline, isOpen, setCriterionRule, confirmCriterion } from '../services/jobs.js';
import { runTestAgent, runTestAgentFix } from '../services/testAgent.js';
import { createDemoTickets, adminState } from '../services/setup.js';
import { gateDecision, needsConfirmation, IDENTITY } from '../core/receipt.js';
import { readContract, applyRuleEdits, criterionKey, tagCheck } from '../core/contract.js';
import { suggestRule, wantsSuggestion, weakRule, isBehaviour, BEHAVIOUR_HINT } from '../core/suggest.js';
import { describeCheck, tagFor, RULE_HELP } from '../core/describe.js';
import { assessContract } from '../core/quality.js';
import { loadIssueState } from '../services/issueState.js';
import { buildReport } from '../core/report.js';
import { checkEndedSessions, readSessions } from '../services/sessions.js';
import { gateStatus } from '../services/gateWatch.js';
import { forViewer } from '../services/provenance.js';
import { maybeSendBack } from './triggers.js';

const resolver = new Resolver();

const issueKeyOf = (req) => req.context?.extension?.issue?.key || req.payload?.issueKey;

async function requireEdit(req) {
  const key = issueKeyOf(req);
  if (!key) throw new Error('No ticket in context.');
  if (!(await jira.userCanEdit(key))) throw new Error('You need permission to edit this ticket.');
  return key;
}

async function requireAdmin() {
  if (!(await jira.userIsAdmin())) throw new Error('Only Jira admins can change Claimcheck settings.');
}

function safe(fn) {
  return async (req) => {
    try {
      return { ok: true, data: await fn(req) };
    } catch (error) {
      console.error('[claimcheck]', error);
      return { ok: false, error: error.message || 'Something went wrong.' };
    }
  };
}

async function panelView(key, receipt, { unreadable = 0 } = {}) {
  const current = await forViewer(receipt || (await getReceiptWithTally(key)));
  const detection = unreadable > 0
    ? `Jira's record of ${unreadable === 1 ? 'an agent session' : `${unreadable} agent sessions`} on this ticket is in a format Claimcheck can't read. Edits made in those sessions may be credited to the person who started them, so check this ticket by hand.`
    : null;
  const saved = await store.getSuggestions(key);
  const read = (c) => withReading(c, saved);
  if (current) {
    return { receipt: { ...current, criteria: (current.criteria || []).map(read) }, gate: gateDecision(current), confirm: needsConfirmation(current), detection, ruleHelp: RULE_HELP };
  }
  const contract = await currentContract(key);
  return { receipt: null, contract: { ...contract, criteria: contract.criteria.map(read) }, quality: assessContract(contract), gate: gateDecision(null), detection, ruleHelp: RULE_HELP };
}

async function currentContract(key) {
  const { state } = await loadIssueState(key);
  return applyRuleEdits(readContract(state.description), await store.getRules(key));
}

/** The criteria as Claimcheck reads them now: from the latest receipt, or from the ticket. */
async function currentCriteria(key) {
  const receipt = await store.getReceipt(key);
  return receipt?.criteria?.length ? receipt.criteria : (await currentContract(key)).criteria;
}

const STRUCTURE_ONLY = 'Checks only what the rule says (a heading, words, a count, a field). It does not judge whether the content is right.';

/** Adds how Claimcheck read the criterion, the rule as editable text, its key, and any suggested rule. */
function withReading(c, saved = {}) {
  const behaviour = c.check?.type === 'unknown' && !c.ruleBy && isBehaviour(c.raw || c.text) ? BEHAVIOUR_HINT : null;
  return { ...c, key: criterionKey(c), reading: describeCheck(c.check), tag: tagFor(c.check), suggestion: suggestionFor(c, saved), behaviour };
}

/**
 * A rule worth suggesting for a criterion with none: one a Rovo agent proposed,
 * else one read from the wording. Null once a person dismissed it.
 */
function suggestionFor(c, saved = {}) {
  const entry = saved[criterionKey(c)];
  if (entry?.dismissed) return null;
  const rovoRule = entry?.tag ? tagCheck(entry.tag) : null;
  if (!wantsSuggestion(c, { rule: rovoRule })) return null;
  const s = entry?.tag && rovoRule && rovoRule.type !== 'unknown' && !weakRule(rovoRule)
    ? { tag: entry.tag, checks: STRUCTURE_ONLY, agentReason: entry.reason || null, source: 'rovo' }
    : (() => { const r = suggestRule(c.raw || c.text); return r ? { ...r, source: 'claimcheck' } : null; })();
  return s ? { ...s, reading: describeCheck(tagCheck(s.tag)) } : null;
}

resolver.define('getPanel', safe(async (req) => {
  const key = issueKeyOf(req);
  const job = await store.getJob(key);
  if (!isOpen(job) && !(await store.getBaseline(key))) await refreshBaseline(key).catch(() => {});
  // Jira sends no event when an agent session ends, so look when someone opens the ticket.
  let unreadable = 0;
  try {
    const read = await readSessions(key);
    unreadable = read.unreadable;
    await checkEndedSessions(key, { sessions: read.sessions, onFailed: maybeSendBack });
  } catch (e) {
    console.warn('[claimcheck] session check skipped', e.message);
  }
  return panelView(key, null, { unreadable });
}));

resolver.define('setRule', safe(async (req) => {
  const key = await requireEdit(req);
  const { criterionKey: ck, tag } = req.payload || {};
  if (!ck) throw new Error('No criterion given.');
  const by = req.context?.accountId || null;
  const receipt = await setCriterionRule(key, ck, String(tag || '').slice(0, 300), by);
  return panelView(key, receipt ? await getReceiptWithTally(key) : null);
}));

/** A person accepts the suggested rule for one criterion (read again here, never taken from the page). */
resolver.define('acceptSuggestion', safe(async (req) => {
  const key = await requireEdit(req);
  const { criterionKey: ck } = req.payload || {};
  const saved = await store.getSuggestions(key);
  const c = (await currentCriteria(key)).find((x) => criterionKey(x) === ck);
  const s = c && suggestionFor(c, saved);
  if (!s) throw new Error('There is no suggested rule for this criterion any more.');
  const receipt = await setCriterionRule(key, ck, s.tag, req.context?.accountId || null, { suggestedBy: s.source });
  return panelView(key, receipt ? await getReceiptWithTally(key) : null);
}));

/** A person accepts every suggested rule on the ticket at once. */
resolver.define('acceptAllSuggestions', safe(async (req) => {
  const key = await requireEdit(req);
  const saved = await store.getSuggestions(key);
  const by = req.context?.accountId || null;
  let receipt = null;
  for (const c of await currentCriteria(key)) {
    const s = suggestionFor(c, saved);
    if (s) receipt = (await setCriterionRule(key, criterionKey(c), s.tag, by, { suggestedBy: s.source })) || receipt;
  }
  return panelView(key, receipt ? await getReceiptWithTally(key) : null);
}));

/** A person turns down a suggested rule; it isn't offered again for that wording. */
resolver.define('dismissSuggestion', safe(async (req) => {
  const key = await requireEdit(req);
  const { criterionKey: ck } = req.payload || {};
  if (!ck) throw new Error('No criterion given.');
  const saved = await store.getSuggestions(key);
  saved[ck] = { dismissed: true, at: new Date().toISOString() };
  await store.saveSuggestions(key, saved);
  return panelView(key);
}));

resolver.define('confirmCriterion', safe(async (req) => {
  const key = await requireEdit(req);
  const { criterionKey: ck, ok, note } = req.payload || {};
  if (!ck) throw new Error('No criterion given.');
  await confirmCriterion(key, ck, ok === null ? null : Boolean(ok), req.context?.accountId || null, note);
  return panelView(key, await getReceiptWithTally(key));
}));

resolver.define('recheck', safe(async (req) => {
  const key = await requireEdit(req);
  return panelView(key, await verifyJob(key, { source: 'manual' }));
}));

resolver.define('checkNow', safe(async (req) => {
  const key = await requireEdit(req);
  // Only for a ticket with no check yet. It must never replace an agent's check
  // with a person's, which would wipe out a failed result and open the gate.
  if (await store.getJob(key)) throw new Error('This ticket already has a check. Use Re-check instead.');
  const read = await readSessions(key);
  // History Claimcheck can't fully read still gets a check: it comes back as "needs a person", never Verified.
  if (read.sessions.length) {
    // An agent worked on this ticket: check it as the agent's work, not the person's.
    await checkEndedSessions(key, { sessions: read.sessions, onFailed: maybeSendBack });
    if (await store.getJob(key)) return panelView(key);
    throw new Error('An AI agent is still working on this ticket. Claimcheck checks the work when the session ends.');
  }
  if (!(await currentContract(key)).criteria.length) throw new Error('Add acceptance criteria to this ticket first, so Claimcheck knows what to check.');
  await startJob(
    key,
    { id: req.context.accountId, name: 'Work on this ticket', kind: 'person-invoked' },
    { identity: IDENTITY.AS_PERSON, note: 'Checked on request. Claimcheck was not watching earlier, so changes made before now were not observed.' },
  );
  return panelView(key, await verifyJob(key, { source: 'manual' }));
}));

resolver.define('runTestAgent', safe(async (req) => {
  const key = await requireEdit(req);
  // The test agent must never replace a real agent's result: that would clear a failed check and open the gate.
  const job = await store.getJob(key);
  if (job && job.agent?.kind !== 'test') throw new Error('A real AI agent\'s work on this ticket has a check. The test agent only runs on tickets no real agent has worked on.');
  const read = await readSessions(key);
  if (read.sessions.length || read.unreadable > 0) throw new Error('An AI agent has worked on this ticket, so the test agent won\'t run here. Try it on a sample ticket.');
  return panelView(key, await runTestAgent(key));
}));

resolver.define('restore', safe(async (req) => {
  const key = await requireEdit(req);
  return panelView(key, await restoreDamage(key, req.payload.damageId, req.context.accountId));
}));

resolver.define('sendBack', safe(async (req) => {
  const key = await requireEdit(req);
  const result = await sendBackToAgent(key, { runTestAgentFix, asPerson: true });
  return panelView(key, result?.receipt || result);
}));

resolver.define('override', safe(async (req) => {
  const key = await requireEdit(req);
  const reason = (req.payload.reason || '').trim();
  if (reason.length < 5) throw new Error('Please give a short reason for the override.');
  return panelView(key, await overrideGate(key, reason, req.context.accountId));
}));

resolver.define('getAdmin', safe(async () => adminState()));

/** Project page: the agent report and setup for the project in context. */
resolver.define('getProjectReport', safe(async (req) => {
  const projectKey = req.context?.extension?.project?.key || req.payload?.projectKey;
  if (!projectKey) throw new Error('No project in context.');
  const [receipts, settings, isAdmin, gate] = await Promise.all([
    store.listReceipts(projectKey),
    store.getSettings(),
    jira.userIsAdmin().catch(() => false),
    gateStatus(projectKey).catch(() => ({ state: 'unknown' })),
  ]);
  const visible = [];
  for (const r of receipts) visible.push(await forViewer(r));
  return { projectKey, report: buildReport(visible), settings, isAdmin, gate };
}));

resolver.define('createDemoTicketsHere', safe(async (req) => {
  await requireAdmin();
  const projectKey = req.context?.extension?.project?.key;
  if (!projectKey) throw new Error('No project in context.');
  return createDemoTickets(projectKey);
}));

/** Re-checks every agent job in the project against the current rules. */
resolver.define('recheckProject', safe(async (req) => {
  await requireAdmin();
  const projectKey = req.context?.extension?.project?.key;
  if (!projectKey) throw new Error('No project in context.');
  const receipts = await store.listReceipts(projectKey);
  let checked = 0;
  for (const r of receipts) {
    if (await store.getJob(r.issueKey)) {
      await verifyJob(r.issueKey, { source: 'recheck', currentRules: true });
      checked += 1;
    }
  }
  return { checked };
}));

resolver.define('resetTallies', safe(async () => {
  await requireAdmin();
  return { cleared: await store.resetTallies() };
}));

resolver.define('createDemoTickets', safe(async (req) => {
  await requireAdmin();
  return createDemoTickets(req.payload.projectKey);
}));

resolver.define('saveSettings', safe(async (req) => {
  await requireAdmin();
  const { autoCorrect, maxAttempts, extraAgentIds, verifyStatuses } = req.payload;
  return store.saveSettings({
    autoCorrect: Boolean(autoCorrect),
    maxAttempts: Math.min(5, Math.max(1, Number(maxAttempts) || 3)),
    extraAgentIds: String(extraAgentIds || '').split(/[\s,]+/).filter(Boolean).slice(0, 50),
    verifyStatuses: String(verifyStatuses || '').split(',').map((s) => s.trim()).filter(Boolean).slice(0, 10),
  });
}));

export const handler = resolver.getDefinitions();
