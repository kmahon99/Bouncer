import { useState } from 'react';
import { Button, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import { getAppBackend, useLocalDemo } from './appBackend';
import { confirmIncidentDeclaration, createIncidentDeclarationReview } from './incidentDeclaration.mjs';
import { loadManagerDeclarationOptions } from './managerDeclarationOptions.mjs';
import { createSupabaseManagerClient } from './supabaseManager.mjs';
import { ManagerActiveIncident } from './ManagerActiveIncident';

type Client = ReturnType<typeof createSupabaseManagerClient>;
type Site = { id: string; name: string };
type Point = { name: string; radiusMeters: number; latitude: number; longitude: number };
type Policy = {
  id: string;
  name: string;
  publishedVersion: { id: string; version: number; instructions: string; assemblyPoints: Point[] };
};
type Review = ReturnType<typeof createIncidentDeclarationReview>;

async function createManagerClient(apiUrl: string): Promise<Client> {
  const config = await getAppBackend(apiUrl);
  return createSupabaseManagerClient({ ...config, sessionStore: SecureStore });
}

export function ManagerDeclaration({ apiUrl, onIncidentEnded }: { apiUrl: string; onIncidentEnded: () => Promise<void> }) {
  const [expanded, setExpanded] = useState(false);
  const [client, setClient] = useState<Client | null>(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [sites, setSites] = useState<Site[]>([]);
  const [site, setSite] = useState<Site | null>(null);
  const [activeIncident, setActiveIncident] = useState<{ id: string; title: string } | null>(null);
  const [policies, setPolicies] = useState<Policy[]>([]);
  const [review, setReview] = useState<Review | null>(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');

  async function signIn(restore = false) {
    setBusy(true);
    setStatus('');
    try {
      const manager = await createManagerClient(apiUrl);
      if (restore) {
        if (!await manager.restoreSession()) return;
      } else {
        await manager.signIn({ email, password });
      }
      const context = await manager.loadManagerContext();
      setClient(manager);
      setSites(context.sites);
      if (context.sites.length === 1) await loadSite(manager, context.sites[0]);
      if (!context.sites.length) setStatus('No workplaces are assigned to this account.');
    } catch (error) {
      setStatus(error instanceof Error ? error.message : 'Manager sign-in failed.');
    } finally {
      setPassword('');
      setBusy(false);
    }
  }

  async function loadSite(manager: Client, selected: Site) {
    setBusy(true);
    setSite(selected);
    setActiveIncident(null);
    setPolicies([]);
    setReview(null);
    setStatus('');
    try {
      const options = await loadManagerDeclarationOptions(manager, selected.id);
      setPolicies(options.policies);
      setActiveIncident(options.activeIncident);
      if (options.activeIncident) setStatus('');
      else if (!options.policies.length) setStatus('No published procedure is available.');
    } catch (error) {
      setStatus(error instanceof Error ? error.message : 'Could not check workplace status.');
    } finally {
      setBusy(false);
    }
  }

  async function declare() {
    if (!client || !review || busy) return;
    setBusy(true);
    setStatus('');
    setReview(null);
    setPolicies([]);
    try {
      const id = await confirmIncidentDeclaration(review, client.declareWorkplaceIncident);
      setActiveIncident({ id, title: review.incidentTypeName });
      setStatus('Incident declared. Phone alerts are queued. Receipt is unconfirmed.');
    } catch (error) {
      if (error instanceof TypeError) {
        setStatus('Bouncer could not confirm whether the declaration succeeded. Refresh workplace status before trying again.');
      } else {
        const message = error instanceof Error ? error.message : 'Bouncer could not confirm the declaration.';
        setStatus(`${message} Refresh workplace status before trying again.`);
      }
    } finally {
      setBusy(false);
    }
  }

  async function reviewPolicy(policyId: string) {
    if (!client || !site || busy) return;
    setBusy(true);
    setStatus('');
    try {
      const options = await loadManagerDeclarationOptions(client, site.id);
      setPolicies(options.policies);
      setActiveIncident(options.activeIncident);
      if (options.activeIncident) return;
      const latest = options.policies.find((policy: Policy) => policy.id === policyId);
      if (!latest) {
        setStatus('This procedure is no longer available. Choose a published procedure.');
        return;
      }
      setReview(createIncidentDeclarationReview(site, latest));
    } catch (error) {
      setStatus(error instanceof Error ? error.message : 'Could not load the current procedure.');
    } finally {
      setBusy(false);
    }
  }

  function signOut() {
    void client?.signOut();
    setClient(null);
    setSites([]);
    setSite(null);
    setActiveIncident(null);
    setPolicies([]);
    setReview(null);
    setStatus('');
  }

  return (
    <View style={styles.panel}>
      <Pressable accessibilityRole="button" accessibilityState={{ expanded, disabled: busy }} disabled={busy}
        style={styles.entry} onPress={() => {
          setExpanded(!expanded);
          if (!expanded && !client) void signIn(true);
        }}>
        <Text style={styles.entryText}>{expanded ? 'Hide incident management' : 'Incident management'}</Text>
      </Pressable>
      {expanded && !client && <>
        <Text accessibilityRole="header" style={styles.heading}>Manager sign-in</Text>
        {useLocalDemo && <Text style={styles.detail}>Use a synthetic manager account on this development connection.</Text>}
        <TextInput accessibilityLabel="Manager email" placeholder="Manager email" keyboardType="email-address" autoCapitalize="none" autoCorrect={false} editable={!busy} value={email} onChangeText={setEmail} style={styles.input} />
        <TextInput accessibilityLabel="Manager password" placeholder="Manager password" secureTextEntry autoCapitalize="none" autoCorrect={false} spellCheck={false} autoComplete="current-password" editable={!busy} value={password} onChangeText={setPassword} style={[styles.input, styles.password]} />
        <Button title="Sign in as manager" disabled={busy || !email.trim() || !password} onPress={() => void signIn()} />
      </>}
      {client && <View style={expanded ? styles.tools : styles.hidden}>
        {site && <Text accessibilityRole="header" style={styles.heading}>{site.name}</Text>}
        {!review && <>
          {sites.filter((candidate) => candidate.id !== site?.id).map((candidate) => (
            <Button key={candidate.id} title={candidate.name} disabled={busy} onPress={() => void loadSite(client, candidate)} />
          ))}
          {site && <Button title="Refresh workplace status" disabled={busy} onPress={() => void loadSite(client, site)} />}
          {site && policies.map((policy) => (
            <Button key={policy.id} title={`Review ${policy.name}`} disabled={busy} onPress={() => void reviewPolicy(policy.id)} />
          ))}
        </>}
        {review && <View style={styles.review}>
          <Text accessibilityRole="header" style={styles.heading}>Review declaration</Text>
          <Text style={styles.detail}>{review.workplaceName} · {review.incidentTypeName} · Version {review.version}</Text>
          <Text style={styles.instructions}>{review.instructions}</Text>
          {(review.assemblyPoints as readonly Point[]).map((point, index) => (
            <Text key={index}>{point.name} · {point.radiusMeters} m radius · {point.latitude}, {point.longitude}</Text>
          ))}
          <Button title="Confirm declaration" disabled={busy} onPress={() => void declare()} />
          <Button title="Cancel review" disabled={busy} onPress={() => setReview(null)} />
        </View>}
        {site && activeIncident && <ManagerActiveIncident
          key={activeIncident.id}
          client={client}
          workplaceId={site.id}
          incident={activeIncident}
          expanded={expanded}
          onEnded={async () => {
            setActiveIncident((current) => current?.id === activeIncident.id ? null : current);
            setStatus('Incident has ended. Phone receipt of end notices is unconfirmed.');
            await onIncidentEnded();
          }}
        />}
        <Button title="Sign out of manager access" disabled={busy} onPress={signOut} />
      </View>}
      {expanded && (busy || status) ? <Text accessibilityLiveRegion="polite">{busy ? 'Contacting Bouncer…' : status}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  panel: { gap: 12, padding: 12, backgroundColor: '#ffffff', borderRadius: 16, borderWidth: 1, borderColor: '#dbe4eb' },
  entry: { backgroundColor: '#153b48', borderRadius: 10, minHeight: 48, justifyContent: 'center', paddingHorizontal: 14, paddingVertical: 10 },
  entryText: { color: '#ffffff', fontSize: 16, fontWeight: '700' },
  heading: { fontSize: 17, fontWeight: '700', color: '#142840' },
  detail: { color: '#52677c', fontSize: 14, lineHeight: 20 },
  instructions: { color: '#142840', fontSize: 17, lineHeight: 24 },
  input: { borderWidth: 1, borderColor: '#708398', borderRadius: 6, padding: 10 },
  password: { color: '#142840', fontFamily: 'System', fontSize: 16 },
  hidden: { display: 'none' },
  tools: { gap: 10 },
  review: { gap: 10, padding: 12, backgroundColor: '#eaf2f8', borderRadius: 8 },
});
