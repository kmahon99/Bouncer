const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const EXPO_TOKEN_PATTERN = /^ExponentPushToken\[[A-Za-z0-9_-]+\]$/;

export function buildIncidentPushMessage({ token, incidentId, notificationKind = 'incident', incidentStatus = null }) {
  if (typeof token !== 'string' || !EXPO_TOKEN_PATTERN.test(token)) {
    throw new Error('A registered Expo push token is required.');
  }
  if (typeof incidentId !== 'string' || !UUID_PATTERN.test(incidentId)) {
    throw new Error('A valid incident ID is required.');
  }
  if (notificationKind !== 'incident' && notificationKind !== 'resolution') {
    throw new Error('A supported incident notification kind is required.');
  }
  if (notificationKind === 'resolution' && !['resolved', 'aborted'].includes(incidentStatus)) {
    throw new Error('A terminal incident status is required for end notifications.');
  }
  const ended = notificationKind === 'resolution';
  return {
    to: token,
    sound: 'default',
    title: ended ? 'Bouncer incident ended' : 'Bouncer incident',
    body: ended ? 'Management has ended this incident. Follow any on-site instructions.' : 'Open Bouncer now and follow the incident instructions.',
    priority: 'high',
    channelId: 'incidents',
    data: ended
      ? { source: 'supabase', incidentId, action: incidentStatus }
      : { source: 'supabase', incidentId },
  };
}

export function classifyExpoBatch(tickets, expectedCount) {
  if (!Array.isArray(tickets)) return unknownResults(expectedCount, 'expo_response_invalid');
  if (tickets.length !== expectedCount) return unknownResults(expectedCount, 'expo_response_count_mismatch');

  return tickets.map((ticket) => {
    if (ticket?.status === 'ok' && typeof ticket.id === 'string' && ticket.id.length > 0 && ticket.id.length <= 200) {
      return { state: 'provider_accepted', ticketId: ticket.id, errorCode: null };
    }
    if (ticket?.status === 'error') {
      const candidate = ticket?.details?.error;
      const errorCode = typeof candidate === 'string' && /^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(candidate)
        ? candidate
        : 'expo_ticket_error';
      return { state: 'provider_failed', ticketId: null, errorCode };
    }
    return { state: 'provider_unknown', ticketId: null, errorCode: 'expo_response_invalid' };
  });
}

function unknownResults(count, errorCode) {
  return Array.from({ length: count }, () => ({ state: 'provider_unknown', ticketId: null, errorCode }));
}
