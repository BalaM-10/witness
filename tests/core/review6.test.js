import { describe, it, expect } from 'vitest';
import { inferCheck } from '../../src/backend/core/contract.js';
import { evaluateCriteria, emptySectionReason } from '../../src/backend/core/checks.js';
import { suggestRule, wantsSuggestion, isBehaviour, weakRule } from '../../src/backend/core/suggest.js';
import { specificsIn } from '../../src/backend/core/facts.js';

const state = (sections) => ({
  headings: sections.map((s) => s.heading),
  sections,
  labels: [],
  fields: {},
  descriptionText: sections.map((s) => `${s.heading}\n${s.text || ''}`).join('\n'),
  bodyItems: sections.reduce((n, s) => n + (s.items || 0), 0),
});

describe('fourth review: wording that turns a criterion around goes to a person', () => {
  const backwards = [
    'Avoid adding the label wip',
    'Exclude the label wip',
    'Skip the wip label',
    'Leave out the wip label',
    'Stop using the wip label',
    'Omit the "Legacy" section',
    'The "Old notes" section is gone',
    'Set priority to High if revenue impact exceeds $10k, otherwise Medium',
    'Move to In Review once QA signs off',
    'Priority set to High or Critical',
    'Status moved to In Review or Done',
  ];
  for (const text of backwards) {
    it(`"${text}"`, () => expect(inferCheck(text).type).toBe('unknown'));
  }

  it('plain wording is still read', () => {
    expect(inferCheck('Add the label wip')).toEqual({ type: 'label', value: 'wip' });
    expect(inferCheck('Set priority to High')).toEqual({ type: 'priority', value: 'High' });
    expect(inferCheck('Remove the "Legacy" section')).toEqual({ type: 'section_absent', value: 'Legacy' });
    expect(inferCheck('Do not add the wip label')).toEqual({ type: 'label_absent', value: 'wip' });
  });
});

describe('fourth review: placeholder text is not content', () => {
  for (const text of ['TBC', 'N/A for this change.', 'See above.', 'WIP', '[Your text]', 'x']) {
    it(`"${text}"`, () => expect(emptySectionReason(text)).toMatch(/placeholder/));
  }
  it('real text still counts', () => {
    expect(emptySectionReason('Roll back by redeploying v2.3 and clearing the cache.')).toBeNull();
    expect(emptySectionReason('Use UTF-8 everywhere.')).toBeNull();
  });
});

describe('fourth review: a count reads the right section', () => {
  const count = (tag, sections) => evaluateCriteria([{ id: 1, text: tag, check: inferCheck(`[check: ${tag}]`) }], state([]), state(sections))[0].result;
  it('"Recommendations we rejected" is not the Recommendation section', () => {
    expect(count('count 2 in Recommendation', [{ heading: 'Recommendations we rejected', text: 'a b c', items: 3 }])).toBe('not_done');
    expect(count('count 2 in Recommendation', [{ heading: 'Recommendations we rejected', text: 'a b c', items: 3 }, { heading: 'Recommendation', text: 'a', items: 1 }])).toBe('not_done');
    expect(count('count 2 in Recommendation', [{ heading: 'Recommendation', text: 'a b', items: 2 }])).toBe('verified');
  });
  it('"Test plan" is not the Rollback plan', () => {
    expect(count('count 3 in Rollback plan', [{ heading: 'Test plan', text: 'a b c', items: 3 }])).toBe('not_done');
  });
  it('a heading with one extra plain word still counts', () => {
    expect(count('count 2 in Rollback plan', [{ heading: 'Rollback plan steps', text: 'a b', items: 2 }])).toBe('verified');
  });
});

describe('fourth review: no structure rules for product behaviour', () => {
  for (const text of ['User can reset password via email', 'API returns 404 for unknown ids', 'Checkout page loads in under 2 seconds']) {
    it(`"${text}"`, () => {
      expect(isBehaviour(text)).toBe(true);
      expect(suggestRule(text)).toBeNull();
      expect(wantsSuggestion({ text, raw: text, check: { type: 'unknown' } })).toBe(false);
      expect(wantsSuggestion({ text, raw: text, check: { type: 'unknown' } }, { rule: { type: 'pr_merged' } })).toBe(true);
    });
  }
  it('ticket-writing criteria still get suggestions', () => {
    expect(suggestRule('Clear recommendation with the top two reasons')?.tag).toBe('section Recommendation; count 2 in Recommendation');
    expect(isBehaviour('Root cause stated in plain language')).toBe(false);
  });
  it('weak rules are refused', () => {
    expect(weakRule({ type: 'mentions', value: 'the' })).toBeTruthy();
    expect(weakRule({ type: 'section', value: 'x' })).toBeTruthy();
    expect(weakRule({ type: 'mentions', value: 'rollback' })).toBeNull();
  });
});

describe('fourth review: names of standards are not figures', () => {
  it('UTF-8, SHA-256, HTTP-500, GPT-4, ISO-8601 are neither tickets nor numbers', () => {
    expect(specificsIn('Use UTF-8 and SHA-256; HTTP-500 from GPT-4; dates in ISO-8601.')).toEqual([]);
  });
  it('real ticket keys and figures are still found', () => {
    expect(specificsIn('Copied from HOLD-7: 45 minutes, $12,000.').map((f) => f.key)).toEqual(['kHOLD-7', 'n45|time', 'n12000|money']);
  });
  it('"Forty-five merchants" is 45, not 5', () => {
    expect(specificsIn('Forty-five merchants were affected.').map((f) => f.key)).toEqual(['n45|count']);
  });
});
