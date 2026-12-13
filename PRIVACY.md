# Claimcheck: Privacy Policy

Last updated: December 12, 2026

Claimcheck is a Jira app built and maintained by Balasubramani Murugesan, an independent developer. This policy explains what Claimcheck stores, why, and where.

## Where Claimcheck runs

Claimcheck runs entirely on Atlassian Forge, Atlassian's app platform. It is part of Atlassian's "Runs on Atlassian" program: it has no servers of its own and makes no calls outside Atlassian. Everything Claimcheck stores stays in Atlassian's app storage for your site. The developer has no access to your data.

## What Claimcheck stores

For tickets that Claimcheck checks, it stores:

- **A snapshot of the ticket before an AI agent works on it**: description (including links in it), labels, priority, status, attachment file names, and the number of links. Claimcheck uses this to see what the agent changed.
- **The receipt**: each acceptance criterion with its result (verified, not done, or can't verify), changes flagged as damage, and what the agent said it did.
- **Atlassian account IDs** of the AI agents whose work is checked, of the person who started an agent session, and of anyone who records an override, along with the override reason they typed.
- **A track record per agent**: how many of its jobs were verified or not.
- **Suggested rules** a Rovo agent proposed for a ticket's criteria, and which suggestions were dismissed (no account ID is kept for that).
- **When an agent asked Claimcheck to verify a ticket**: the time and the agent name it gave, for the last 20 calls per ticket.
- **The result on the ticket itself**: a Jira issue property named `claimcheck` holding the verdict and counts (for example "not-verified", 2 criteria not done), so people can search for it. It holds no ticket text and no account IDs.
- **App settings** chosen by a Jira admin.

Claimcheck does not store passwords, email addresses, or payment details, and it does not track people's behaviour outside the tickets it checks.

## Why

Only to check whether work an AI agent says it finished really meets the ticket's acceptance criteria, to show the result on the ticket, and to let a person restore changes or record an override.

## Sharing

Claimcheck does not sell, share, or send any data to anyone. Data is visible only inside your Jira site, to people who can already see the ticket.

## Retention and deletion

Data is kept while Claimcheck is installed on your site. Once a week Claimcheck reports the account IDs it stores to Atlassian's personal data reporting service. When Atlassian says an account has been closed, Claimcheck removes that account ID from everything it stores. When an admin uninstalls Claimcheck, Atlassian removes the app's stored data under its platform policies. To ask for specific data to be deleted sooner, contact the developer below.

## Contact

Balasubramani Murugesan: msakthee@gmail.com
