# Similar tools (checked Dec 13, 2026)

Claimcheck is not the only tool that distrusts an agent's "done". What sets it apart is where it works: on the Jira ticket itself, after a Rovo *Start work* session, with fixed rules and a Done gate.

| Tool | Where it works | Checks | Rules or AI | Blocks Done |
|---|---|---|---|---|
| **Claimcheck** | Inside Jira, after any agent session | Each acceptance criterion against the ticket's before/after state, plus damage and made-up figures | Fixed rules; a person for the rest | Yes (workflow validator) |
| [Agent Ready](https://marketplace.atlassian.com/apps/1723229974/agent-ready-acceptance-criteria-checks-for-ai-coding-agents) (Marketplace) | Jira, with coding agents that work through its MCP tools (start, plan approval, receipt) | Before: whether the ticket is ready. After: a person reviews each criterion beside the test that covers it, then accepts or sends back. JQL fields | Rules for readiness; a person for the result | An "Issue is agent-ready" validator (before work) |
| [My agent sessions](https://support.atlassian.com/jira-software-cloud/docs/view-and-manage-agent-sessions-in-jira/) (Atlassian, Jira) | Jira For You page | Lists every session by state (needs input, working, finished) so a person can review, approve or redirect | A person | No |
| [Code Reviewer (formerly Rovo Dev code review)](https://support.atlassian.com/rovo/docs/check-acceptance-criteria-in-a-code-review/) (Atlassian) | Pull requests | Code against the linked work item's criteria: met, missing, or needs manual check | AI | No (comment on the PR) |
| [StoryLoop](https://marketplace.atlassian.com/apps/1238155/storyloop-verify-github-prs-against-acceptance-criteria) (Marketplace) | GitHub pull requests | PR diff against the Jira issue's criteria | AI | No |
| [TestMu AI Agent Assurance](https://www.testmuai.com/blog/jira-mcp-server/) | A CLI that tests an agent you build | Criteria graded against fields and changelog: Pass, Fail, Unable to Verify | Not stated | No (grades a run afterwards) |
| Open-source "proof of done" gates: [agent-completion-gate](https://github.com/zhjai/agent-completion-gate), [dunnit](https://pypi.org/project/dunnit/), [DoneCheck](https://pypi.org/project/donecheck), [DoneSpec](https://github.com/xryv/DoneSpec) | Code repositories, CI | Commands, files and diffs against a definition of done written as code | Rules | Merge/commit gates |

**What this means for Claimcheck.**
- Claimcheck checks what is on the ticket. It does not check that code does what the ticket asks; for that, use code review and the PR and build rules.
- The idea that "done" must be proved, not stated, is now common in code tools. Claimcheck brings it to the ticket work that has no code or tests: write-ups, checklists, comparisons, field changes, done by Rovo agents through *Start work*.
- Agent Ready is the closest Jira app: it also reviews work criterion by criterion and has JQL fields. The difference is who does the checking. In Agent Ready the agent works through its MCP tools and a person ticks each criterion. Claimcheck needs nothing from the agent: it reads the native *Start work* session history and checks the ticket by rules, then gates Done on the result.
- Atlassian's own *My agent sessions* view (generally available) shows which sessions are finished and waiting for review. Claimcheck fills in what that review needs: whether "finished" is true.
- We found no tool that reads Jira's agent-session history to separate agent edits from human ones and gates Done on the result. That is what we found, not proof that none exists.
- TestMu's Pass / Fail / Unable to Verify on fields and changelog is the closest idea; it is a testing CLI for your own agent, not an app in a team's Jira.

**Research that backs the rule-based design.** A June 2026 study of agent trajectories found false success (the agent says done, the system state says otherwise) in 75.8% of failures among self-assessing coding agents, and found LLM judges unreliable at catching it because they anchor on confident closing language ([arXiv:2606.09863](https://arxiv.org/abs/2606.09863)). That matches what we saw: an agent's own report is a claim, so Claimcheck never uses another model to grade it.

**Dependencies to know about.** Claimcheck reads the *AgentSession* entries Jira writes into ticket history. Jira does not document that format, so a change to it would stop session detection; Claimcheck then fails closed (the Done gate blocks with "can't read", and a person decides). If Atlassian adds a supported session event, the reader can switch to it; the rules, evidence and gate stay the same.
