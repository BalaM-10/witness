/**
 * Day 2 rules: any Jira field by name, "don't change", counts, "each of",
 * and rules a person sets for a criterion.
 */
import { describe, it, expect } from 'vitest';
import { inferCheck, tagCheck, applyRuleEdits, criterionKey, readContract } from '../../src/backend/core/contract.js';
import { evaluateCriteria, RESULT } from '../../src/backend/core/checks.js';
import { fieldMap, valueMatches, findField, readDate } from '../../src/backend/core/fields.js';
import { describeCheck, tagFor } from '../../src/backend/core/describe.js';
import { assessContract } from '../../src/backend/core/quality.js';
import { fingerprintOf, fingerprintChanges } from '../../src/backend/core/receipt.js';
import { heading, paragraph, bulletList, docFromBlocks } from '../../src/backend/core/adf.js';

const issue = (fields, names) => ({ fields, names });
const st = (fm, extra = {}) => ({ labels: [], priority: null, status: null, attachments: [], links: [], comments: [], sections: [], bodyText: '', descriptionText: '', fields: fm.values, fieldNames: fm.names, ...extra });
const one = (text) => ({ id: 'c1', text, check: inferCheck(text) });

describe('any Jira field by name', () => {
  const before = fieldMap(issue({ duedate: null, customfield_10016: null, assignee: null, fixVersions: [] }, { duedate: 'Due date', customfield_10016: 'Story point estimate', assignee: 'Assignee', fixVersions: 'Fix versions' }));
  const after = fieldMap(issue({ duedate: '2026-12-20', customfield_10016: 5, assignee: { displayName: 'Priya Shah' }, fixVersions: [{ name: '2.4' }, { name: '2.5' }] }, { duedate: 'Due date', customfield_10016: 'Story point estimate', assignee: 'Assignee', fixVersions: 'Fix versions' }));

  it('reads values and names', () => {
    expect(after.values['story point estimate']).toBe('5');
    expect(after.values['fix versions']).toBe('2.4, 2.5');
    expect(before.names).toContain('due date');
    expect(findField(after.names, 'story points')).toBe('story point estimate');
    expect(findField(after.names, 'fix version')).toBe('fix versions');
  });

  it('matches dates, numbers, names and list items', () => {
    expect(readDate('Dec 20')).toEqual({ y: undefined, m: 12, d: 20 });
    expect(valueMatches('2026-12-20', 'December 20, 2026')).toBe(true);
    expect(valueMatches('2026-12-20', 'Dec 21')).toBe(false);
    expect(valueMatches('5', '5.0')).toBe(true);
    expect(valueMatches('Priya Shah', 'Priya')).toBe(true);
    expect(valueMatches('2.4, 2.5', '2.5')).toBe(true);
    expect(valueMatches('', 'x')).toBe(false);
  });

  it('verifies when set and is not done otherwise', () => {
    const checks = ['Set the due date to Dec 20', 'Story points set to 5', 'Assign it to Priya', 'Fix version is 2.5'].map(one);
    expect(evaluateCriteria(checks, st(before), st(after)).map((r) => r.result)).toEqual(Array(4).fill(RESULT.VERIFIED));
    expect(evaluateCriteria(checks, st(before), st(before)).map((r) => r.result)).toEqual(Array(4).fill(RESULT.NOT_DONE));
  });

  it("can't verify a field the ticket doesn't have", () => {
    expect(evaluateCriteria([one('Set "Customer impact" to High')], st(before), st(after))[0].result).toBe(RESULT.CANT_VERIFY);
  });
});

describe("don't change", () => {
  it('reads the wording', () => {
    expect(inferCheck('Do not change the priority')).toEqual({ type: 'unchanged', field: 'priority' });
    expect(inferCheck('Keep the labels as they are')).toEqual({ type: 'unchanged', field: 'labels' });
    expect(inferCheck('The assignee stays unchanged')).toEqual({ type: 'unchanged', field: 'assignee' });
  });

  it('is not done when the field changed', () => {
    const c = one("Don't change the priority");
    const s = (p) => st({ values: {}, names: [] }, { priority: p });
    expect(evaluateCriteria([c], s('Low'), s('Low'))[0].result).toBe(RESULT.VERIFIED);
    const [r] = evaluateCriteria([c], s('Low'), s('High'));
    expect(r.result).toBe(RESULT.NOT_DONE);
    expect(r.evidence).toMatch(/from "Low" to "High"/);
  });
});

describe('counts and "each of" prove shape, so they never turn green alone', () => {
  const sections = (n) => [{ heading: 'Risks', text: 'x', items: n }];

  it('too few items is not done; enough goes to a person', () => {
    const c = one('List at least 3 risks');
    expect(c.check).toMatchObject({ type: 'count', min: 3 });
    expect(evaluateCriteria([c], st({ values: {}, names: [] }), st({ values: {}, names: [] }, { sections: sections(2) }))[0].result).toBe(RESULT.NOT_DONE);
    expect(evaluateCriteria([c], st({ values: {}, names: [] }), st({ values: {}, names: [] }, { sections: sections(3) }))[0].result).toBe(RESULT.CANT_VERIFY);
  });

  it('without a matching section only new items count', () => {
    const c = one('Add at least two steps');
    const s = (n) => st({ values: {}, names: [] }, { bodyItems: n });
    expect(evaluateCriteria([c], s(4), s(5))[0].result).toBe(RESULT.NOT_DONE);
    expect(evaluateCriteria([c], s(4), s(6))[0].result).toBe(RESULT.CANT_VERIFY);
  });

  it('a count a person wrote as a rule can verify', () => {
    const c = { id: 'c1', text: 'x', check: tagCheck('count 3 in Risks') };
    expect(evaluateCriteria([c], st({ values: {}, names: [] }), st({ values: {}, names: [] }, { sections: sections(3) }))[0].result).toBe(RESULT.VERIFIED);
  });

  it('each name must appear', () => {
    const c = one('Pros and cons for each of Jest, Vitest and Mocha');
    expect(c.check).toEqual({ type: 'mentions_all', values: ['Jest', 'Vitest', 'Mocha'] });
    expect(evaluateCriteria([c], st({ values: {}, names: [] }), st({ values: {}, names: [] }, { bodyText: 'Jest is fast. Vitest too.' }))[0].result).toBe(RESULT.NOT_DONE);
    expect(evaluateCriteria([c], st({ values: {}, names: [] }), st({ values: {}, names: [] }, { bodyText: 'Jest, Vitest, Mocha compared.' }))[0].result).toBe(RESULT.CANT_VERIFY);
  });
});

describe('a person sets the rule', () => {
  const doc = docFromBlocks([paragraph('x'), heading(3, 'Acceptance criteria'), bulletList(['Tag it for the payments team', 'Summarize the risks'])]);

  it('replaces the reading for that criterion only, and records who', () => {
    const contract = readContract(doc);
    expect(contract.criteria[0].check.type).toBe('unknown');
    const edited = applyRuleEdits(contract, { [criterionKey(contract.criteria[0])]: { tag: 'label payments', by: 'p1', at: 't' } });
    expect(edited.criteria[0].check).toEqual({ type: 'label', value: 'payments' });
    expect(edited.criteria[0].ruleBy).toBe('p1');
    expect(edited.criteria[1].check.type).toBe('unknown');
  });

  it('several rules joined with ";" must all pass', () => {
    expect(tagCheck('label a ; priority High')).toEqual({ type: 'all', parts: [{ type: 'label', value: 'a' }, { type: 'priority', value: 'High' }] });
    expect(tagCheck('field Due date = Dec 20')).toEqual({ type: 'field', field: 'due date', value: 'Dec 20' });
    expect(tagCheck('link KAN-12')).toEqual({ type: 'issue_link', value: 'KAN-12' });
  });

  it('every rule reads back as plain words and as the same tag', () => {
    ['label a', 'no-label b', 'priority High', 'section Rollback plan', 'field due date = Dec 20', 'unchanged assignee', 'count 3 in Risks', 'each A, B', 'link KAN-1', 'pr', 'build']
      .forEach((t) => {
        const check = tagCheck(t);
        expect(describeCheck(check)).not.toMatch(/No rule/);
        expect(tagCheck(tagFor(check))).toEqual(check);
      });
  });
});

describe('coverage and the Done gate', () => {
  it('counts partly-checkable criteria apart', () => {
    const q = assessContract({ criteria: [one('Add the label payments'), one('List at least 3 risks'), one('Summarize the risks')] });
    expect(q).toMatchObject({ checkable: 1, partly: 1, total: 3, percent: 33 });
  });

  it('a field a criterion named that changed after Verified is caught; old receipts still work', () => {
    const criteria = [one('Set the due date to Dec 20')];
    const s = (d) => ({ labels: [], links: [], attachments: [], descriptionText: '', fields: { 'due date': d }, fieldNames: ['due date'] });
    const then = fingerprintOf(s('2026-12-20'), criteria);
    expect(fingerprintChanges(then, fingerprintOf(s('2026-12-21'), criteria))).toEqual(['fields']);
    const old = { ...then }; delete old.fields;
    expect(fingerprintChanges(old, fingerprintOf(s('2026-12-21'), criteria))).toEqual([]);
  });
});

describe('a person answers a criterion the rules could not decide (Day 3)', async () => {
  const { applyConfirmations, hashText, verdictFor } = await import('../../src/backend/core/receipt.js');
  const { coverageLine } = await import('../../src/backend/core/quality.js');
  const row = { id: 'c1', text: 'Summarize the risks', result: RESULT.CANT_VERIFY, evidence: 'No reliable automatic check.' };
  const keyOf = () => 'k1';

  it('turns the answer into the result, with who answered', () => {
    const [yes] = applyConfirmations([row], { k1: { ok: true, by: 'p1', at: 't', evidence: hashText(row.evidence), basis: 'b1' } }, keyOf, 'b1');
    expect(yes).toMatchObject({ result: RESULT.VERIFIED, confirmedBy: 'p1', confirmedOk: true });
    const [no] = applyConfirmations([row], { k1: { ok: false, by: 'p1', at: 't', evidence: hashText(row.evidence), basis: 'b1' } }, keyOf, 'b1');
    expect(no.result).toBe(RESULT.NOT_DONE);
  });

  it('drops the answer when the evidence changed since the person looked', () => {
    const [r] = applyConfirmations([{ ...row, evidence: 'Something new.' }], { k1: { ok: true, by: 'p1', evidence: hashText(row.evidence) } }, keyOf);
    expect(r.result).toBe(RESULT.CANT_VERIFY);
  });

  it('never overrides a rule result', () => {
    const ruled = { ...row, result: RESULT.NOT_DONE };
    expect(applyConfirmations([ruled], { k1: { ok: true, by: 'p1', evidence: hashText(row.evidence) } }, keyOf)[0].result).toBe(RESULT.NOT_DONE);
  });

  it('says how many were answered by a person', () => {
    expect(verdictFor({ total: 2, verified: 2, notDone: 0, cantVerify: 0, damage: 0 })).toBe('verified');
    expect(coverageLine({ total: 3, cantVerify: 1, byPerson: 1 })).toBe('Checked automatically: 1 of 3, 1 answered by a person, 1 needs a person.');
  });
});
