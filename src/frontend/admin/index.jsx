/**
 * Admin page: one-click setup (W-12) and settings.
 */
import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Button, Heading, Inline, Label, List, ListItem, SectionMessage, Select, Spinner,
  Stack, Strong, Text, Textfield, Toggle,
} from '@forge/react';
import { invoke } from '@forge/bridge';

function App() {
  const [state, setState] = useState(null);
  const [project, setProject] = useState(null);
  const [settings, setSettings] = useState({ autoCorrect: true, maxAttempts: 3 });
  const [busy, setBusy] = useState(null);
  const [message, setMessage] = useState(null);

  useEffect(() => {
    invoke('getAdmin').then((r) => {
      if (r?.ok) {
        setState(r.data);
        setSettings({ ...r.data.settings, extraAgentIds: (r.data.settings.extraAgentIds || []).join(', '), verifyStatuses: (r.data.settings.verifyStatuses || []).join(', ') });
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

  const save = async () => {
    setBusy('save');
    const r = await invoke('saveSettings', settings);
    setBusy(null);
    setMessage(r?.ok ? { appearance: 'success', text: 'Settings saved.' } : { appearance: 'error', text: r?.error });
  };

  if (!state && !message) return <Spinner label="Loading" />;
  const options = (state?.projects || []).map((p) => ({ label: `${p.name} (${p.key})`, value: p.key }));

  return (
    <Stack space="space.300">
      <Heading size="medium">Witness</Heading>
      <Text>Witness checks the work AI agents do on Jira tickets against the acceptance criteria, shows a receipt on the ticket, sends unfinished work back to the agent, and blocks Done until it is verified.</Text>
      {message && <SectionMessage appearance={message.appearance}><Text>{message.text}</Text></SectionMessage>}

      <Stack space="space.100">
        <Heading size="small">1. Create sample tickets</Heading>
        <Text>Three tickets with acceptance criteria, labelled witness-demo, so you can see Witness work in a minute.</Text>
        <Label labelFor="project">Project</Label>
        <Select inputId="project" options={options} value={project} onChange={setProject} placeholder="Choose a project" />
        <Inline>
          <Button appearance="primary" isDisabled={!project || !!busy} onClick={createDemo}>
            {busy === 'demo' ? 'Creating…' : 'Create sample tickets'}
          </Button>
        </Inline>
        {state?.demo?.created?.length > 0 && <Text>Sample tickets: {state.demo.created.map((t) => t.key).join(', ')}</Text>}
      </Stack>

      <Stack space="space.100">
        <Heading size="small">2. Turn on the Done gate</Heading>
        <Text>Jira asks a person to add workflow rules, so this step is manual (about a minute):</Text>
        <List type="ordered">
          <ListItem><Text>Open the project's workflow in the workflow editor.</Text></ListItem>
          <ListItem><Text>Select the transition into <Strong>Done</Strong> and choose <Strong>Add rule</Strong>.</Text></ListItem>
          <ListItem><Text>Pick <Strong>Witness verified work gate</Strong> and save the workflow.</Text></ListItem>
        </List>
      </Stack>

      <Stack space="space.100">
        <Heading size="small">3. Settings</Heading>
        <Inline space="space.100" alignBlock="center">
          <Toggle id="autoCorrect" isChecked={settings.autoCorrect} onChange={() => setSettings({ ...settings, autoCorrect: !settings.autoCorrect })} />
          <Label labelFor="autoCorrect">Send unfinished work back to the agent automatically</Label>
        </Inline>
        <Label labelFor="maxAttempts">Attempts before a person takes over</Label>
        <Textfield id="maxAttempts" type="number" value={String(settings.maxAttempts)} onChange={(e) => setSettings({ ...settings, maxAttempts: e.target.value })} />
        <Label labelFor="verifyStatuses">Check the work when a ticket enters these statuses (comma separated)</Label>
        <Textfield id="verifyStatuses" value={settings.verifyStatuses || ''} onChange={(e) => setSettings({ ...settings, verifyStatuses: e.target.value })} />
        <Label labelFor="extraAgentIds">Other agent account ids (optional, comma separated)</Label>
        <Textfield id="extraAgentIds" value={settings.extraAgentIds || ''} onChange={(e) => setSettings({ ...settings, extraAgentIds: e.target.value })} />
        <Text size="small">Use this for an agent whose Jira account isn't marked as an app account.</Text>
        <Inline>
          <Button isDisabled={!!busy} onClick={save}>{busy === 'save' ? 'Saving…' : 'Save settings'}</Button>
        </Inline>
      </Stack>
    </Stack>
  );
}

ForgeReconciler.render(<React.StrictMode><App /></React.StrictMode>);
