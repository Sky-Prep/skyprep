export function callLogMatches(message, current) {
  if (message?.kind !== 'call') return false;
  const logged = message.meta?.call;
  if (!logged) return false;
  const callId = current?.callId || '';
  if (callId && logged.callId) return logged.callId === callId;
  return logged.callerId === current?.callerId
    && logged.type === (current?.video ? 'video' : 'voice')
    && (!current?.startedAt || new Date(message.createdAt).getTime() >= current.startedAt - 5000);
}

export function dedupeCallLogs(list) {
  const seen = new Set();
  return list.filter((message) => {
    if (message.kind !== 'call') return true;
    const callId = message.meta?.call?.callId;
    if (!callId) return true;
    if (seen.has(callId)) return false;
    seen.add(callId);
    return true;
  });
}
