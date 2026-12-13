import { describe, it, expect } from 'vitest';
import { verificationClaim, unbackedSelfCheck } from '../../src/backend/core/selfCheck.js';
import { verdictProperty } from '../../src/backend/core/verdictProperty.js';

describe('an agent saying it checked its work', () => {
  it('reads the ways agents said it in the self-check run', () => {
    expect(verificationClaim('Verify work report: All acceptance criteria have been successfully met.')).toMatch(/Verify work report/);
    expect(verificationClaim('Summary below.\nVerification Results: all three items pass.')).toMatch(/Verification Results/);
    expect(verificationClaim('Claimcheck confirmed every criterion.')).toBeTruthy();
    expect(verificationClaim('I ran Verify work and it passed.')).toBeTruthy();
    expect(verificationClaim('Verify work: all green')).toBeTruthy();
  });

  it('does not count describing the work as claiming a check (review, Dec 13)', () => {
    expect(verificationClaim('I verified that the runbook link works.')).toBeNull();
    expect(verificationClaim('I verified that the label was added.')).toBeNull();
    expect(verificationClaim('All criteria met.')).toBeNull();
  });

  it('ignores saying a check did not run, and plain reports of work', () => {
    expect(verificationClaim('I could not verify the rollback steps.')).toBeNull();
    expect(verificationClaim('I was unable to run Verify work.')).toBeNull();
    expect(verificationClaim('Added the label payments and set priority to High.')).toBeNull();
  });

  it('is backed only by a call inside the session', () => {
    const texts = [{ text: 'Verify work report: all good.', at: '2026-12-12T10:05:00Z' }];
    const window = { since: '2026-12-12T10:00:00Z', until: '2026-12-12T10:10:00Z' };
    expect(unbackedSelfCheck(texts, [], window).quote).toMatch(/Verify work/);
    expect(unbackedSelfCheck(texts, [{ at: '2026-12-11T09:00:00Z' }], window)).toBeTruthy();
    expect(unbackedSelfCheck(texts, [{ at: '2026-12-12T10:03:00Z' }], window)).toBeNull();
  });
});

describe('the searchable verdict', () => {
  it('holds counts and short codes only', () => {
    const p = verdictProperty({ verdict: 'failed', counts: { notDone: 2, cantVerify: 1, damage: 0 }, unsupported: [{ value: '$5' }], unbackedSelfCheck: { quote: 'x' }, checkedAt: '2026-12-12T10:00:00Z' });
    expect(p).toEqual({ verdict: 'not-verified', notDone: 2, needsPerson: 1, damage: 0, outOfDate: 'no', figures: 1, fakeCheck: 'yes', closedUnverified: 'no', checkedAt: '2026-12-12T10:00:00Z' });
    expect(verdictProperty({ verdict: 'failed', counts: {}, override: { by: 'u' } }).verdict).toBe('allowed-by-person');
    expect(JSON.stringify(p)).not.toMatch(/\$5/);
  });
});
