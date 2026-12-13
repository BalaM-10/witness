import { describe, it, expect } from 'vitest';
import { inferCheck, needsDevInfo, readContract } from '../../src/backend/core/contract.js';
import { evaluateCriteria, RESULT } from '../../src/backend/core/checks.js';
import { heading, bulletList, docFromBlocks } from '../../src/backend/core/adf.js';

const base = { descriptionText: '', headings: [], labels: [], priority: null, status: null, attachments: [], linkCount: 0, comments: [] };
const run = (type, dev, beforeDev = null) => evaluateCriteria([{ id: 'c1', text: 'x', check: { type } }], { ...base, dev: beforeDev }, { ...base, dev })[0];

describe('pull request and build checks', () => {
  it('recognises the wording', () => {
    expect(inferCheck('The pull request is merged')).toEqual({ type: 'pr_merged' });
    expect(inferCheck('Merge the PR')).toEqual({ type: 'pr_merged' });
    expect(inferCheck('CI build is passing')).toEqual({ type: 'build_passing' });
    expect(inferCheck('Ship it [check: pr]')).toEqual({ type: 'pr_merged' });
    expect(inferCheck('Link the pull request')).toEqual({ type: 'link' });
  });

  it('only asks Jira for development info when a criterion needs it', () => {
    const doc = (items) => docFromBlocks([heading(3, 'Acceptance criteria'), bulletList(items)]);
    expect(needsDevInfo(readContract(doc(['The pull request is merged'])))).toBe(true);
    expect(needsDevInfo(readContract(doc(['Set priority to High'])))).toBe(false);
  });

  it('verifies a merged pull request and catches an open or declined one', () => {
    expect(run('pr_merged', { hasPr: true, hasOpenPr: false, hasMergedPr: true }).result).toBe(RESULT.VERIFIED);
    expect(run('pr_merged', { hasPr: true, hasOpenPr: false, hasMergedPr: false }).evidence).toMatch(/closed without being merged/);
    expect(run('pr_merged', { hasPr: true, hasOpenPr: false, hasMergedPr: null }).result).toBe(RESULT.CANT_VERIFY);
    expect(run('pr_merged', { hasPr: true, hasOpenPr: true }).evidence).toMatch(/still open/);
    expect(run('pr_merged', { hasPr: false, hasBuilds: true }).result).toBe(RESULT.NOT_DONE);
  });

  it('a PR merged before the agent started, or with no record of before, goes to a person (third review)', () => {
    const merged = { hasPr: true, hasOpenPr: false, hasMergedPr: true };
    expect(run('pr_merged', merged, merged).result).toBe(RESULT.CANT_VERIFY);
    expect(evaluateCriteria([{ id: 'c1', text: 'x', check: { type: 'pr_merged' } }], base, { ...base, dev: merged })[0].result).toBe(RESULT.CANT_VERIFY);
  });

  it('checks builds', () => {
    expect(run('build_passing', { hasBuilds: true, hasFailingBuild: false, hasPassingBuild: true }).result).toBe(RESULT.VERIFIED);
    expect(run('build_passing', { hasBuilds: true, hasFailingBuild: false, hasPassingBuild: false }).result).toBe(RESULT.NOT_DONE);
    expect(run('build_passing', { hasBuilds: true, hasFailingBuild: false, hasPassingBuild: null }).result).toBe(RESULT.CANT_VERIFY);
    expect(run('build_passing', { hasBuilds: true, hasFailingBuild: true }).evidence).toMatch(/failing/);
  });

  it("says it can't verify when Jira has no development info, instead of guessing", () => {
    const r = run('pr_merged', null);
    expect(r.result).toBe(RESULT.CANT_VERIFY);
    expect(r.evidence).toMatch(/Connect GitHub, Bitbucket or GitLab/);
  });
});
