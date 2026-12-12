/**
 * Cases found in outside review: each one used to pass work that was not done,
 * or let unchecked work through the Done gate.
 */
import { describe, it, expect } from 'vitest';
import { readContract, textOutsideCriteria, inferCheck } from '../../src/backend/core/contract.js';
import { evaluateCriteria, RESULT } from '../../src/backend/core/checks.js';
import { parseClaim } from '../../src/backend/core/claim.js';
import { gateDecision, markStale, buildReceipt } from '../../src/backend/core/receipt.js';
import { heading, paragraph, bulletList, docFromBlocks, docText } from '../../src/backend/core/adf.js';

const doc = docFromBlocks([
  paragraph('Checkout timed out on Nov 28.'),
  heading(3, 'Acceptance criteria'),
  bulletList(['Mention "PagerDuty rotation" in the description', 'Attach "test-report.pdf"', 'Attach the screenshot']),
  heading(3, 'Notes'),
  paragraph('Owner: payments team.'),
]);
const base = (extra = {}) => ({ descriptionText: docText(doc), bodyText: textOutsideCriteria(doc), headings: [], labels: [], priority: null, status: null, attachments: [], linkCount: 0, links: [], comments: [], ...extra });

describe('mentions are not satisfied by the criterion itself', () => {
  const [mention] = readContract(doc).criteria;

  it('keeps the text around the criteria but drops the criteria', () => {
    expect(textOutsideCriteria(doc)).toMatch(/Checkout timed out/);
    expect(textOutsideCriteria(doc)).toMatch(/payments team/);
    expect(textOutsideCriteria(doc)).not.toMatch(/PagerDuty/);
  });

  it('is not done when the agent changed nothing', () => {
    expect(evaluateCriteria([mention], base(), base())[0].result).toBe(RESULT.NOT_DONE);
  });

  it('is not done when the agent only repeats it in its "done" message', () => {
    const after = base({ comments: [{ id: '1', authorId: 'agent', text: 'Done: mentioned PagerDuty rotation.', created: new Date().toISOString() }] });
    expect(evaluateCriteria([mention], base(), after, { agentIds: ['agent'] })[0].result).toBe(RESULT.NOT_DONE);
  });

  it('is verified when the agent writes it in the description', () => {
    const after = base({ bodyText: `${base().bodyText} Escalate via the PagerDuty rotation.` });
    expect(evaluateCriteria([mention], base(), after)[0].result).toBe(RESULT.VERIFIED);
  });
});

describe('attachments must match the file the criterion names', () => {
  const [, named, unnamed] = readContract(doc).criteria;

  it('reads the file name or type from the wording', () => {
    expect(named.check).toEqual({ type: 'attachment', value: 'test-report.pdf' });
    expect(inferCheck('Attach the logs as a .zip')).toEqual({ type: 'attachment', value: '.zip' });
    expect(unnamed.check).toEqual({ type: 'attachment', value: null });
  });

  it('rejects the wrong file and shows what was attached', () => {
    const after = base({ attachments: [{ id: '9', filename: 'cat.png' }] });
    const r = evaluateCriteria([named], base(), after)[0];
    expect(r.result).toBe(RESULT.NOT_DONE);
    expect(r.evidence).toMatch(/cat\.png/);
  });

  it('accepts the right file', () => {
    const after = base({ attachments: [{ id: '9', filename: 'test-report.pdf' }] });
    expect(evaluateCriteria([named], base(), after)[0].result).toBe(RESULT.VERIFIED);
  });

  it('names the file when the criterion does not say which one', () => {
    const after = base({ attachments: [{ id: '9', filename: 'cat.png' }] });
    expect(evaluateCriteria([unnamed], base(), after)[0].evidence).toMatch(/"cat\.png".*check it is the right one/);
  });
});

describe('links show what was linked', () => {
  const link = { id: 'c1', text: 'Link the runbook page', check: { type: 'link' } };
  it('shows the new link', () => {
    const after = base({ links: ['https://wiki.example.com/runbook'], linkCount: 1 });
    expect(evaluateCriteria([link], base(), after)[0].evidence).toMatch(/wiki\.example\.com\/runbook/);
  });
  it('does not treat every link as new on an old snapshot without a link list', () => {
    const before = base({ linkCount: 1 });
    delete before.links;
    const after = base({ links: ['https://wiki.example.com/runbook'], linkCount: 1 });
    expect(evaluateCriteria([link], before, after)[0].result).toBe(RESULT.NOT_DONE);
  });
});

describe('claims: an admitted gap is not a claim', () => {
  const criteria = [
    { id: 'c1', text: 'Add a "Release notes" section to the description', check: { type: 'section', value: 'Release notes' } },
    { id: 'c2', text: 'Set priority to High', check: { type: 'priority', value: 'High' } },
  ];
  it('"complete except priority, which failed" does not claim priority', () => {
    const claim = parseClaim('Work complete except priority, which failed.', criteria);
    expect(claim.claimedIds).toEqual(['c1']);
    expect(claim.admittedIds).toEqual(['c2']);
  });
  it('"all done" still claims everything', () => {
    expect(parseClaim('All done!', criteria).claimedIds).toEqual(['c1', 'c2']);
  });
  it('an honest agent is not accused of a false claim', () => {
    const job = { issueKey: 'K-1', jobId: 'j', contract: { criteria }, agent: { id: 'a' } };
    const results = [{ ...criteria[0], result: RESULT.VERIFIED }, { ...criteria[1], result: RESULT.NOT_DONE }];
    const receipt = buildReceipt({ job, results, damage: [], claim: parseClaim('Done, but I could not set the priority.', criteria), checkedAt: 'now' });
    expect(receipt.criteria[1].falseClaim).toBe(false);
    expect(receipt.criteria[1].admitted).toBe(true);
  });
});

describe('Done gate', () => {
  const receipt = (verdict, extra = {}) => ({ verdict, counts: { verified: 1, notDone: verdict === 'failed' ? 1 : 0, cantVerify: verdict === 'needs_review' ? 1 : 0, damage: 0, total: 2 }, ...extra });

  it('lets tickets no agent worked on through', () => {
    expect(gateDecision(null).allow).toBe(true);
  });
  it('only allows verified work, or a person\'s decision', () => {
    expect(gateDecision(receipt('verified')).allow).toBe(true);
    expect(gateDecision(receipt('failed')).allow).toBe(false);
    expect(gateDecision(receipt('needs_review')).allow).toBe(false);
    expect(gateDecision(receipt('working')).allow).toBe(false);
    expect(gateDecision(receipt('needs_review', { override: { by: 'p', reason: 'checked' } })).allow).toBe(true);
  });
  it('blocks a verified receipt once the ticket changed', () => {
    const stale = markStale(receipt('verified'), ['labels', 'status'], 'now');
    expect(stale.stale.fields).toEqual(['labels']);
    expect(gateDecision(stale).allow).toBe(false);
    expect(gateDecision(stale).message).toMatch(/changed after it was verified/);
  });
  it('ignores changes that do not affect the criteria', () => {
    expect(markStale(receipt('verified'), ['status', 'assignee'], 'now')).toBeNull();
    expect(markStale(receipt('failed'), ['labels'], 'now')).toBeNull();
  });
});

describe('status wording', () => {
  it('understands "Move to In Review" without a tag', () => {
    expect(inferCheck('Move to In Review')).toEqual({ type: 'status', value: 'In Review' });
    expect(inferCheck('Move the ticket to "Ready for QA"')).toEqual({ type: 'status', value: 'Ready for QA' });
    expect(inferCheck('Set status to Verify.')).toEqual({ type: 'status', value: 'Verify' });
  });
});
