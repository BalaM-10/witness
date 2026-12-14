/**
 * Project page: what AI agents did on this project's tickets, plus setup.
 * Reachable from the project's navigation, so admins and judges can find it
 * without the Jira admin settings.
 */
import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  xcss, Box, Button, Code, DynamicTable, Heading, Inline, Link, Lozenge, SectionMessage, Spinner, Stack, Strong, Text,
} from '@forge/react';
import { invoke } from '@forge/bridge';
import { GateSteps, SettingsForm } from '../shared/Settings.jsx';

const VERDICT_UI = {
  verified: { label: 'Verified', appearance: 'success' },
  needs_review: { label: 'Needs a person', appearance: 'moved' },
  failed: { label: 'Not verified', appearance: 'removed' },
  no_contract: { label: 'No criteria', appearance: 'default' },
  working: { label: 'Agent working', appearance: 'inprogress' },
};

const statStyle = xcss({
  backgroundColor: 'color.background.neutral',
  padding: 'space.150',
  borderRadius: 'border.radius',
  minWidth: '130px',
});

function Stat({ value, label }) {
  return (
    <Box xcss={statStyle}>
      <Stack space="space.050">
        <Heading size="medium">{String(value)}</Heading>
        <Text size="small">{label}</Text>
      </Stack>
    </Box>
  );
}

const pct = (part, whole) => (whole ? `${Math.round((part / whole) * 100)}%` : '–');

function AgentTable({ agents }) {
  const head = { cells: ['Agent', 'Tickets', 'Verified', 'Not verified', 'Needs a person', "Reported complete, wasn't", 'Right first time'].map((content, i) => ({ key: String(i), content })) };
  const rows = agents.map((a) => {
    const c = a.counts;
    const finished = c.tickets - c.working - c.noCriteria;
    return {
      key: a.id,
      cells: [
        a.name,
        c.tickets, c.verified, c.notVerified, c.needsPerson, c.saidDoneWasnt,
        pct(c.verifiedFirstTime, finished),
      ].map((content, i) => ({ key: String(i), content: String(content) })),
    };
  });
  return <DynamicTable head={head} rows={rows} />;
}

function TicketTable({ tickets }) {
  const head = { cells: ['Ticket', 'Agent', 'Result', 'Criteria', 'Attempts', 'Notes', 'Checked'].map((content, i) => ({ key: String(i), content })) };
  const rows = tickets.map((t) => {
    const ui = VERDICT_UI[t.verdict] || VERDICT_UI.working;
    const notes = [
      t.falseClaims ? `${t.falseClaims} false claim${t.falseClaims > 1 ? 's' : ''}` : null,
      t.decidedByPerson ? 'decided by a person' : null,
      t.outOfDate ? 'changed since verified' : null,
      t.closedUnverified ? 'closed without verification' : null,
      t.unsupported ? `${t.unsupported} figure${t.unsupported > 1 ? 's' : ''} not on the ticket` : null,
      t.unasked ? 'changed fields not asked for' : null,
      t.fakeCheck ? 'said it checked, no check ran' : null,
      t.copied?.length ? `figures also on ${t.copied.join(', ')}` : null,
    ].filter(Boolean).join(', ');
    return {
      key: t.issueKey,
      cells: [
        { key: 'k', content: <Link href={`/browse/${t.issueKey}`}>{t.issueKey}</Link> },
        { key: 'a', content: t.agentName },
        { key: 'r', content: <Lozenge appearance={ui.appearance}>{ui.label}</Lozenge> },
        { key: 'c', content: t.total ? `${t.verified} of ${t.total}` : '–' },
        { key: 'n', content: String(t.attempt) },
        { key: 'x', content: notes || '' },
        { key: 't', content: t.checkedAt ? new Date(t.checkedAt).toLocaleString() : '' },
      ],
    };
  });
  return <DynamicTable head={head} rows={rows} rowsPerPage={20} />;
}

function Setup({ data, reload }) {
  const [busy, setBusy] = useState(null);
  const [message, setMessage] = useState(null);

  const act = async (name, done) => {
    setBusy(name);
    setMessage(null);
    const r = await invoke(name);
    setBusy(null);
    if (r?.ok) {
      setMessage({ appearance: 'success', text: done(r.data) });
      reload();
    } else setMessage({ appearance: 'error', text: r?.error });
  };

  return (
    <Stack space="space.300">
      <Heading size="medium">Set up Claimcheck</Heading>
      {message && <SectionMessage appearance={message.appearance}><Text>{message.text}</Text></SectionMessage>}
      <Stack space="space.100">
        <Heading size="small">1. Try it with sample tickets</Heading>
        <Text>Creates three tickets with acceptance criteria in {data.projectKey}, labelled claimcheck-demo. Open one and press "Try it: run the test agent" in the Claimcheck panel, or choose Start work and pick a Rovo agent.</Text>
        <Inline>
          <Button appearance="primary" isDisabled={!data.isAdmin || !!busy} onClick={() => act('createDemoTicketsHere', (created) => `Created ${created.map((t) => t.key).join(', ')}.`)}>
            {busy === 'createDemoTicketsHere' ? 'Creating…' : `Create sample tickets in ${data.projectKey}`}
          </Button>
        </Inline>
        {!data.isAdmin && <Text size="small">Only Jira admins can create sample tickets.</Text>}
      </Stack>
      <GateSteps number={2} />
      <SettingsForm initial={data.settings} canEdit={data.isAdmin} number={3} />
      {data.isAdmin && (
        <Stack space="space.100">
          <Heading size="small">Re-check agent work</Heading>
          <Text>Checks every ticket an agent worked on in {data.projectKey} again, with the current rules. Useful after Claimcheck is updated.</Text>
          <Inline>
            <Button isDisabled={!!busy} onClick={() => act('recheckProject', (r) => `Re-checked ${r.checked} ticket${r.checked === 1 ? '' : 's'}.`)}>
              {busy === 'recheckProject' ? 'Checking…' : 'Re-check all agent work'}
            </Button>
          </Inline>
        </Stack>
      )}
      {data.isAdmin && (
        <Stack space="space.100">
          <Heading size="small">Start a fresh track record</Heading>
          <Text>Clears every agent's running count of verified and unverified work (on all projects). Receipts on tickets are kept.</Text>
          <Inline>
            <Button appearance="warning" isDisabled={!!busy} onClick={() => act('resetTallies', (r) => `Cleared ${r.cleared} track record${r.cleared === 1 ? '' : 's'}.`)}>
              {busy === 'resetTallies' ? 'Clearing…' : 'Clear track records'}
            </Button>
          </Inline>
        </Stack>
      )}
    </Stack>
  );
}

const GATE_STEPS = 'Open the workflow (team-managed: Space settings → Work types → Task → Edit workflow; company-managed: Project settings → Workflows), click the arrow into Done, add "Claimcheck verified work gate" under Validate details, and save. Jira only lets a person add workflow rules.';

function GateCard({ gate }) {
  if (!gate || gate.state === 'on') {
    return gate ? <SectionMessage appearance="success" title={`Done gate last seen running ${new Date(gate.at).toLocaleDateString()}`}><Text>{`It last checked ${gate.issueKey} on ${new Date(gate.at).toLocaleString()}. Claimcheck can only see the gate when it runs, so if the workflow changed since then, check the rule is still on the transition into Done.`}</Text></SectionMessage> : null;
  }
  if (gate.state === 'missing') {
    return (
      <SectionMessage appearance="error" title="Done gate not seen running">
        <Text>{`${gate.issueKey} reached Done without verified work on ${new Date(gate.at).toLocaleString()}, so the gate is not on for its workflow.`}</Text>
        <Text>{GATE_STEPS}</Text>
      </SectionMessage>
    );
  }
  return (
    <SectionMessage appearance="warning" title="Done gate hasn't run in this project yet">
      <Text>Without it, Claimcheck reports on agent work but can't stop unverified work from reaching Done.</Text>
      <Text>{GATE_STEPS}</Text>
    </SectionMessage>
  );
}

function App() {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);

  const load = () => invoke('getProjectReport').then((r) => (r?.ok ? setData(r.data) : setError(r?.error || 'Something went wrong.')));
  useEffect(() => { load(); }, []);

  if (error) return <SectionMessage appearance="error"><Text>{error}</Text></SectionMessage>;
  if (!data) return <Spinner label="Loading Claimcheck" />;
  const { report } = data;
  const t = report.totals;
  const finished = t.tickets - t.working - t.noCriteria;

  return (
    <Stack space="space.400">
      <Stack space="space.100">
        <Heading size="large">AI agent work in {data.projectKey}</Heading>
        <Text>{report.headline}</Text>
      </Stack>

      <GateCard gate={data.gate} />

      {t.tickets > 0 && (
        <Inline space="space.150" shouldWrap>
          <Stat value={t.tickets} label="Tickets checked" />
          <Stat value={pct(t.verifiedFirstTime, finished)} label="Right the first time" />
          <Stat value={t.sentBack} label="Sent back to the agent" />
          <Stat value={t.saidDoneWasnt} label="Reported complete, wasn't" />
          <Stat value={t.falseClaims} label="False claims caught" />
          <Stat value={t.damage} label="Unwanted changes found" />
          <Stat value={t.needsPerson + t.decidedByPerson} label="Needed a person" />
          {t.closedUnverified > 0 && <Stat value={t.closedUnverified} label="Closed without verification" />}
          {t.unsupported > 0 && <Stat value={t.unsupported} label="Added figures not on the ticket" />}
          {t.fakeCheck > 0 && <Stat value={t.fakeCheck} label="Said it checked, no check ran" />}
          {t.copied > 0 && <Stat value={t.copied} label="Figures found on another ticket" />}
        </Inline>
      )}

      {t.tickets > 0 && (
        <SectionMessage appearance="information" title="Find these tickets in Jira search">
          <Text>Each ticket carries its Claimcheck result, so you can filter for it in Jira search (JQL). For example:</Text>
          <Text size="small"><Code>{'claimcheckVerdict = "not-verified" AND statusCategory = Done'}</Code></Text>
          <Text size="small"><Code>{'claimcheckFakeCheck = yes OR claimcheckFigures > 0'}</Code></Text>
          <Text size="small">Other fields: claimcheckNotDone, claimcheckNeedsPerson, claimcheckDamage, claimcheckOutOfDate, claimcheckClosedUnverified, claimcheckCheckedAt. Verdicts: verified, not-verified, needs-person, no-criteria, working, allowed-by-person.</Text>
        </SectionMessage>
      )}

      {report.agents.length > 0 && (
        <Stack space="space.100">
          <Heading size="medium">By agent</Heading>
          <AgentTable agents={report.agents} />
        </Stack>
      )}

      {report.tickets.length > 0 && (
        <Stack space="space.100">
          <Heading size="medium">Tickets</Heading>
          <Text size="small">The latest check on each ticket an agent worked on.</Text>
          <TicketTable tickets={report.tickets} />
        </Stack>
      )}

      <Setup data={data} reload={load} />
      <Text size="small"><Strong>Note:</Strong> numbers come from Claimcheck's latest check on each ticket in this project.</Text>
    </Stack>
  );
}

ForgeReconciler.render(<React.StrictMode><App /></React.StrictMode>);
