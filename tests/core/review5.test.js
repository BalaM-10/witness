/**
 * Holes found in the fifth outside review (Dec 12). Each test is a case a
 * reviewer reproduced: before the fix, each one passed work that was not done
 * or let Done through without a check.
 */
import { describe, it, expect } from 'vitest';
import { inferCheck, textOutsideCriteria } from '../../src/backend/core/contract.js';
import { evaluateCriteria, RESULT, emptySectionReason } from '../../src/backend/core/checks.js';
import { gateDecision, applyConfirmations, basisOf, fingerprintOf, fingerprintChanges, hashText } from '../../src/backend/core/receipt.js';
import { validateDone } from '../../src/backend/handlers/validator.js';
import { heading, paragraph, docFromBlocks, docText } from '../../src/backend/core/adf.js';

const state = (text, extra = {}) => {
  const doc = docFromBlocks([paragraph(text)]);
  return { descriptionText: docText(doc), bodyText: textOutsideCriteria(doc), headings: [], sections: [], labels: [], priority: null, status: null, attachments: [], linkCount: 0, links: [], comments: [], ...extra };
};
const run = (text, before, after) => evaluateCriteria([{ id: 'c1', text, check: inferCheck(text) }], before, after)[0];

describe('negative and conditional wording is not read backwards', () => {
  it('"do not add the label" means the label must be absent', () => {
    expect(run('Do not add the label hotfix', state('x'), state('x', { labels: ['hotfix'] })).result).toBe(RESULT.NOT_DONE);
    expect(run('Do not add the label hotfix', state('x'), state('x')).result).toBe(RESULT.VERIFIED);
  });

  it('"do not mention" fails when it is mentioned', () => {
    expect(run('Do not mention "Project Falcon"', state('x'), state('Project Falcon ships next week.')).result).toBe(RESULT.NOT_DONE);
    expect(run('Do not mention "Project Falcon"', state('x'), state('Ships next week.')).result).toBe(RESULT.VERIFIED);
  });

  it('negations and conditions it cannot read go to a person', () => {
    ['Status moved to In Review, not Done', 'The PR is not merged until QA signs off', 'Add the label billing only if billing is affected', 'Priority set to at least High']
      .forEach((t) => expect(inferCheck(t).type).toBe('unknown'));
  });
});

describe('words match whole words', () => {
  it('"risk" is not found in "brisk"', () => {
    expect(run('Mention "risk" in the description', state('x'), state('A brisk rollout.')).result).not.toBe(RESULT.VERIFIED);
    expect(run('Mention "risk" in the description', state('x'), state('The main risk is cache warmup.')).result).toBe(RESULT.VERIFIED);
  });
});

describe('padding does not hide a placeholder', () => {
  it('flags a deferral wrapped in filler', () => {
    expect(emptySectionReason('Steps will be added later. This section covers rollback.')).toBeTruthy();
    expect(emptySectionReason('Revert the deploy with the release tool, then confirm error rates return to baseline within ten minutes.')).toBeFalsy();
  });
});

describe('an unnamed file or link goes to a person', () => {
  it('any new attachment is not proof it is the right one', () => {
    const r = run('Attach a file', state('x'), state('x', { attachments: [{ id: '1', filename: 'notes.txt' }] }));
    expect(r.result).toBe(RESULT.CANT_VERIFY);
  });
});

describe('a person\'s answer covers the ticket they saw', () => {
  const result = { key: 'k', result: RESULT.CANT_VERIFY, evidence: 'Attached "a.txt".' };
  const answer = (basis) => ({ k: { ok: true, evidence: hashText(result.evidence), basis, by: 'u', at: 'now' } });

  it('holds while the ticket is unchanged and lapses after an edit', () => {
    const seen = basisOf(state('Runbook v1'));
    expect(applyConfirmations([result], answer(seen), (r) => r.key, seen)[0].result).toBe(RESULT.VERIFIED);
    const edited = basisOf(state('Runbook v2'));
    expect(applyConfirmations([result], answer(seen), (r) => r.key, edited)[0].result).toBe(RESULT.CANT_VERIFY);
  });
});

describe('the evidence a check used is part of its freshness', () => {
  it('a deleted agent comment makes the check out of date', () => {
    const crit = [{ check: { type: 'comment' } }];
    const then = fingerprintOf(state('x', { comments: [{ id: '9', authorId: 'a', text: 'Done', created: 'now' }] }), crit, { commentIds: ['9'] });
    const now = fingerprintOf(state('x'), crit, { commentIds: ['9'] });
    expect(fingerprintChanges(then, now)).toContain('comments');
  });

  it('a pull request reopened after the check makes it out of date', () => {
    const crit = [{ check: { type: 'pr_merged' } }];
    const then = fingerprintOf(state('x', { dev: { hasPr: true, hasMergedPr: true, hasOpenPr: false } }), crit);
    const now = fingerprintOf(state('x', { dev: { hasPr: true, hasMergedPr: true, hasOpenPr: true } }), crit);
    expect(fingerprintChanges(then, now)).toContain('dev');
  });
});

describe('the Done gate fails closed', () => {
  it('blocks when agent sessions cannot be read', () => {
    expect(gateDecision(null, { unreadable: true }).allow).toBe(false);
    expect(gateDecision({ verdict: 'verified', counts: {} }, { unreadable: true }).allow).toBe(false);
  });

  it('blocks an unchecked ticket whose history is too long to read', () => {
    expect(gateDecision(null, { incomplete: true }).allow).toBe(false);
    expect(gateDecision(null, {}).allow).toBe(true);
  });

  it('blocks when the ticket changed after a person allowed Done', () => {
    const receipt = { verdict: 'failed', counts: {}, override: { by: 'u' } };
    expect(gateDecision(receipt, {}).allow).toBe(true);
    expect(gateDecision(receipt, { changedAfterOverride: ['description'] }).allow).toBe(false);
  });

  it('blocks when Jira does not say which ticket', async () => {
    expect((await validateDone({})).result).toBe(false);
  });
});

describe('open-source scan follow-ups (Dec 13)', () => {
  it('a person\'s answer survives the ticket being re-ranked or moved to another sprint', () => {
    const before = state('Runbook v1', { fields: { rank: '0|i0001:', sprint: 'Sprint 4', 'story points': '3' } });
    const ranked = state('Runbook v1', { fields: { rank: '0|i0009:', sprint: 'Sprint 5', 'story points': '3' } });
    const pointed = state('Runbook v1', { fields: { rank: '0|i0001:', sprint: 'Sprint 4', 'story points': '5' } });
    expect(basisOf(ranked)).toBe(basisOf(before));
    expect(basisOf(pointed)).not.toBe(basisOf(before));
  });

  it('a pasted wall of text is read quickly', async () => {
    const { suggestRule } = await import('../../src/backend/core/suggest.js');
    const t = Date.now();
    suggestRule('(((('.repeat(5000));
    inferCheck('set priority to '.repeat(2000));
    expect(Date.now() - t).toBeLessThan(200);
  });
});
