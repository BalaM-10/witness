import { describe, it, expect } from 'vitest';
import { readContract } from '../../src/backend/core/contract.js';
import { assessContract, coverageLine, QUALITY } from '../../src/backend/core/quality.js';
import { receiptSummary } from '../../src/backend/core/summary.js';
import { demoTickets } from '../../src/backend/core/demoTickets.js';
import { heading, bulletList, docFromBlocks } from '../../src/backend/core/adf.js';

const contractOf = (items) => readContract(docFromBlocks([heading(3, 'Acceptance criteria'), bulletList(items)]));

describe('criteria quality', () => {
  it('rates fully checkable criteria as strong', () => {
    const q = assessContract(readContract(demoTickets()[0].description));
    expect(q.level).toBe(QUALITY.STRONG);
    expect(q.message).toBe('Claimcheck can check 3 of 3 criteria automatically.');
    expect(q.warnings).toHaveLength(0);
  });

  it('flags the one vague criterion but stays ok when most can be checked', () => {
    const q = assessContract(readContract(demoTickets()[1].description));
    expect(q.level).toBe(QUALITY.OK);
    expect(q.needsPerson).toBe(1);
    expect(q.warnings[0].reason).toMatch(/no rule for this/);
  });

  it('flags a vague word like "clear"', () => {
    const q = assessContract(contractOf(['Make sure the root cause is clear for the support team', 'Add the label "a"', 'Add the label "b"']));
    expect(q.warnings[0].reason).toMatch(/"clear" can't be measured/);
  });

  it('rates mostly vague criteria as weak', () => {
    const q = assessContract(contractOf(['Make the code clean', 'Error handling works well', 'Add the label "api"']));
    expect(q.level).toBe(QUALITY.WEAK);
    expect(q.message).toMatch(/too vague for a green receipt/);
  });

  it('handles tickets with no criteria', () => {
    expect(assessContract(readContract(docFromBlocks([]))).level).toBe(QUALITY.NONE);
    expect(assessContract(undefined).level).toBe(QUALITY.NONE);
  });
});

describe('coverage line', () => {
  it('says how much was checked automatically', () => {
    expect(coverageLine({ total: 4, cantVerify: 1 })).toBe('Checked automatically: 3 of 4, 1 needs a person.');
    expect(coverageLine({ total: 3, cantVerify: 0 })).toBe('Checked automatically: 3 of 3.');
    expect(coverageLine({ total: 0, cantVerify: 0 })).toBe('No acceptance criteria to check.');
  });

  it('appears in the plain-text receipt with a warning for weak criteria', () => {
    const receipt = {
      issueKey: 'KAN-1',
      verdict: 'needs_review',
      counts: { verified: 1, notDone: 0, cantVerify: 2, damage: 0, total: 3 },
      criteria: [],
      damage: [],
      quality: { level: QUALITY.WEAK, message: 'Claimcheck can check 1 of 3 criteria automatically. The criteria are too vague.' },
    };
    const text = receiptSummary(receipt);
    expect(text).toContain('Checked automatically: 1 of 3, 2 need a person.');
    expect(text).toContain('Warning: Claimcheck can check 1 of 3');
  });
});
