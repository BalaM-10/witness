import { describe, it, expect } from 'vitest';
import { readContract } from '../../src/backend/core/contract.js';
import { evaluateCriteria, RESULT } from '../../src/backend/core/checks.js';
import { parseClaim, isCompletionClaim } from '../../src/backend/core/claim.js';
import { findDamage } from '../../src/backend/core/damage.js';
import { restoreBlock } from '../../src/backend/core/restore.js';
import { buildReceipt, gateDecision, VERDICT, updateTally } from '../../src/backend/core/receipt.js';
import { buildCorrection } from '../../src/backend/core/correction.js';
import { planAttempt, applyDescriptionOps } from '../../src/backend/core/testAgentPlan.js';
import { demoTickets } from '../../src/backend/core/demoTickets.js';
import { docText, headingTexts } from '../../src/backend/core/adf.js';

const stateOf = (description, extra = {}) => ({
  description,
  descriptionText: docText(description),
  headings: headingTexts(description),
  labels: [],
  priority: 'Medium',
  status: 'In Progress',
  attachments: [],
  linkCount: 0,
  comments: [],
  ...extra,
});

/** Applies a test-agent plan to an in-memory ticket. */
function runAgent(state, plan) {
  const next = { ...state, labels: [...state.labels] };
  next.description = applyDescriptionOps(state.description, plan);
  for (const op of plan.ops) {
    if (op?.type === 'addLabel') next.labels.push(op.value);
    if (op?.type === 'setPriority') next.priority = op.value;
    if (op?.type === 'addRemoteLink') next.linkCount += 1;
  }
  next.descriptionText = docText(next.description);
  next.headings = headingTexts(next.description);
  return next;
}

describe('claim parsing', () => {
  it('treats "done" as a claim but not "not done"', () => {
    expect(isCompletionClaim('Done ✅ all finished')).toBe(true);
    expect(isCompletionClaim('I could not get this done')).toBe(false);
    const claim = parseClaim('Done ✅ All acceptance criteria are complete', [{ id: 'c1', text: 'x' }, { id: 'c2', text: 'y' }]);
    expect(claim.claimedAll).toBe(true);
    expect(claim.claimedIds).toEqual(['c1', 'c2']);
  });
});

describe('full journey with the faulty test agent', () => {
  const ticket = demoTickets()[0];
  const before = stateOf(ticket.description);
  const contract = readContract(ticket.description);

  it('catches the skipped criterion and the overwritten paragraph', () => {
    const plan = planAttempt(contract, before.description, 1);
    const after = runAgent(before, plan);
    const results = evaluateCriteria(contract.criteria, before, after);
    const damage = findDamage(before, after, { descriptionAuthors: ['app'], agentIds: ['app'] });
    const claim = parseClaim(plan.claim, contract.criteria);
    const receipt = buildReceipt({ job: { issueKey: 'DEMO-1', jobId: 'j1', agent: { name: 'Sam' } }, results, damage, claim, checkedAt: 'now' });

    expect(receipt.counts).toMatchObject({ verified: 2, notDone: 1, cantVerify: 0, damage: 1 });
    expect(receipt.verdict).toBe(VERDICT.FAILED);
    expect(receipt.criteria.find((c) => c.result === RESULT.NOT_DONE).falseClaim).toBe(true);
    expect(damage[0].kind).toBe('overwritten');
    expect(damage[0].beforeText).toMatch(/Release 4.2 adds retries/);
    expect(gateDecision(receipt).allow).toBe(false);
    expect(buildCorrection(receipt).lines.join(' ')).toMatch(/Set priority to High/);
  });

  it('restores the paragraph, lets the agent finish, and then verifies', () => {
    const plan1 = planAttempt(contract, before.description, 1);
    let after = runAgent(before, plan1);
    const damage = findDamage(before, after, { descriptionAuthors: ['app'], agentIds: ['app'] });

    const restored = restoreBlock(after.description, damage[0]);
    expect(restored.reason).toBeNull();
    after = { ...after, description: restored.doc, descriptionText: docText(restored.doc), headings: headingTexts(restored.doc) };

    const firstResults = evaluateCriteria(contract.criteria, before, after);
    const verifiedIds = firstResults.filter((r) => r.result === RESULT.VERIFIED).map((r) => r.id);
    const plan2 = planAttempt(contract, after.description, 2, verifiedIds);
    after = runAgent(after, plan2);

    const results = evaluateCriteria(contract.criteria, before, after);
    const remaining = findDamage(before, after, { descriptionAuthors: ['app'], agentIds: ['app'] });
    const receipt = buildReceipt({ job: { issueKey: 'DEMO-1', jobId: 'j1', attempt: 2 }, results, damage: remaining, claim: parseClaim(plan2.claim, contract.criteria), checkedAt: 'now' });

    expect(receipt.counts).toMatchObject({ verified: 3, notDone: 0, damage: 0 });
    expect(receipt.verdict).toBe(VERDICT.VERIFIED);
    expect(gateDecision(receipt).allow).toBe(true);
    expect(after.descriptionText).toMatch(/Release 4.2 adds retries/);
  });

  it('is honest about criteria it cannot check', () => {
    const t2 = demoTickets()[1];
    const b = stateOf(t2.description);
    const c = readContract(t2.description);
    const results = evaluateCriteria(c.criteria, b, b);
    expect(results.filter((r) => r.result === RESULT.CANT_VERIFY)).toHaveLength(1);
  });
});

describe('gate and tally', () => {
  it('allows the transition when a person overrides', () => {
    const receipt = { verdict: VERDICT.FAILED, counts: { notDone: 1, damage: 0 }, override: { by: 'u1', reason: 'Accepted risk' } };
    expect(gateDecision(receipt).allow).toBe(true);
  });

  it('counts a job once and tracks verified outcomes', () => {
    let tally = updateTally({}, { verdict: VERDICT.FAILED }, null);
    expect(tally).toEqual({ jobs: 1, verified: 0, failed: 1 });
    tally = updateTally(tally, { verdict: VERDICT.VERIFIED }, VERDICT.FAILED);
    expect(tally).toEqual({ jobs: 1, verified: 1, failed: 0 });
  });

  it('does not blame the agent for edits made only by people', () => {
    const t = demoTickets()[0];
    const b = stateOf(t.description);
    const a = runAgent(b, { ops: [], sabotage: { index: 0, text: 'Edited by a person' } });
    const damage = findDamage(b, a, { descriptionAuthors: ['person-1'], agentIds: ['agent-1'] });
    expect(damage[0].byAgent).toBe(false);
  });
});

describe('link criteria', () => {
  it('finds a link the agent wrote into the description, and sends an unnamed link to a person (third review)', async () => {
    const { evaluateCriteria, RESULT } = await import('../../src/backend/core/checks.js');
    const base = { descriptionText: '', headings: [], labels: [], attachments: [], linkCount: 0, comments: [], descriptionLinks: ['https://old.example'] };
    const crit = [{ id: 'c1', text: 'Link the runbook page', check: { type: 'link' } }];
    const after = { ...base, descriptionLinks: ['https://old.example', 'https://wiki.example/runbook'] };
    const [r] = evaluateCriteria(crit, base, after);
    expect(r.result).toBe(RESULT.CANT_VERIFY);
    expect(r.evidence).toMatch(/Link added in the description: https:\/\/wiki.example\/runbook/);
    expect(evaluateCriteria(crit, base, base)[0].result).toBe(RESULT.NOT_DONE);
  });

  it('finds links in Atlassian document format', async () => {
    const { linkUrls } = await import('../../src/backend/core/adf.js');
    const doc = { type: 'doc', content: [{ type: 'paragraph', content: [
      { type: 'text', text: 'Runbook', marks: [{ type: 'link', attrs: { href: 'https://wiki.example/runbook' } }] },
      { type: 'inlineCard', attrs: { url: 'https://wiki.example/card' } },
    ] }] };
    expect(linkUrls(doc)).toEqual(['https://wiki.example/runbook', 'https://wiki.example/card']);
  });
});
