import { StatusBar } from 'expo-status-bar';
import * as Location from 'expo-location';
import { isRunningInExpoGo } from 'expo';
import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';
import { AndroidImportance } from 'expo-notifications';
import * as SecureStore from 'expo-secure-store';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Linking, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { evaluateAssemblyAreaReport, type AssemblyArea } from './assemblySafety.mjs';
import { getFreshLocation } from './freshLocation.mjs';
import { createIncidentSessionStore, getActiveIncident, loadActiveIncidentForSession, normalizeApiUrl, postIncidentAcknowledgement } from './incidentSession.mjs';
import { createEmployeeDeviceRegistrar, resolveSupabaseUrlForDevice } from './employeeDeviceRegistration.mjs';
import { getSupabaseTerminalAction, normalizeEmployeeIncidents } from './supabaseEmployeeIncident.mjs';
import { isIncidentLocationTaskRunning, startIncidentLocationTask, stopIncidentLocationTask } from './incidentLocationTask';

type Incident = {
  id: string;
  workplaceId?: string | null;
  title: string;
  protocol: string;
  assemblyArea: AssemblyArea | null;
  source?: 'local' | 'supabase';
  acknowledgedAt?: string | null;
};

type LocationState = 'waiting' | 'not_requested' | 'permission' | 'reading' | 'ready' | 'denied' | 'error';
type SafeReportState = 'not_reported' | 'checking' | 'sending' | 'reported' | 'not_confirmed';
type AcknowledgementState = 'required' | 'pending' | 'confirmed' | 'failed';
type TrackingState = 'not_started' | 'starting' | 'active' | 'permission_denied' | 'stopped' | 'error';

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  }),
});

const DEFAULT_PROTOCOL =
  'Leave by the nearest safe exit. Go to the north car park assembly point. Follow workplace instructions and do not re-enter until the incident manager says it is safe.';
const incidentSessionStore = createIncidentSessionStore(SecureStore);

export default function App() {
  const [apiUrl, setApiUrl] = useState(process.env.EXPO_PUBLIC_API_URL ?? '');
  const [pushToken, setPushToken] = useState<string | null>(null);
  const [sessionRestored, setSessionRestored] = useState(false);
  const [activeIncidentChecked, setActiveIncidentChecked] = useState(false);
  const [pushStatus, setPushStatus] = useState('Restoring saved device setup…');
  const [employeeEmail, setEmployeeEmail] = useState('');
  const [employeePassword, setEmployeePassword] = useState('');
  const [companyEmployeeLinked, setCompanyEmployeeLinked] = useState(false);
  const [companyDeviceStatus, setCompanyDeviceStatus] = useState('This phone is not linked to an employee account in Supabase.');
  const [busy, setBusy] = useState(false);
  const [incident, setIncident] = useState<Incident | null>(null);
  const [activeIncidentChoices, setActiveIncidentChoices] = useState<Incident[]>([]);
  const [resolvedNotice, setResolvedNotice] = useState<string | null>(null);
  const [acknowledgementState, setAcknowledgementState] = useState<AcknowledgementState>('pending');
  const [acknowledgementError, setAcknowledgementError] = useState<string | null>(null);
  const [acknowledgedAt, setAcknowledgedAt] = useState<number | null>(null);
  const [locationState, setLocationState] = useState<LocationState>('waiting');
  const [location, setLocation] = useState<Location.LocationObject | null>(null);
  const [locationError, setLocationError] = useState<string | null>(null);
  const [safeReportState, setSafeReportState] = useState<SafeReportState>('not_reported');
  const [safeReportMessage, setSafeReportMessage] = useState<string | null>(null);
  const [safeReportedAt, setSafeReportedAt] = useState<string | null>(null);
  const [trackingState, setTrackingState] = useState<TrackingState>('not_started');
  const [trackingMessage, setTrackingMessage] = useState<string | null>(null);
  const handledIncidentIds = useRef(new Set<string>());
  const activeIncidentRef = useRef<Incident | null>(null);
  const serverClockOffsetMs = useRef(0);
  const employeeRegistrar = useRef<ReturnType<typeof createEmployeeDeviceRegistrar> | null>(null);

  const normalizedApiUrl = normalizeApiUrl(apiUrl);
  const projectId = Constants.easConfig?.projectId ?? Constants.expoConfig?.extra?.eas?.projectId;

  useEffect(() => { activeIncidentRef.current = incident; }, [incident]);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const session = await incidentSessionStore.load(process.env.EXPO_PUBLIC_API_URL ?? '');
        if (!active) return;
        setApiUrl(session.apiUrl);
        setPushToken(session.pushToken);
        setPushStatus(session.pushToken
          ? 'Saved device setup restored. Re-register if the local server was restarted.'
          : 'Notifications are not registered.');

        if (session.apiUrl && session.pushToken) {
          try {
            const localUrl = normalizeApiUrl(session.apiUrl);
            const configResponse = await fetch(`${localUrl}/api/admin/config`, { cache: 'no-store' });
            const config = await configResponse.json();
            if (configResponse.ok && config.enabled) {
              const registrar = createEmployeeDeviceRegistrar({
                url: resolveSupabaseUrlForDevice(config.url, localUrl),
                publicKey: config.publicKey,
                sessionStore: SecureStore,
              });
              const identity = await registrar.loadSession();
              if (identity) {
                employeeRegistrar.current = registrar;
                try {
                  await registrar.registerDevice({
                    expoPushToken: session.pushToken,
                    platform: Platform.OS,
                    deviceName: Constants.deviceName ?? 'Android phone',
                  });
                } catch (error) {
                  if (active) setCompanyDeviceStatus(`Employee session restored, but phone registration needs attention. ${error instanceof Error ? error.message : ''}`.trim());
                }
                if (!active) return;
                setEmployeeEmail(identity.email);
                setCompanyEmployeeLinked(true);
                setCompanyDeviceStatus((current) => current.startsWith('Employee session restored,')
                  ? current
                  : `Linked to ${identity.email || 'the signed-in employee'} in Supabase.`);
              }
            }
          } catch (error) {
            if (active) setCompanyDeviceStatus(`Saved employee session could not be restored. ${error instanceof Error ? error.message : ''}`.trim());
          }
        }
        if (active) setSessionRestored(true);
      } catch (error) {
        if (!active) return;
        setPushStatus(`Saved device setup could not be restored. Register again. ${error instanceof Error ? error.message : ''}`.trim());
        setApiUrl(process.env.EXPO_PUBLIC_API_URL ?? '');
        setSessionRestored(true);
      }
    })();
    return () => { active = false; };
  }, []);

  const postLocationUpdate = useCallback(async (incidentId: string, locationPayload: Record<string, unknown> | null, status: string) => {
    try {
      if (!normalizedApiUrl) throw new Error('Enter the local server address first.');
      const response = await fetch(`${normalizedApiUrl}/api/incidents/${encodeURIComponent(incidentId)}/location`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ device: pushToken, locationStatus: status, location: locationPayload, reportKind: 'acknowledgement' }),
      });
      if (!response.ok) throw new Error(`Server returned ${response.status}`);
    } catch (error) {
      setLocationError((current) => [current, `Location update could not reach the server: ${error instanceof Error ? error.message : 'network error'}`].filter(Boolean).join('\n'));
    }
  }, [normalizedApiUrl, pushToken]);

  const handleIncidentOpen = useCallback(async (incoming: Incident, existingAcknowledgedAt: string | null = null, serverNow: string | null = null) => {
    setResolvedNotice(null);
    setIncident(incoming);
    setActiveIncidentChoices([]);
    setAcknowledgementState('pending');
    setAcknowledgementError(null);
    setAcknowledgedAt(null);
    setLocation(null);
    setLocationError(null);
    setLocationState('waiting');
    setSafeReportState('not_reported');
    setSafeReportMessage(null);
    setSafeReportedAt(null);
    setTrackingMessage(null);

    const parsedServerNow = serverNow ? Date.parse(serverNow) : Number.NaN;
    if (Number.isFinite(parsedServerNow)) serverClockOffsetMs.current = parsedServerNow - Date.now();

    if (existingAcknowledgedAt) {
      setAcknowledgementState('confirmed');
      setAcknowledgedAt(Date.parse(existingAcknowledgedAt));
      setLocationState('not_requested');
      setTrackingState(incoming.source === 'supabase'
        ? 'not_started'
        : await isIncidentLocationTaskRunning(incoming.id) ? 'active' : 'not_started');
      return;
    }

    if (incoming.source === 'supabase') {
      setAcknowledgementState('required');
      setLocationState('not_requested');
      setTrackingState('not_started');
      return;
    }

    const acknowledgement = await postIncidentAcknowledgement({
      apiUrl: normalizedApiUrl,
      incidentId: incoming.id,
      device: pushToken,
    });
    if (!acknowledgement.ok) {
      setAcknowledgementState('failed');
      setLocationState('not_requested');
      setAcknowledgementError(`Bouncer could not confirm your acknowledgement. Instructions remain available; tell management so they can account for you. ${acknowledgement.error}`);
      return;
    }
    setAcknowledgementState('confirmed');
    setAcknowledgementError(null);
    setAcknowledgedAt(Date.parse(acknowledgement.acknowledgedAt));
    if (acknowledgement.serverNow) {
      const acknowledgedServerNow = Date.parse(acknowledgement.serverNow);
      if (Number.isFinite(acknowledgedServerNow)) serverClockOffsetMs.current = acknowledgedServerNow - Date.now();
    }
    setLocationState('permission');
    setTrackingState('not_started');

    try {
      const permission = await Location.requestForegroundPermissionsAsync();
      if (permission.status !== 'granted') {
        setLocationState('denied');
        await postLocationUpdate(incoming.id, null, 'denied');
      } else {
        const reading = await getFreshLocation<Location.LocationObject, Location.LocationOptions>({
          getCurrentPositionAsync: (options: Location.LocationOptions) => Location.getCurrentPositionAsync(options),
          watchPositionAsync: (options: Location.LocationOptions, onLocation: Location.LocationCallback, onError?: Location.LocationErrorCallback) => Location.watchPositionAsync(options, onLocation, onError),
          options: { accuracy: Location.Accuracy.High, timeInterval: 1_000, distanceInterval: 0 },
        });
        setLocation(reading);
        setLocationState('ready');
        const locationPayload = {
          latitude: reading.coords.latitude,
          longitude: reading.coords.longitude,
          accuracyMeters: reading.coords.accuracy,
          capturedAt: new Date(reading.timestamp + serverClockOffsetMs.current).toISOString(),
        };
        await postLocationUpdate(incoming.id, locationPayload, 'available');
      }
    } catch (error) {
      setLocationState('error');
      setLocationError(error instanceof Error ? error.message : 'Location could not be read.');
      await postLocationUpdate(incoming.id, null, 'unavailable');
    }
  }, [normalizedApiUrl, postLocationUpdate, pushToken]);

  const retryAcknowledgement = async () => {
    if (!incident) return;
    setAcknowledgementState('pending');
    setAcknowledgementError(null);
    if (incident.source === 'supabase') {
      try {
        if (!employeeRegistrar.current) throw new Error('Sign in with the linked employee account again.');
        const confirmedAt = await employeeRegistrar.current.acknowledgeIncident(incident.id);
        setAcknowledgementState('confirmed');
        setAcknowledgementError(null);
        setAcknowledgedAt(Date.parse(confirmedAt));
      } catch (error) {
        setAcknowledgementState('failed');
        setAcknowledgementError(`Bouncer could not confirm your acknowledgement. Tell management so they can account for you. ${error instanceof Error ? error.message : ''}`);
      }
      return;
    }
    const acknowledgement = await postIncidentAcknowledgement({
      apiUrl: normalizedApiUrl,
      incidentId: incident.id,
      device: pushToken,
    });
    if (!acknowledgement.ok) {
      setAcknowledgementState('failed');
      setAcknowledgementError(`Bouncer could not confirm your acknowledgement. Instructions remain available; tell management so they can account for you. ${acknowledgement.error}`);
      return;
    }
    setAcknowledgementState('confirmed');
    setAcknowledgementError(null);
    setAcknowledgedAt(Date.parse(acknowledgement.acknowledgedAt));
    if (acknowledgement.serverNow) {
      const acknowledgedServerNow = Date.parse(acknowledgement.serverNow);
      if (Number.isFinite(acknowledgedServerNow)) serverClockOffsetMs.current = acknowledgedServerNow - Date.now();
    }
    setLocationState('not_requested');
  };

  const acknowledgeCurrentIncident = async () => {
    if (!incident || incident.source !== 'supabase' || acknowledgementState !== 'required') return;
    setAcknowledgementState('pending');
    setAcknowledgementError(null);
    try {
      if (!employeeRegistrar.current) throw new Error('The signed-in employee session is unavailable. Sign in again or tell management.');
      const confirmedAt = await employeeRegistrar.current.acknowledgeIncident(incident.id);
      setAcknowledgementState('confirmed');
      setAcknowledgedAt(Date.parse(confirmedAt));
    } catch (error) {
      setAcknowledgementState('failed');
      setAcknowledgementError(`Your instructions are available, but Bouncer could not confirm your acknowledgement. Tell management so they can account for you. ${error instanceof Error ? error.message : ''}`);
    }
  };

  const enableIncidentLocation = async () => {
    if (!incident || acknowledgementState !== 'confirmed' || !pushToken) return;
    setTrackingState('starting');
    setTrackingMessage('Checking Android location permissions. If granted, Bouncer shares intermittent reports only while this incident is active.');
    try {
      const result = await startIncidentLocationTask(incident.id, normalizedApiUrl, pushToken);
      if (result.status === 'permission_denied') {
        setTrackingState('permission_denied');
        await postTrackingState(incident.id, 'permission_denied');
        setTrackingMessage('Location is not shared. Your acknowledgement remains recorded. To share, open Android app settings, choose Permissions > Location > Allow all the time, then return and tap Enable incident location sharing.');
        return;
      }
      setTrackingState('active');
      setTrackingMessage('Location sharing is active for this incident. Android may vary the report interval; management can see the latest report time and accuracy.');
    } catch (error) {
      setTrackingState('error');
      setTrackingMessage(`Location sharing could not start. Your acknowledgement remains recorded; tell management so they can account for you. ${error instanceof Error ? error.message : ''}`);
    }
  };

  const disableIncidentLocation = async () => {
    if (!incident) return;
    await stopIncidentLocationTask(incident.id, normalizedApiUrl, pushToken);
    setTrackingState('stopped');
    setTrackingMessage('Location sharing stopped. Tell management so they can account for you manually.');
  };

  const postTrackingState = async (incidentId: string, status: string) => {
    if (!normalizedApiUrl || !pushToken) return;
    await fetch(`${normalizedApiUrl}/api/incidents/${encodeURIComponent(incidentId)}/location`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ device: pushToken, trackingStatus: status }),
    });
  };

  const openIncidentData = useCallback((data: Record<string, unknown> | undefined) => {
    if (!data || typeof data.incidentId !== 'string') return;
    const incidentId = data.incidentId;
    if (data.source === 'supabase') {
      void (async () => {
        try {
          if (!employeeRegistrar.current) throw new Error('Your linked employee account could not be restored. Open Bouncer again or tell management.');
          const active = normalizeEmployeeIncidents(await employeeRegistrar.current.getActiveIncidents());
          const match = active.find((item) => item.id === incidentId);
          const terminalAction = getSupabaseTerminalAction(data);
          if (terminalAction && !match) {
            const current = activeIncidentRef.current;
            if (!current || (current.source === 'supabase' && current.id === incidentId)) {
              if (current?.id === incidentId) {
                setIncident(null);
                setTrackingState('stopped');
                setTrackingMessage('This incident has ended. Follow any further on-site instructions.');
                void stopIncidentLocationTask(incidentId, normalizedApiUrl, pushToken);
                handledIncidentIds.current.delete(incidentId);
              }
              setResolvedNotice(terminalAction === 'aborted'
                ? 'Management cancelled this incident. Follow any on-site instructions.'
                : 'Management ended this incident after assessing the hazard. Follow any on-site instructions.');
            }
            if (active.length > 1) setActiveIncidentChoices(active);
            else if (active.length === 1) {
              setActiveIncidentChoices([]);
              const next = active[0];
              handledIncidentIds.current.add(next.id);
              await handleIncidentOpen(next, next.acknowledgedAt);
            }
            return;
          }
          if (!match) throw new Error('This incident is no longer active for your account. Follow any instructions already received and contact management.');
          if (handledIncidentIds.current.has(match.id)) return;
          handledIncidentIds.current.add(match.id);
          await handleIncidentOpen(match, match.acknowledgedAt);
        } catch (error) {
          setPushStatus(`Could not load the incident from Bouncer. ${error instanceof Error ? error.message : ''}`.trim());
        }
      })();
      return;
    }
    if (data.action === 'resolved') {
      if (!activeIncidentRef.current || activeIncidentRef.current.id === incidentId) {
        setIncident(null);
        setResolvedNotice(`${typeof data.title === 'string' ? data.title : 'The incident'} has been resolved.`);
        setLocationState('waiting');
      }
      void stopIncidentLocationTask(incidentId, normalizedApiUrl, pushToken);
      setTrackingState('stopped');
      setTrackingMessage('The incident ended. Location sharing has stopped.');
      handledIncidentIds.current.delete(incidentId);
      void Notifications.clearLastNotificationResponseAsync();
      return;
    }
    if (handledIncidentIds.current.has(incidentId)) return;
    handledIncidentIds.current.add(incidentId);
    void handleIncidentOpen({
      id: incidentId,
      title: typeof data.title === 'string' ? data.title : 'Active incident',
      protocol: typeof data.protocol === 'string' ? data.protocol : DEFAULT_PROTOCOL,
      assemblyArea: parseAssemblyArea(data.assemblyArea),
    });
  }, [handleIncidentOpen, normalizedApiUrl, pushToken]);

  const openFromNotification = useCallback((response: Notifications.NotificationResponse | null) => {
    const data = response?.notification.request.content.data;
    openIncidentData(data);
    void Notifications.clearLastNotificationResponseAsync();
  }, [openIncidentData]);

  const refreshActiveIncident = useCallback(async () => {
    if (!sessionRestored) return;
    if (!normalizedApiUrl || !pushToken) {
      setActiveIncidentChecked(true);
      return;
    }

    setActiveIncidentChecked(false);
    const incidentAtRequestStart = activeIncidentRef.current?.id ?? null;
    const registrar = employeeRegistrar.current;
    try {
      const lookup = await loadActiveIncidentForSession(
        registrar ? async () => normalizeEmployeeIncidents(await registrar.getActiveIncidents()) : null,
        () => getActiveIncident({ apiUrl: normalizedApiUrl, device: pushToken }),
      );
      if (employeeRegistrar.current !== registrar) return;
      const current = activeIncidentRef.current;
      if (lookup.source === 'supabase') {
        const active = lookup.incidents;
        if (active.length > 1 && !active.some((item) => item.id === current?.id)) {
          setIncident(null);
          setActiveIncidentChoices(active);
        } else {
          setActiveIncidentChoices([]);
          const selected = active.find((item) => item.id === current?.id) ?? active[0];
          if (!handledIncidentIds.current.has(selected.id)) {
            handledIncidentIds.current.add(selected.id);
            await handleIncidentOpen(selected, selected.acknowledgedAt);
          }
        }
        return;
      }
      setActiveIncidentChoices([]);
      const result = lookup.result;
      if (current?.source === 'supabase' && registrar && current.id === incidentAtRequestStart) {
        setTrackingState('stopped');
        setIncident(null);
        setResolvedNotice(`${current.title} is no longer active on the server. Check with management if you need help.`);
        handledIncidentIds.current.delete(current.id);
      }
      if (!result.ok) {
        if (!registrar || (current && current.source !== 'supabase')) {
          setPushStatus(`Could not check for an active demo incident. ${result.error}`);
        }
        return;
      }

      if (result.serverNow) {
        const serverNowMs = Date.parse(result.serverNow);
        if (Number.isFinite(serverNowMs)) serverClockOffsetMs.current = serverNowMs - Date.now();
      }
      if (!result.incident) {
        void stopIncidentLocationTask(undefined, normalizedApiUrl, pushToken);
        if (current && current.source !== 'supabase' && current.id === incidentAtRequestStart) {
          setTrackingState('stopped');
          setIncident(null);
          setResolvedNotice(`${current.title} is no longer active on the server. Check with management if you need help.`);
          handledIncidentIds.current.delete(current.id);
        }
        return;
      }
      const active = result.incident as Incident;
      if (typeof active.id !== 'string' || typeof active.title !== 'string' || typeof active.protocol !== 'string') {
        setPushStatus('The server returned an invalid active demo incident. Ask management to check the admin page.');
        return;
      }
      if (!handledIncidentIds.current.has(active.id)) {
        handledIncidentIds.current.add(active.id);
        await handleIncidentOpen(active, result.acknowledgedAt, result.serverNow);
      }
    } catch (error) {
      if (employeeRegistrar.current === registrar) {
        setPushStatus(`Could not check your active Bouncer incident. ${error instanceof Error ? error.message : ''}`.trim());
      }
    } finally {
      if (employeeRegistrar.current === registrar) setActiveIncidentChecked(true);
    }
  }, [handleIncidentOpen, normalizedApiUrl, pushToken, sessionRestored]);

  useEffect(() => {
    if (!sessionRestored) return;
    void refreshActiveIncident();
  }, [refreshActiveIncident, sessionRestored]);

  useEffect(() => {
    if (!sessionRestored) return;
    const subscription = Notifications.addNotificationResponseReceivedListener(openFromNotification);
    void Notifications.getLastNotificationResponseAsync().then(openFromNotification);
    return () => subscription.remove();
  }, [openFromNotification, sessionRestored]);

  useEffect(() => {
    const subscription = Notifications.addNotificationReceivedListener((notification) => {
      openIncidentData(notification.request.content.data);
    });
    return () => subscription.remove();
  }, [openIncidentData]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void refreshActiveIncident();
    });
    return () => subscription.remove();
  }, [refreshActiveIncident]);

  const registerForPush = async () => {
    if (!normalizedApiUrl) {
      setPushStatus('Enter the local server address first.');
      return;
    }
    if (isRunningInExpoGo()) {
      setPushStatus('Remote notifications need the Bouncer development build. Expo Go on Android does not support remote push; install the development APK first.');
      return;
    }
    setBusy(true);
    setPushStatus('Setting up Android notifications…');
    try {
      await incidentSessionStore.saveApiUrl(normalizedApiUrl);
      if (Platform.OS === 'android') {
        await Notifications.setNotificationChannelAsync('incidents', {
          name: 'Incident alerts',
          importance: AndroidImportance.MAX,
          vibrationPattern: [0, 500, 250, 500],
          lightColor: '#c92a2a',
        });
      }
      const current = await Notifications.getPermissionsAsync();
      const permission = current.granted ? current : await Notifications.requestPermissionsAsync();
      if (!permission.granted) throw new Error('Notification permission was not granted.');
      if (!projectId) throw new Error('EAS project ID is not configured yet. Complete the EAS setup step first.');
      const result = await Notifications.getExpoPushTokenAsync({ projectId });
      const response = await fetch(`${normalizedApiUrl}/api/devices/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: result.data, platform: Platform.OS, deviceName: Constants.deviceName ?? 'Android device' }),
      });
      if (!response.ok) throw new Error(`Device registration failed with HTTP ${response.status}.`);
      await incidentSessionStore.savePushToken(result.data);
      setApiUrl(normalizedApiUrl);
      setPushStatus('Registered with the local prototype server.');
      setPushToken(result.data);
    } catch (error) {
      setPushStatus(error instanceof Error ? error.message : 'Push registration failed.');
    } finally {
      setBusy(false);
    }
  };

  const sendTestIncident = async () => {
    if (!normalizedApiUrl) {
      setPushStatus('Enter the local server address first.');
      return;
    }
    setBusy(true);
    setPushStatus('Sending test incident…');
    try {
      const response = await fetch(`${normalizedApiUrl}/api/incidents/test`, { method: 'POST' });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? `Server returned ${response.status}`);
      setPushStatus(`Test incident sent to ${result.sent} registered device(s).`);
    } catch (error) {
      setPushStatus(error instanceof Error ? error.message : 'Could not send test incident.');
    } finally {
      setBusy(false);
    }
  };

  const linkCompanyEmployee = async () => {
    if (!normalizedApiUrl || !pushToken) {
      setCompanyDeviceStatus('Set up incident notifications first so this phone has a push token to register.');
      return;
    }
    if (Platform.OS !== 'android') {
      setCompanyDeviceStatus('Company device linking is available for Android in this MVP slice.');
      return;
    }
    setBusy(true);
    setCompanyDeviceStatus('Signing in and linking this phone to the employee account…');
    try {
      const configResponse = await fetch(`${normalizedApiUrl}/api/admin/config`, { cache: 'no-store' });
      const config = await configResponse.json();
      if (!configResponse.ok || !config.enabled) throw new Error('Supabase sign-in is not configured on the local server.');
      const registrar = createEmployeeDeviceRegistrar({
        url: resolveSupabaseUrlForDevice(config.url, normalizedApiUrl),
        publicKey: config.publicKey,
        sessionStore: SecureStore,
      });
      let identity = await registrar.loadSession();
      if (!identity) {
        identity = await registrar.signIn({ email: employeeEmail, password: employeePassword });
      }
      await registrar.registerDevice({
        expoPushToken: pushToken,
        platform: Platform.OS,
        deviceName: Constants.deviceName ?? 'Android phone',
      });
      employeeRegistrar.current = registrar;
      setEmployeeEmail(identity.email);
      setEmployeePassword('');
      setCompanyEmployeeLinked(true);
      setCompanyDeviceStatus(`Linked to ${identity.email || 'the signed-in employee'} in Supabase. Active incidents will appear here when available.`);
      void refreshActiveIncident();
    } catch (error) {
      setCompanyDeviceStatus(error instanceof Error ? error.message : 'Could not link this phone to the employee account.');
    } finally {
      setBusy(false);
    }
  };

  const unlinkCompanyEmployee = async () => {
    if (!employeeRegistrar.current || !pushToken) return;
    setBusy(true);
    setCompanyDeviceStatus('Revoking this phone registration and signing out…');
    try {
      await employeeRegistrar.current.signOut({ expoPushToken: pushToken });
      employeeRegistrar.current = null;
      setCompanyEmployeeLinked(false);
      setEmployeeEmail('');
      setCompanyDeviceStatus('Signed out. This phone registration is inactive for future incident delivery.');
    } catch (error) {
      setCompanyDeviceStatus(error instanceof Error ? error.message : 'Could not revoke this phone registration.');
    } finally {
      setBusy(false);
    }
  };

  const reportSafe = async () => {
    if (!incident || safeReportState === 'checking' || safeReportState === 'sending') return;
    if (!normalizedApiUrl) {
      setSafeReportState('not_confirmed');
      setSafeReportMessage('No server connection is configured. Your report was not recorded; tell management.');
      return;
    }
    if (!incident.assemblyArea) {
      setSafeReportState('not_confirmed');
      setSafeReportMessage(describeSafeReportReason('assembly_area_unconfigured'));
      return;
    }
    setSafeReportState('checking');
    setSafeReportMessage('Requesting a fresh location check…');
    try {
      const permission = await Location.requestForegroundPermissionsAsync();
      if (permission.status !== 'granted') {
        await submitSafeReport(incident, false, null);
        return;
      }

      const reading = await getFreshLocation<Location.LocationObject, Location.LocationOptions>({
        getCurrentPositionAsync: (options: Location.LocationOptions) => Location.getCurrentPositionAsync(options),
        watchPositionAsync: (options: Location.LocationOptions, onLocation: Location.LocationCallback, onError?: Location.LocationErrorCallback) => Location.watchPositionAsync(options, onLocation, onError),
        options: { accuracy: Location.Accuracy.Highest, timeInterval: 1_000, distanceInterval: 0 },
      });
      const locationPayload = {
        latitude: reading.coords.latitude,
        longitude: reading.coords.longitude,
        accuracyMeters: reading.coords.accuracy,
        capturedAt: new Date(reading.timestamp + serverClockOffsetMs.current).toISOString(),
      };
      const check = evaluateAssemblyAreaReport({
        incidentActive: true,
        acknowledged: acknowledgedAt !== null,
        locationPermissionGranted: true,
        locationTimestampMs: reading.timestamp,
        nowMs: Date.now(),
        latitude: reading.coords.latitude,
        longitude: reading.coords.longitude,
        accuracyMeters: reading.coords.accuracy,
        assemblyArea: incident.assemblyArea,
      });
      if (!check.accepted) {
        await submitSafeReport(incident, true, locationPayload, check.reason);
        return;
      }

      setSafeReportState('sending');
      setSafeReportMessage('Location check passed. Sending your report…');
      const response = await fetch(`${normalizedApiUrl}/api/incidents/${encodeURIComponent(incident.id)}/report-safe`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ device: pushToken, locationPermissionGranted: true, location: locationPayload }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? `Server returned ${response.status}`);
      if (result.report?.status !== 'employee_reported_safe') {
        setSafeReportState('not_confirmed');
        setSafeReportMessage(describeSafeReportReason(result.report?.reason));
        return;
      }
      setSafeReportedAt(result.report.reportedAt ?? new Date().toISOString());
      setSafeReportState('reported');
      setSafeReportMessage('Bouncer recorded your report. It reflects your action and location check, not manager verification.');
    } catch (error) {
      setSafeReportState('not_confirmed');
      setSafeReportMessage(`Bouncer could not confirm your report. Stay with the group and tell management. ${error instanceof Error ? error.message : 'Location check failed.'}`);
    }
  };

  const submitSafeReport = async (
    activeIncident: Incident,
    locationPermissionGranted: boolean,
    locationPayload: Record<string, unknown> | null,
    localReason?: string,
  ) => {
    if (!normalizedApiUrl) {
      setSafeReportState('not_confirmed');
      setSafeReportMessage('No server connection is configured. Your report was not recorded; tell management.');
      return;
    }
    setSafeReportState('sending');
    try {
      const response = await fetch(`${normalizedApiUrl}/api/incidents/${encodeURIComponent(activeIncident.id)}/report-safe`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ device: pushToken, locationPermissionGranted, location: locationPayload }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? `Server returned ${response.status}`);
      setSafeReportState('not_confirmed');
      setSafeReportMessage(describeSafeReportReason(result.report?.reason ?? localReason));
    } catch (error) {
      setSafeReportState('not_confirmed');
      setSafeReportMessage(`Bouncer could not confirm your report. Stay with the group and tell management. ${error instanceof Error ? error.message : 'Request failed.'}`);
    }
  };

  const selectActiveIncident = async (selected: Incident) => {
    handledIncidentIds.current.add(selected.id);
    await handleIncidentOpen(selected, selected.acknowledgedAt);
  };

  if (activeIncidentChoices.length > 1 && !incident) {
    return (
      <View style={styles.container}>
        <StatusBar style="dark" />
        <ScrollView contentContainerStyle={styles.content}>
          <Text style={styles.eyebrow}>ACTIVE INCIDENTS</Text>
          <Text style={styles.title}>Choose an incident</Text>
          <Text style={styles.body}>You have more than one active incident assigned to your employee account. Open each relevant instruction set and contact management if these incidents overlap.</Text>
          {activeIncidentChoices.map((item) => (
            <Pressable key={item.id} accessibilityRole="button" onPress={() => void selectActiveIncident(item)} style={styles.readyCard}>
              <View style={styles.indicator} />
              <View style={styles.cardText}>
                <Text style={styles.cardTitle}>{item.title}</Text>
                <Text style={styles.body}>{item.protocol}</Text>
              </View>
            </Pressable>
          ))}
        </ScrollView>
      </View>
    );
  }

  if (incident) {
    return (
      <View style={styles.container}>
        <StatusBar style="dark" />
        <ScrollView contentContainerStyle={styles.content}>
          <Text style={styles.eyebrow}>ACTIVE INCIDENT</Text>
          <Text style={styles.title}>{incident.title}</Text>
          <View style={styles.ackCard}>
            <View style={styles.indicator} />
            <View style={styles.cardText}>
              <Text style={styles.cardTitle}>
                {acknowledgementState === 'required' ? 'Action required' : acknowledgementState === 'confirmed' ? 'Acknowledged' : acknowledgementState === 'pending' ? 'Sending acknowledgement…' : 'Acknowledgement not confirmed'}
              </Text>
              <Text style={styles.body}>
                {acknowledgementState === 'required'
                  ? 'Read the instructions, then acknowledge that you are taking action.'
                  : acknowledgementState === 'confirmed'
                  ? `Server confirmed at ${acknowledgedAt ? new Date(acknowledgedAt).toLocaleTimeString() : ''}.`
                  : acknowledgementState === 'pending'
                    ? 'Waiting for Bouncer to confirm receipt.'
                    : 'Follow the instructions and tell management so they can account for you.'}
              </Text>
              {acknowledgementError ? <Text style={styles.error}>{acknowledgementError}</Text> : null}
              {acknowledgementState === 'required' ? (
                <Pressable accessibilityRole="button" onPress={() => void acknowledgeCurrentIncident()} style={styles.retryButton}>
                  <Text style={styles.retryButtonText}>Acknowledge and take action</Text>
                </Pressable>
              ) : null}
              {acknowledgementState === 'failed' ? (
                <Pressable accessibilityRole="button" onPress={() => void retryAcknowledgement()} style={styles.retryButton}>
                  <Text style={styles.retryButtonText}>Retry acknowledgement</Text>
                </Pressable>
              ) : null}
            </View>
          </View>
          <View style={styles.protocolCard}>
            <Text style={styles.sectionLabel}>RESPONSE INSTRUCTIONS</Text>
            <Text style={styles.protocolTitle}>{incident.title}</Text>
            <Text style={styles.body}>{incident.protocol}</Text>
          </View>
          {incident.source === 'supabase' ? (
            <View style={styles.locationCard}>
              <Text style={styles.sectionLabel}>LOCATION AND ASSEMBLY REPORTING</Text>
              <Text style={styles.body}>This incident is using the authenticated Bouncer service. Location reporting and Report safe are not connected for this incident yet. Follow the instructions and tell management when you reach the assembly point so they can account for you manually.</Text>
            </View>
          ) : <>
          <View style={styles.locationCard}>
            <Text style={styles.sectionLabel}>LOCATION UPDATE</Text>
            <Text style={styles.locationTitle}>{locationStateLabel(locationState)}</Text>
            {location ? <Text style={styles.coordinate}>{location.coords.latitude.toFixed(6)}, {location.coords.longitude.toFixed(6)}</Text> : null}
            {locationError ? <Text style={styles.error}>{locationError}</Text> : null}
            {locationState === 'denied' ? <Text style={styles.body}>Manual check is required because location permission was denied.</Text> : null}
            <Text style={styles.privacyNote}>
              {acknowledgementState === 'failed'
                ? 'No location was requested because the server has not confirmed your acknowledgement.'
                : Platform.OS === 'android'
                  ? 'The one-time reading above is sent after acknowledgement. Intermittent background sharing is a separate choice and only runs during this active incident.'
                  : 'The one-time reading above is sent after acknowledgement. Background incident sharing is not available in this prototype on this platform.'}
            </Text>
            {Platform.OS === 'android' && acknowledgementState === 'confirmed' && trackingState !== 'active' ? (
              <Text style={styles.privacyNote}>Optional: enable intermittent reports during this incident. Android may ask you to allow location all the time. If you decline, your acknowledgement stays recorded and management will use manual follow-up.</Text>
            ) : null}
            {trackingState === 'active' && !trackingMessage ? <Text style={styles.reportedText}>Incident location sharing is active.</Text> : null}
            {trackingMessage ? <Text accessibilityLiveRegion="polite" style={trackingState === 'active' ? styles.reportedText : styles.safeReportMessage}>{trackingMessage}</Text> : null}
            {Platform.OS === 'android' && trackingState === 'permission_denied' ? (
              <Pressable accessibilityRole="button" onPress={() => {
                void Linking.openSettings().catch(() => {
                  setTrackingMessage('Open Android Settings > Apps > Bouncer > Permissions > Location, then return and try again. Your acknowledgement remains recorded.');
                });
              }} style={styles.retryButton}>
                <Text style={styles.retryButtonText}>Open Android app settings</Text>
              </Pressable>
            ) : null}
            {acknowledgementState === 'confirmed' && trackingState !== 'active' ? (
              <Pressable accessibilityRole="button" disabled={trackingState === 'starting'} onPress={() => void enableIncidentLocation()} style={[styles.safeButton, trackingState === 'starting' && styles.disabledButton]}>
                <Text style={styles.safeButtonText}>{trackingState === 'starting' ? 'Starting location sharing…' : 'Enable incident location sharing'}</Text>
              </Pressable>
            ) : null}
            {Platform.OS === 'android' && trackingState === 'active' ? (
              <Pressable accessibilityRole="button" onPress={() => void disableIncidentLocation()} style={styles.retryButton}>
                <Text style={styles.retryButtonText}>Stop location sharing</Text>
              </Pressable>
            ) : null}
          </View>
          <View style={styles.safeCard}>
            <Text style={styles.sectionLabel}>ASSEMBLY POINT</Text>
            <Text style={styles.body}>
              {incident.assemblyArea
                ? `Report only when you have reached the assembly point. The app checks your current location against a ${incident.assemblyArea.radiusMeters} m area.`
                : 'No assembly area was configured for this test incident. Follow the instructions and tell management when you arrive.'}
            </Text>
            {safeReportMessage ? <Text accessibilityLiveRegion="polite" style={safeReportState === 'reported' ? styles.reportedText : styles.safeReportMessage}>{safeReportMessage}</Text> : null}
            {safeReportedAt ? <Text style={styles.body}>Report recorded at {new Date(safeReportedAt).toLocaleTimeString()}.</Text> : null}
            <Pressable
              accessibilityRole="button"
              disabled={safeReportState === 'checking' || safeReportState === 'sending' || safeReportState === 'reported'}
              onPress={() => void reportSafe()}
              style={[styles.safeButton, (safeReportState === 'checking' || safeReportState === 'sending' || safeReportState === 'reported') && styles.disabledButton]}
            >
              <Text style={styles.safeButtonText}>{safeReportState === 'reported' ? 'Report recorded' : safeReportState === 'checking' ? 'Checking location…' : 'Report safe at assembly point'}</Text>
            </Pressable>
          </View>
          </>}
        </ScrollView>
      </View>
    );
  }

  if (!activeIncidentChecked) {
    return (
      <View style={styles.container}>
        <StatusBar style="dark" />
        <View style={styles.content}>
          <Text style={styles.eyebrow}>BOUNCER</Text>
          <Text style={styles.title}>Checking incident status…</Text>
          <Text style={styles.body}>Bouncer is checking whether there is an active incident for this device.</Text>
        </View>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <StatusBar style="dark" />
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={styles.eyebrow}>ANDROID DEVICE SPIKE</Text>
        <Text style={styles.title}>Bouncer</Text>
        {resolvedNotice ? <View style={styles.resolvedCard}><Text style={styles.resolvedText}>{resolvedNotice}</Text></View> : null}
        <Text style={styles.description}>Register this Android device and test the incident response flow. When an incident is active, Bouncer opens its instructions here.</Text>
        <View style={styles.readyCard}>
          <View style={styles.indicator} />
          <View style={styles.cardText}>
            <Text style={styles.cardTitle}>{pushToken ? 'Push token registered' : 'App is running'}</Text>
            <Text style={styles.body}>{pushStatus}</Text>
          </View>
        </View>
        <Text style={styles.sectionLabel}>LOCAL SERVER ADDRESS</Text>
        <TextInput accessibilityLabel="Local server address" autoCapitalize="none" autoCorrect={false} editable={sessionRestored && !busy} keyboardType="url" onChangeText={setApiUrl} style={styles.input} value={apiUrl} />
        <Pressable accessibilityRole="button" disabled={busy || !sessionRestored} onPress={registerForPush} style={[styles.primaryButton, (busy || !sessionRestored) && styles.disabledButton]}>
          <Text style={styles.primaryButtonText}>{busy ? 'Please wait…' : pushToken ? 'Register device again' : 'Enable incident notifications'}</Text>
        </Pressable>
        <Pressable accessibilityRole="button" disabled={busy || !sessionRestored || !pushToken} onPress={sendTestIncident} style={[styles.secondaryButton, (busy || !sessionRestored || !pushToken) && styles.disabledButton]}>
          <Text style={styles.secondaryButtonText}>Send test incident to this device</Text>
        </Pressable>
        <View style={styles.employeeLinkCard}>
          <Text style={styles.cardTitle}>Link company employee account</Text>
          <Text style={styles.body}>This associates the phone with your employee account so Bouncer can retrieve your active incident instructions and record your acknowledgement.</Text>
          <Text style={styles.body}>Local test only: use a synthetic Supabase account. The local development connection uses HTTP and must not carry a real company password.</Text>
          {!companyEmployeeLinked ? <>
            <TextInput accessibilityLabel="Employee work email" autoCapitalize="none" autoComplete="email" autoCorrect={false} editable={!busy} keyboardType="email-address" onChangeText={setEmployeeEmail} placeholder="Employee work email" style={styles.input} value={employeeEmail} />
            <TextInput accessibilityLabel="Employee password" autoCapitalize="none" autoComplete="password" editable={!busy} onChangeText={setEmployeePassword} placeholder="Employee password" secureTextEntry style={styles.input} value={employeePassword} />
            <Pressable accessibilityRole="button" disabled={busy || !sessionRestored || !pushToken} onPress={linkCompanyEmployee} style={[styles.secondaryButton, (busy || !sessionRestored || !pushToken) && styles.disabledButton]}>
              <Text style={styles.secondaryButtonText}>Sign in and link phone</Text>
            </Pressable>
          </> : <Pressable accessibilityRole="button" disabled={busy || !pushToken} onPress={unlinkCompanyEmployee} style={[styles.secondaryButton, (busy || !pushToken) && styles.disabledButton]}>
            <Text style={styles.secondaryButtonText}>Sign out and unlink this phone</Text>
          </Pressable>}
          <Text accessibilityRole="text" style={styles.body}>{companyDeviceStatus}</Text>
        </View>
        <Text style={styles.footerNote}>The development server must be running on this computer and reachable over the same Wi‑Fi network. This local prototype is not authenticated or suitable for production.</Text>
      </ScrollView>
    </View>
  );
}

function locationStateLabel(state: LocationState) {
  switch (state) {
    case 'not_requested': return 'Location not requested';
    case 'permission': return 'Requesting location permission…';
    case 'reading': return 'Reading current location…';
    case 'ready': return 'Location reading sent with acknowledgement';
    case 'denied': return 'Denied access';
    case 'error': return 'Location unavailable';
    default: return 'Waiting for incident to open';
  }
}

function parseAssemblyArea(value: unknown): AssemblyArea | null {
  if (!value || typeof value !== 'object') return null;
  const area = value as Partial<AssemblyArea>;
  if (!Number.isFinite(area.latitude) || !Number.isFinite(area.longitude) || !Number.isFinite(area.radiusMeters)) return null;
  return { latitude: area.latitude!, longitude: area.longitude!, radiusMeters: area.radiusMeters! };
}

function describeSafeReportReason(reason?: string): string {
  switch (reason) {
    case 'location_unavailable': return 'Location permission is unavailable. Your report was not recorded; tell management so they can check on you.';
    case 'assembly_area_unconfigured': return 'The assembly area is not configured. Your report was not recorded; tell management.';
    case 'location_stale': return 'The location reading was too old. Try the check again or tell management.';
    case 'outside_assembly_area': return 'The location check places you outside the assembly area. Continue to the assembly point and try again.';
    case 'location_uncertain': return 'The location reading is too uncertain to confirm the assembly area. Stay with the group and tell management.';
    case 'acknowledgement_required': return 'Open and acknowledge the incident before reporting at the assembly point.';
    case 'incident_not_active': return 'This incident is no longer active.';
    default: return 'Your location could not confirm the assembly point. Stay with the group and tell management.';
  }
}

const styles = StyleSheet.create({
  container: { backgroundColor: '#f5f7fa', flex: 1 },
  content: { alignSelf: 'center', flexGrow: 1, justifyContent: 'center', maxWidth: 480, padding: 24, width: '100%' },
  eyebrow: { color: '#58708b', fontSize: 12, fontWeight: '700', letterSpacing: 1.4, marginBottom: 10 },
  title: { color: '#14283f', fontSize: 38, fontWeight: '700', marginBottom: 10 },
  description: { color: '#52677c', fontSize: 16, lineHeight: 24, marginBottom: 24 },
  readyCard: { alignItems: 'center', backgroundColor: '#ffffff', borderColor: '#e1e8ef', borderRadius: 16, borderWidth: 1, flexDirection: 'row', marginBottom: 18, padding: 18 },
  resolvedCard: { backgroundColor: '#e1f3e9', borderRadius: 12, marginBottom: 18, padding: 14 },
  resolvedText: { color: '#17603d', fontSize: 15, fontWeight: '600' },
  ackCard: { alignItems: 'center', backgroundColor: '#ffffff', borderColor: '#d8e8df', borderRadius: 16, borderWidth: 1, flexDirection: 'row', marginBottom: 16, padding: 18 },
  indicator: { backgroundColor: '#20845a', borderRadius: 8, height: 14, marginRight: 14, width: 14 },
  cardText: { flex: 1 },
  cardTitle: { color: '#14283f', fontSize: 17, fontWeight: '600', marginBottom: 5 },
  body: { color: '#52677c', fontSize: 14, lineHeight: 21 },
  retryButton: { alignSelf: 'flex-start', marginTop: 8, paddingVertical: 6 },
  retryButtonText: { color: '#176c9c', fontSize: 14, fontWeight: '700' },
  primaryButton: { alignItems: 'center', backgroundColor: '#176c9c', borderRadius: 12, marginTop: 14, paddingHorizontal: 18, paddingVertical: 16 },
  primaryButtonText: { color: '#ffffff', fontSize: 16, fontWeight: '700' },
  secondaryButton: { alignItems: 'center', backgroundColor: '#e4eef5', borderRadius: 12, marginTop: 10, paddingHorizontal: 18, paddingVertical: 16 },
  secondaryButtonText: { color: '#176083', fontSize: 16, fontWeight: '700' },
  disabledButton: { opacity: 0.5 },
  footerNote: { color: '#687c90', fontSize: 13, lineHeight: 20, marginTop: 18 },
  employeeLinkCard: { backgroundColor: '#ffffff', borderColor: '#e1e8ef', borderRadius: 16, borderWidth: 1, gap: 10, marginTop: 24, padding: 18 },
  input: { backgroundColor: '#ffffff', borderColor: '#d7e0e9', borderRadius: 10, borderWidth: 1, color: '#14283f', fontSize: 15, padding: 12 },
  protocolCard: { backgroundColor: '#ffffff', borderColor: '#e1e8ef', borderRadius: 16, borderWidth: 1, marginBottom: 16, padding: 18 },
  sectionLabel: { color: '#58708b', fontSize: 11, fontWeight: '700', letterSpacing: 1.1, marginBottom: 10 },
  protocolTitle: { color: '#14283f', fontSize: 17, fontWeight: '600', marginBottom: 8 },
  locationCard: { backgroundColor: '#ffffff', borderColor: '#e1e8ef', borderRadius: 16, borderWidth: 1, marginBottom: 20, padding: 18 },
  safeCard: { backgroundColor: '#ffffff', borderColor: '#c9dbe8', borderRadius: 16, borderWidth: 1, marginBottom: 20, padding: 18 },
  safeButton: { alignItems: 'center', backgroundColor: '#176c9c', borderRadius: 12, marginTop: 16, paddingHorizontal: 18, paddingVertical: 16 },
  safeButtonText: { color: '#ffffff', fontSize: 16, fontWeight: '700', textAlign: 'center' },
  safeReportMessage: { color: '#765100', fontSize: 14, lineHeight: 21, marginTop: 12 },
  reportedText: { color: '#17603d', fontSize: 14, lineHeight: 21, marginTop: 12 },
  locationTitle: { color: '#14283f', fontSize: 16, fontWeight: '600', marginBottom: 8 },
  coordinate: { color: '#14283f', fontSize: 15, fontVariant: ['tabular-nums'], fontWeight: '600', marginBottom: 6 },
  error: { color: '#a63333', fontSize: 14, lineHeight: 21, marginTop: 6 },
  privacyNote: { color: '#687c90', fontSize: 12, lineHeight: 18, marginTop: 12 },
});
