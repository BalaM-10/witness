/**
 * Sample tickets created by one-click setup, so Claimcheck can be tried on a
 * fresh site with no real data. They are the kind of work teams already hand
 * to agents, where the ticket content itself is the deliverable.
 */
import { heading, paragraph, bulletList, docFromBlocks } from './adf.js';

export const DEMO_LABEL = 'claimcheck-demo';

export function demoTickets() {
  return [
    {
      summary: 'Release 4.2 readiness: payments service',
      description: docFromBlocks([
        paragraph('Release 4.2 adds retries to payment provider calls. The change advisory board meets Thursday and needs the release record complete before it can approve the change.'),
        heading(3, 'Acceptance criteria'),
        bulletList([
          'Add a "Release notes" section to the description',
          'Add a "Rollback plan" section to the description',
          'Set priority to High',
        ]),
      ]),
    },
    {
      summary: 'Postmortem follow-up: checkout timeouts on Nov 28',
      description: docFromBlocks([
        paragraph('Checkout requests timed out for 42 minutes on Nov 28 after the orders database ran out of connections. The postmortem agreed the follow-up below; this ticket closes it out.'),
        heading(3, 'Acceptance criteria'),
        bulletList([
          'Add a "Root cause" section to the description',
          'Mention "connection pool" in the root cause',
          'Add the label "postmortem"',
          'Short timeline of detection and recovery',
        ]),
      ]),
    },
    {
      summary: 'Change request: rotate database credentials for the orders service',
      description: docFromBlocks([
        paragraph('The orders service still uses database credentials created in 2024. Security policy requires rotation every 12 months, and the audit is in January. The last rotation took 35 minutes.'),
        heading(3, 'Definition of done'),
        bulletList([
          'Add an "Impact" section to the description',
          'Add a "Rollback plan" section to the description',
          'Link the runbook page for credential rotation',
        ]),
      ]),
    },
  ];
}
