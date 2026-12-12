# Witness: Privacy Policy

Last updated: December 11, 2026

Witness is a Jira app built and maintained by Balasubramani Murugesan, an independent developer. This policy explains what Witness stores, why, and where.

## Where Witness runs

Witness runs entirely on Atlassian Forge, Atlassian's app platform. It is part of Atlassian's "Runs on Atlassian" program: it has no servers of its own and makes no calls outside Atlassian. Everything Witness stores stays in Atlassian's app storage for your site. The developer has no access to your data.

## What Witness stores

For tickets that Witness checks, it stores:

- **A snapshot of the ticket before an AI agent works on it**: description (including links in it), labels, priority, status, attachment file names, and the number of links. Witness uses this to see what the agent changed.
- **The receipt**: each acceptance criterion with its result (verified, not done, or can't verify), changes flagged as damage, and what the agent said it did.
- **Atlassian account IDs** of the AI agents whose work is checked, of the person who started an agent session, and of anyone who records an override, along with the override reason they typed.
- **A track record per agent**: how many of its jobs were verified or not.
- **App settings** chosen by a Jira admin.

Witness does not store passwords, email addresses, or payment details, and it does not track people's behaviour outside the tickets it checks.

## Why

Only to check whether work an AI agent says it finished really meets the ticket's acceptance criteria, to show the result on the ticket, and to let a person restore changes or record an override.

## Sharing

Witness does not sell, share, or send any data to anyone. Data is visible only inside your Jira site, to people who can already see the ticket.

## Retention and deletion

Data is kept while Witness is installed on your site. Once a week Witness reports the account IDs it stores to Atlassian's personal data reporting service. When Atlassian says an account has been closed, Witness removes that account ID from everything it stores. When an admin uninstalls Witness, Atlassian removes the app's stored data under its platform policies. To ask for specific data to be deleted sooner, contact the developer below.

## Contact

Balasubramani Murugesan: msakthee@gmail.com
