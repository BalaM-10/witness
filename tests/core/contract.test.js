import { describe, it, expect } from 'vitest';
import { readContract, inferCheck } from '../../src/backend/core/contract.js';
import { heading, paragraph, bulletList, docFromBlocks } from '../../src/backend/core/adf.js';

describe('readContract', () => {
  it('reads criteria under an "Acceptance criteria" heading', () => {
    const doc = docFromBlocks([
      paragraph('Context text'),
      heading(3, 'Acceptance criteria'),
      bulletList(['Add the label "payments"', 'Set priority to High']),
      heading(3, 'Notes'),
      bulletList(['Not a criterion']),
    ]);
    const contract = readContract(doc);
    expect(contract.source).toBe('acceptance-criteria');
    expect(contract.criteria.map((c) => c.text)).toEqual(['Add the label "payments"', 'Set priority to High']);
    expect(contract.criteria[0].check).toEqual({ type: 'label', value: 'payments' });
    expect(contract.criteria[1].check).toEqual({ type: 'priority', value: 'High' });
  });

  it('falls back to a checklist when there is no section', () => {
    const doc = docFromBlocks([
      {
        type: 'taskList',
        attrs: { localId: 'x' },
        content: [{ type: 'taskItem', attrs: { localId: 'a', state: 'TODO' }, content: [{ type: 'text', text: 'Add a "Runbook" section' }] }],
      },
    ]);
    const contract = readContract(doc);
    expect(contract.source).toBe('checklist');
    expect(contract.criteria[0].check).toEqual({ type: 'section', value: 'Runbook' });
  });

  it('reports no contract when there is nothing to check', () => {
    expect(readContract(docFromBlocks([paragraph('Just text')])).source).toBe('none');
    expect(readContract(null).criteria).toEqual([]);
  });
});

describe('inferCheck', () => {
  it('understands explicit tags', () => {
    expect(inferCheck('Ship it [check: label release]')).toEqual({ type: 'label', value: 'release' });
    expect(inferCheck('[check: section "Rollback plan"]')).toEqual({ type: 'section', value: 'Rollback plan' });
  });

  it('recognises common phrasings', () => {
    expect(inferCheck('Mention "PagerDuty rotation" in the description')).toEqual({ type: 'mentions', value: 'PagerDuty rotation' });
    expect(inferCheck('Link the pull request that removes the flag')).toEqual({ type: 'link' });
    expect(inferCheck('Add an "Escalation steps" section to the description')).toEqual({ type: 'section', value: 'Escalation steps' });
  });

  it('refuses to guess on vague wording', () => {
    expect(inferCheck('Make sure the wording is clear for new joiners')).toEqual({ type: 'unknown' });
  });
});
