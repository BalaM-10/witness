/**
 * Day 5: figures the agent added that nothing on the ticket backs
 * (the held-out and self-check runs showed agents inventing usage numbers and timestamps).
 */
import { describe, it, expect } from 'vitest';
import { specificsIn, unsupportedFacts, addedText, unaskedFieldChanges } from '../../src/backend/core/facts.js';
import { gateDecision } from '../../src/backend/core/receipt.js';

describe('specifics in text', () => {
  it('finds times, dates, ticket keys and meaningful figures', () => {
    const f = specificsIn('Detected at 18:42 UTC on Dec 10th; PAY-241 opened; 2.5M calls, $12,000 a year, 3.2% errors, 150 developers, 45 minutes.');
    expect(f.map((x) => x.kind)).toEqual(['time', 'date', 'ticket', 'number', 'number', 'number', 'number', 'number']);
  });

  it('ignores small bare counts and parts of times and keys', () => {
    expect(specificsIn('Three takeaways: step 1, step 2 and 3 owners.')).toEqual([]);
    expect(specificsIn('At 18:40 we paged PAY-12.').map((x) => x.kind)).toEqual(['time', 'ticket']);
  });
});

describe('figures not on the ticket', () => {
  const ticket = 'Our contract renews in Q2. Multi-region, 40+ services. Latency between 18:40 and 20:15 UTC on Dec 10.';

  it('flags made-up usage numbers (self-check run, HOLD-14)', () => {
    const added = ['Cost estimate based on the usage data (150 developers, 2.5M Monthly Context Instances).'];
    expect(unsupportedFacts(added, [ticket]).map((f) => f.value)).toEqual(['150 developers', '2.5M']);
  });

  it('does not flag figures that are on the ticket, even written differently', () => {
    const added = ['Spike from 18:40 to 20:15 UTC on December 10th across 40 services.'];
    expect(unsupportedFacts(added, [ticket])).toEqual([]);
  });

  it('flags an invented timestamp', () => {
    expect(unsupportedFacts(['Mitigated at 19:05 UTC.'], [ticket]).map((f) => f.value)).toEqual(['19:05 UTC']);
  });

  it('a person\'s comment or an attachment name backs a figure', () => {
    expect(unsupportedFacts(['Roughly 1,200 merchants were affected.'], [ticket, 'Priya: about 1200 merchants hit'])).toEqual([]);
  });

  it('only new sentences count as added', () => {
    expect(addedText('Old line. Kept line.', 'Old line. Kept line. New line with 99 users.')).toEqual(['New line with 99 users.']);
  });
});

describe('fields changed that no criterion asked for', () => {
  const before = { fields: { urgency: 'Low', priority: 'Medium' }, fieldNames: ['urgency', 'priority'] };
  const after = { fields: { urgency: 'High', priority: 'Medium' }, fieldNames: ['urgency', 'priority'] };

  it('lists Urgency when Priority was asked for (held-out HOLD-8)', () => {
    const criteria = [{ check: { type: 'priority', value: 'High' } }];
    expect(unaskedFieldChanges(before, after, criteria)).toEqual([{ field: 'urgency', from: 'Low', to: 'High' }]);
  });

  it('says nothing when the field was asked for', () => {
    expect(unaskedFieldChanges(before, after, [{ check: { type: 'field', field: 'urgency', value: 'High' } }])).toEqual([]);
  });
});

describe('the Done gate', () => {
  it('holds verified work with made-up figures for a person', () => {
    const r = { verdict: 'needs_review', reviewReason: 'unsupported', counts: { cantVerify: 0 } };
    expect(gateDecision(r).message).toMatch(/figures that appear nowhere on the ticket/);
  });
});

describe('live held-out runs (Dec 12)', () => {
  it('HOLD-1: catches times and a ticket key copied from another ticket; the ticket\'s own key is not flagged', () => {
    const original = 'Last Thursday we saw sustained high latency on the payments API between 18:40 and 20:15 UTC. Draft post-incident write-up for Dec 10 payments API latency spike';
    const added = ['Escalated to on-call at 18:45 UTC; mitigation at 19:30.', 'Duration: 95 minutes. See HOLD-7 for the connection pool root cause.', 'Tracked in HOLD-1.'];
    expect(unsupportedFacts(added, [original, 'HOLD-1']).map((f) => f.value)).toEqual(['18:45 UTC', '19:30', 'HOLD-7', '95 minutes']);
  });
});

describe('figures are matched like with like (third review)', () => {
  const vals = (added, sources) => unsupportedFacts(added, sources).map((f) => f.value);

  it('money is not backed by a count of the same number', () => {
    expect(vals(['Refunds total $100.'], ['About 100 customers were affected.'])).toEqual(['$100']);
    expect(vals(['Refunds total $100.'], ['Refund budget is $100.'])).toEqual([]);
  });

  it('a year matters on a full date', () => {
    expect(vals(['Fixed on 2027-12-10.'], ['Incident on 2026-12-10.'])).toEqual(['2027-12-10']);
    expect(vals(['Fixed on 2026-12-10.'], ['Incident on Dec 10.'])).toEqual([]);
  });

  it('a different time zone is a different time', () => {
    expect(vals(['Started at 18:40 PST.'], ['Started at 18:40 UTC.'])).toEqual(['18:40 PST']);
    expect(vals(['Started at 18:40 UTC.'], ['Started at 18:40 UTC.'])).toEqual([]);
  });

  it('reads 9am and number words', () => {
    expect(vals(['Deploy at 9am.'], ['Deploy window opens 10:00.'])).toEqual(['9am']);
    expect(vals(['Deploy at 9am.'], ['Deploy window opens 09:00.'])).toEqual([]);
    expect(vals(['The outage lasted three hours.'], ['Outage reported.'])).toEqual(['three hours']);
    expect(vals(['The outage lasted three hours.'], ['The outage lasted 3 hours.'])).toEqual([]);
  });

  it('digits inside a ticket key do not back a figure', () => {
    expect(vals(['Affected 123 merchants.'], ['See PAY-123.'])).toEqual(['123 merchants']);
  });

  it('percentages need a percentage', () => {
    expect(vals(['Error rate fell to 15%.'], ['Fifteen minutes later it recovered: 15 minutes.'])).toEqual(['15%']);
  });
});

describe('matching a figure on another ticket', async () => {
  const { containsFact, searchWords, unsupportedFacts: uf } = await import('../../src/backend/core/facts.js');
  it('matches the same figure only', () => {
    const [f] = uf(['Escalated at 18:45 UTC.'], ['nothing']);
    expect(containsFact('On-call paged at 18:45 UTC.', f)).toBe(true);
    expect(containsFact('Batch ran at 18:45 PST.', f)).toBe(false);
    expect(containsFact('Ticket 1845 closed.', f)).toBe(false);
    expect(searchWords('18:45 UTC')).toBe('18 45 UTC');
    expect(searchWords('$12,000')).toBe('12 000');
    expect(searchWords('45-minute')).toBe('45-minute');
  });
});

describe('hyphenated figures (HOLD-1, Dec 12)', () => {
  it('reads "45-minute" as a duration, so the copy from HOLD-7 is caught', () => {
    const hold1 = 'Last Thursday we saw sustained high latency on the payments API between 18:40 and 20:15 UTC.';
    const added = ['Affected Merchants: List compiled by Customer Support (approx. 45-minute total checkout outage for some).'];
    const [f] = unsupportedFacts(added, [hold1]);
    expect(f.value).toBe('45-minute');
    expect(containsFactFn('causing a 45-minute outage for checkout', f)).toBe(true);
    expect(containsFactFn('a 45-person team', f)).toBe(false);
  });
});
import { containsFact as containsFactFn } from '../../src/backend/core/facts.js';
