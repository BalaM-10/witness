/**
 * Sample tickets created by one-click setup, so Witness can be tried on a
 * fresh site with no real data.
 */
import { heading, paragraph, bulletList, docFromBlocks } from './adf.js';

export const DEMO_LABEL = 'witness-demo';

export function demoTickets() {
  return [
    {
      summary: 'Add retry to payment service calls',
      description: docFromBlocks([
        paragraph('Payment calls to the provider fail during short network blips. Customers then see a failed checkout even though a retry a second later would succeed.'),
        heading(3, 'Acceptance criteria'),
        bulletList([
          'Add the label "payments"',
          'Add a "Rollback plan" section to the description',
          'Set priority to High',
        ]),
      ]),
    },
    {
      summary: 'Document the on-call escalation path',
      description: docFromBlocks([
        paragraph('New engineers on the on-call rota do not know who to call when the first responder cannot fix an incident within 30 minutes.'),
        heading(3, 'Acceptance criteria'),
        bulletList([
          'Add an "Escalation steps" section to the description',
          'Mention "PagerDuty rotation" in the description',
          'Add the label "oncall"',
          'Make sure the wording is clear for new joiners',
        ]),
      ]),
    },
    {
      summary: 'Retire the old checkout feature flag',
      description: docFromBlocks([
        paragraph('The "new-checkout" flag has been on for every customer for three months. Removing it simplifies the checkout code.'),
        heading(3, 'Definition of done'),
        bulletList([
          'Add the label "cleanup"',
          'Add a "Removal steps" section to the description',
          'Link the pull request that removes the flag',
        ]),
      ]),
    },
  ];
}
