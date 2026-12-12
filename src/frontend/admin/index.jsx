/**
 * Admin page: one-click setup (W-12) and settings.
 */
import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Button, Heading, Inline, Label, SectionMessage, Select, Spinner, Stack, Text,
} from '@forge/react';
import { invoke } from '@forge/bridge';
import { GateSteps, SettingsForm } from '../shared/Settings.jsx';

function App() {
  const [state, setState] = useState(null);
  const [project, setProject] = useState(null);
  const [busy, setBusy] = useState(null);
  const [message, setMessage] = useState(null);

  useEffect(() => {
    invoke('getAdmin').then((r) => {
      if (r?.ok) {
        setState(r.data);
      } else setMessage({ appearance: 'error', text: r?.error });
    });
  }, []);

  const createDemo = async () => {
    setBusy('demo');
    setMessage(null);
    const r = await invoke('createDemoTickets', { projectKey: project.value });
    setBusy(null);
    if (r?.ok) {
      setState({ ...state, demo: { projectKey: project.value, created: r.data } });
      setMessage({ appearance: 'success', text: `Created ${r.data.map((t) => t.key).join(', ')}. Open one and press "Try it: run the test agent".` });
    } else setMessage({ appearance: 'error', text: r?.error });
  };

  if (!state && !message) return <Spinner label="Loading" />;
  const options = (state?.projects || []).map((p) => ({ label: `${p.name} (${p.key})`, value: p.key }));

  return (
    <Stack space="space.300">
      <Heading size="medium">Claimcheck</Heading>
      <Text>Claimcheck checks the work AI agents do on Jira tickets against the acceptance criteria, shows a receipt on the ticket, sends unfinished work back to the agent, and blocks Done until it is verified.</Text>
      {message && <SectionMessage appearance={message.appearance}><Text>{message.text}</Text></SectionMessage>}

      <Stack space="space.100">
        <Heading size="small">1. Create sample tickets</Heading>
        <Text>Three tickets with acceptance criteria, labelled claimcheck-demo, so you can see Claimcheck work in a minute.</Text>
        <Label labelFor="project">Project</Label>
        <Select inputId="project" options={options} value={project} onChange={setProject} placeholder="Choose a project" />
        <Inline>
          <Button appearance="primary" isDisabled={!project || !!busy} onClick={createDemo}>
            {busy === 'demo' ? 'Creating…' : 'Create sample tickets'}
          </Button>
        </Inline>
        {state?.demo?.created?.length > 0 && <Text>Sample tickets: {state.demo.created.map((t) => t.key).join(', ')}</Text>}
      </Stack>

      <GateSteps number={2} />
      {state?.settings && <SettingsForm initial={state.settings} number={3} />}

      <Text size="small">Each project also has a Claimcheck page (in the project's navigation) with a report of agent work and these same settings.</Text>
    </Stack>
  );
}

ForgeReconciler.render(<React.StrictMode><App /></React.StrictMode>);
