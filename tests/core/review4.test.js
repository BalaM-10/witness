/**
 * Wrong greens found in the fourth outside review (Dec 12): each one passed
 * work that was not done.
 */
import { describe, it, expect } from 'vitest';
import { readContract, textOutsideCriteria, inferCheck, labelsToRemove } from '../../src/backend/core/contract.js';
import { evaluateCriteria, RESULT, emptySectionReason, saysNotDone } from '../../src/backend/core/checks.js';
import { gateDecision } from '../../src/backend/core/receipt.js';
import { isNewerSession } from '../../src/backend/handlers/validator.js';
import { heading, paragraph, bulletList, docFromBlocks, docText } from '../../src/backend/core/adf.js';

const now = () => new Date().toISOString();
const state = (doc, extra = {}) => ({ descriptionText: docText(doc), bodyText: textOutsideCriteria(doc), headings: [], sections: [], labels: [], priority: null, status: null, attachments: [], linkCount: 0, links: [], comments: [], ...extra });
const one = (text) => ({ id: 'c1', text, check: inferCheck(text) });

describe('an agent saying it did not do the work is not proof it did', () => {
  const doc = docFromBlocks([paragraph('Pager rota for checkout.'), heading(3, 'Acceptance criteria'), bulletList(['Mention "PagerDuty rotation" in the description'])]);
  const [mention] = readContract(doc).criteria;
  const comment = (text) => ({ id: '9', authorId: 'agent', text, created: now() });

  it('is not done when the only mention says it was left out', () => {
    const after = state(doc, { comments: [comment('I could not find any information about the PagerDuty rotation, so I left it out.')] });
    const [r] = evaluateCriteria([mention], state(doc), after, { agentIds: ['agent'] });
    expect(r.result).toBe(RESULT.NOT_DONE);
    expect(r.evidence).toMatch(/says it did not/);
  });

  it('still counts a plain mention in a comment', () => {
    const after = state(doc, { comments: [comment('Escalations go to the PagerDuty rotation for payments.')] });
    expect(evaluateCriteria([mention], state(doc), after, { agentIds: ['agent'] })[0].result).toBe(RESULT.VERIFIED);
  });

  it('reads the usual ways of saying it', () => {
    ["I couldn't find it", "I can't access the rota", 'Unable to locate the doc', 'No information was available', 'Please provide the rota'].forEach((t) => expect(saysNotDone(t)).toBe(true));
    ['Added the PagerDuty rotation', 'Rotation owner is Sam'].forEach((t) => expect(saysNotDone(t)).toBe(false));
  });
});

describe('removing a label means the label must be gone', () => {
  it('reads removal wording as "label absent"', () => {
    expect(inferCheck('Remove the label "stale"')).toEqual({ type: 'label_absent', value: 'stale' });
    expect(inferCheck('Remove the stale label from the ticket')).toEqual({ type: 'label_absent', value: 'stale' });
    expect(inferCheck('The "wip" label is removed')).toEqual({ type: 'label_absent', value: 'wip' });
    expect(inferCheck('Drop the labels stale and old')).toEqual({ type: 'all', parts: [{ type: 'label_absent', value: 'stale' }, { type: 'label_absent', value: 'old' }] });
  });

  it('keeps the rest of the criterion', () => {
    expect(inferCheck('Remove the label "stale" and add the label "ready"')).toEqual({ type: 'all', parts: [{ type: 'label_absent', value: 'stale' }, { type: 'label', value: 'ready' }] });
  });

  it('is not done while the label is still there, verified once it is gone', () => {
    const c = one('Remove the label "stale"');
    const doc = docFromBlocks([paragraph('x')]);
    expect(evaluateCriteria([c], state(doc, { labels: ['stale'] }), state(doc, { labels: ['stale'] }))[0].result).toBe(RESULT.NOT_DONE);
    expect(evaluateCriteria([c], state(doc, { labels: ['stale'] }), state(doc, { labels: [] }))[0].result).toBe(RESULT.VERIFIED);
  });

  it('a requested removal is not reported as damage', () => {
    expect(labelsToRemove([one('Remove the label "stale"')])).toEqual(['stale']);
  });

  it('adding a label is unchanged', () => {
    expect(inferCheck('Add the label "payments"')).toEqual({ type: 'label', value: 'payments' });
  });
});

describe('a section that promises content later is not content', () => {
  it('flags "will be documented once agreed" and similar', () => {
    ['Will be documented by the team once the approach is agreed.', 'Details to follow.', 'Pending review by the architects.', 'Not yet decided.', 'To be provided by ops.']
      .forEach((t) => expect(emptySectionReason(t)).not.toBeNull());
  });

  it('keeps real text that happens to use the words', () => {
    ['Roll back by redeploying v1.4; the on-call engineer confirms once the error rate is under 1%.', 'Pending payments are retried every 5 minutes for an hour.']
      .forEach((t) => expect(emptySectionReason(t)).toBeNull());
  });
});

describe('comments Claimcheck cannot tie to the agent', () => {
  const doc = docFromBlocks([paragraph('x')]);
  const c = one('Add a comment for the support team');
  const comment = (authorId, created) => ({ id: '5', authorId, text: 'Support: the fix ships Friday.', created });

  it('a read-only check with no known agent cannot verify a comment', () => {
    const [r] = evaluateCriteria([c], state(doc), state(doc, { comments: [comment('person', now())] }), { agentIds: null });
    expect(r.result).toBe(RESULT.CANT_VERIFY);
  });

  it('after a Start work session ends, a comment by the person is not the agent\'s', () => {
    const ended = new Date(Date.now() - 10 * 60 * 1000).toISOString();
    const ctx = { agentIds: ['agent', 'person'], since: new Date(Date.now() - 20 * 60 * 1000).toISOString(), until: ended };
    expect(evaluateCriteria([c], state(doc), state(doc, { comments: [comment('person', now())] }), ctx)[0].result).toBe(RESULT.NOT_DONE);
    const during = new Date(Date.now() - 15 * 60 * 1000).toISOString();
    expect(evaluateCriteria([c], state(doc), state(doc, { comments: [comment('person', during)] }), ctx)[0].result).toBe(RESULT.VERIFIED);
  });
});

describe('the Done gate sees an agent that started again', () => {
  const verified = { verdict: 'verified', agent: { sessionId: 's1' }, counts: {}, checkedAt: new Date(Date.now() - 60000).toISOString() };

  it('blocks when a newer session is running or unchecked, even with an override', () => {
    expect(isNewerSession({ sessionId: 's2', startedAt: Date.now() }, verified)).toBe(true);
    expect(isNewerSession({ sessionId: 's1', startedAt: Date.now() - 120000 }, verified)).toBe(false);
    expect(gateDecision(verified, { newSession: { running: true } }).allow).toBe(false);
    expect(gateDecision({ ...verified, override: { by: 'p' } }, { newSession: { running: false } }).message).toMatch(/again after it was checked/);
    expect(gateDecision(verified, {}).allow).toBe(true);
  });

  it('for a receipt without a session, only a session started after the check counts', () => {
    const own = { ...verified, agent: { id: 'a' } };
    expect(isNewerSession({ sessionId: 'x', startedAt: Date.now() }, own)).toBe(true);
    expect(isNewerSession({ sessionId: 'x', startedAt: Date.now() - 600000 }, own)).toBe(false);
  });
});
