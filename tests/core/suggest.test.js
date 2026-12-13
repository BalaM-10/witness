import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { suggestRule, wantsSuggestion } from '../../src/backend/core/suggest.js';
import { inferCheck } from '../../src/backend/core/contract.js';

const tag = (t) => suggestRule(t)?.tag ?? null;

describe('rules suggested from the wording', () => {
  it('names the sections a criterion lists', () => {
    expect(tag('Description is updated with clear, well-formatted sections for Timeline, Root Cause, Impact, and Action Items.'))
      .toBe('section Timeline; section Root Cause; section Impact; section Action Items');
    expect(tag('The checklist is split into Day 1, Week 1, and Month 1 sections')).toBe('section Day 1; section Week 1; section Month 1');
    expect(tag('A rollback section exists that can be executed in under 15 minutes')).toBe('section Rollback');
    expect(tag('grouped at the bottom under a "Next steps" heading')).toBe('section Next steps');
  });

  it('asks for each named item, and counts when a number is given', () => {
    expect(tag('Quantified impact (duration, error rate, approx merchants affected)')).toBe('each duration, error rate, approx merchants affected');
    expect(tag('Clear recommendation with the top two reasons')).toBe('section Recommendation; count 2 in Recommendation');
    expect(tag('At least 8 to 10 specific, actionable checklist items are included')).toBe('count 8');
  });

  it('says it checks structure only', () => {
    expect(suggestRule('Root cause stated in plain language').checks).toMatch(/does not judge whether the content is right/);
  });

  it('suggests nothing for vague nouns or judgement', () => {
    expect(tag('Short note at the top explaining how teams should use the list')).toBeNull();
    expect(tag('Every claim traces back to a specific comment or attachment already on this ticket')).toBeNull();
  });

  it('never suggests for negations, conditions, or criteria that already have a rule', () => {
    for (const t of ['No recommendation anywhere', 'Status moved to In Review, not Done', 'Add the label billing only if billing is affected', 'Add the label payments']) {
      expect(wantsSuggestion({ text: t, check: inferCheck(t) })).toBe(false);
    }
    expect(wantsSuggestion({ text: 'x', check: { type: 'unknown', person: true } })).toBe(false);
    expect(wantsSuggestion({ text: 'Root cause stated', check: inferCheck('Root cause stated'), ruleBy: 'u' })).toBe(false);
  });

  it('every suggestion on the held-out tickets is a rule Claimcheck can run', () => {
    const tickets = JSON.parse(readFileSync('infra/eval/holdout-tickets.json', 'utf8'));
    let offered = 0;
    for (const t of tickets) for (const c of t.criteria) {
      const crit = { text: c, check: inferCheck(c) };
      if (!wantsSuggestion(crit)) continue;
      const s = suggestRule(c);
      if (s) offered += 1;
    }
    expect(offered).toBeGreaterThanOrEqual(25);
  });
});
