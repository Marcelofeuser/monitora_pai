const API_URL = process.env.EXPO_PUBLIC_API_URL?.replace(/\/+$/, '');

export type PairingResult = {
  token: string;
  pairingCode: string;
  joinUrl: string;
  expiresAt: string;
  childName?: string;
};

export type ConfirmPairingResult = {
  childUserId: string;
  parentId: string;
  childName: string;
  deviceToken: string;
};

export type PrivateMessage = {
  id: string;
  conversationId: string;
  senderId: string;
  senderName?: string;
  type: string;
  textContent: string | null;
  contentUrl: string | null;
  createdAt: string;
  /** 1.1: reações ({ emoji, userId }) — uma por pessoa. */
  reactions?: Array<{ emoji: string; userId: string }>;
  /** 1.1: prévia da mensagem respondida (citação). */
  replyTo?: { id: string; senderId: string; type: string; textContent: string | null; sticker: string | null } | null;
  replyToMessageId?: string | null;
};

export type NativeUploadFile = { uri: string; name: string; type: string };
export type PrivateMessageInput = (
  | { textContent: string }
  | { file: NativeUploadFile; caption?: string }
  | { stickerEmoji: string }
) & { replyToMessageId?: string };

export type ChildProfile = { id: string; name: string };
export type BioProfile = {
  id: string;
  name: string;
  photoUrl?: string | null;
  phone?: string | null;
  email?: string | null;
  socialLinks?: { instagram?: string; whatsapp?: string; other?: string } | null;
  relationship?: string | null;
  bioLocked?: boolean;
};
export type GuardianProfile = {
  id: string;
  name: string;
  role: 'owner' | 'guardian';
  relationship: string | null;
};
export type GroupProfile = {
  id: string;
  childId: string;
  name: string;
  photoUrl: string | null;
  members: Array<{ id: string; contactName: string }>;
};
export type GroupConversation = {
  messages: PrivateMessage[];
  participantNames: Record<string, string>;
};
export type MirroredContact = { id: string; contactName: string; contactUserId: string | null; status: string };
export type ParentContact = MirroredContact & { contactPhone?: string | null; relation?: string | null; isFavorite?: boolean };
export type ContactInvite = { token: string; joinUrl: string; expiresAt: string; contactName: string };
export type MirroredConversation = { messages: PrivateMessage[]; contactName: string; childName: string };
export type ChildLocation = {
  latitude: number;
  longitude: number;
  accuracyMeters: number | null;
  recordedAt: string;
};
export type ScreenTimeStatus = {
  dailyLimitMinutes: number | null;
  minutesUsedToday: number;
  locked: boolean;
  lockReason: 'manual' | 'limit' | null;
};
export type ChildLockStatus = { locked: boolean; lockReason: 'manual' | 'limit' | null };

function apiUrl(path: string): string {
  if (!API_URL) {
    throw new Error('Configure EXPO_PUBLIC_API_URL no arquivo .env do app.');
  }
  return `${API_URL}${path}`;
}

type UnauthorizedHandler = () => void;
let unauthorizedHandler: UnauthorizedHandler | null = null;
const API_REQUEST_TIMEOUT_MS = 15_000;

export function setParentUnauthorizedHandler(handler: UnauthorizedHandler | null): void {
  unauthorizedHandler = handler;
}

async function apiFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), API_REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(input, { ...init, signal: controller.signal });
    const authorization = new Headers(init?.headers).get('Authorization');
    const isParentAuthenticatedRequest = authorization?.startsWith('Bearer ') === true;

    if (response.status === 401 && isParentAuthenticatedRequest) {
      const body = await response.clone().json().catch(() => null) as { error?: string; code?: string } | null;
      if (body?.error === 'not_authenticated' || body?.code === 'not_authenticated') {
        unauthorizedHandler?.();
      }
    }
    return response;
  } catch (cause) {
    if (cause instanceof Error && cause.name === 'AbortError') {
      throw new Error('A API demorou mais de 15 segundos para responder. Verifique a conexão e tente novamente.');
    }
    throw cause;
  } finally {
    clearTimeout(timeout);
  }
}

async function readError(response: Response): Promise<Error> {
  const body = await response.json().catch(() => ({}));
  if (response.status === 429) {
    const retryAfter = Number(response.headers.get('Retry-After'));
    const minutes = Number.isFinite(retryAfter) && retryAfter > 0
      ? Math.ceil(retryAfter / 60)
      : 15;
    return new Error(`Muitas tentativas. Aguarde ${minutes} minuto(s) e tente novamente.`);
  }
  return new Error(body.error ?? `A API respondeu com erro ${response.status}.`);
}

export async function createChildPairing(
  input: { childName: string; childAge?: string; consent: true },
  authToken: string,
): Promise<PairingResult> {
  const response = await apiFetch(apiUrl('/api/pairing'), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${authToken}`,
    },
    body: JSON.stringify(input),
  });
  if (!response.ok) throw await readError(response);
  return response.json();
}

export async function createChildReconnectPairing(childId: string, authToken: string): Promise<PairingResult> {
  const response = await apiFetch(apiUrl('/api/pairing/reconnect'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
    body: JSON.stringify({ childId }),
  });
  if (!response.ok) throw await readError(response);
  return response.json();
}

export async function confirmChildPairing(token: string): Promise<ConfirmPairingResult> {
  const response = await apiFetch(apiUrl('/api/pairing/confirm'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token }),
  });
  if (!response.ok) throw await readError(response);
  return response.json();
}

export async function confirmChildPairingCode(code: string): Promise<ConfirmPairingResult> {
  const response = await apiFetch(apiUrl('/api/pairing/confirm'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code }),
  });
  if (!response.ok) throw await readError(response);
  return response.json();
}

export async function fetchParentChildren(authToken: string): Promise<ChildProfile[]> {
  const response = await apiFetch(apiUrl('/api/children'), {
    headers: { Authorization: `Bearer ${authToken}` },
  });
  if (!response.ok) throw await readError(response);
  return response.json();
}

export async function fetchParentBio(authToken: string): Promise<BioProfile> {
  const response = await apiFetch(apiUrl('/api/me'), { headers: { Authorization: `Bearer ${authToken}` } });
  if (!response.ok) throw await readError(response);
  return response.json();
}

export async function deleteParentAccount(authToken: string): Promise<{ ok: true; deletedChildren: number; keptChildren: number }> {
  const response = await apiFetch(apiUrl('/api/me'), {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
    body: JSON.stringify({ confirm: 'EXCLUIR' }),
  });
  if (!response.ok) throw await readError(response);
  return response.json();
}

export async function updateParentBio(input: {
  relationship?: string;
  phone?: string | null;
  email?: string | null;
  socialLinks?: BioProfile['socialLinks'];
}, authToken: string): Promise<BioProfile> {
  const response = await apiFetch(apiUrl('/api/me'), {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
    body: JSON.stringify(input),
  });
  if (!response.ok) throw await readError(response);
  return response.json();
}

export async function fetchParentChildBio(childId: string, authToken: string): Promise<BioProfile> {
  const response = await apiFetch(apiUrl(`/api/children/${encodeURIComponent(childId)}/bio`), {
    headers: { Authorization: `Bearer ${authToken}` },
  });
  if (!response.ok) throw await readError(response);
  return response.json();
}

export async function updateParentChildBio(childId: string, input: {
  name?: string;
  phone?: string | null;
  email?: string | null;
  socialLinks?: BioProfile['socialLinks'];
  bioLocked?: boolean;
}, authToken: string): Promise<BioProfile> {
  const response = await apiFetch(apiUrl(`/api/children/${encodeURIComponent(childId)}/bio`), {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
    body: JSON.stringify(input),
  });
  if (!response.ok) throw await readError(response);
  return response.json();
}

export async function fetchParentGuardians(authToken: string): Promise<GuardianProfile[]> {
  const response = await apiFetch(apiUrl('/api/guardians'), { headers: { Authorization: `Bearer ${authToken}` } });
  if (!response.ok) throw await readError(response);
  return response.json();
}

export async function fetchParentApprovedContacts(childId: string, authToken: string): Promise<MirroredContact[]> {
  const response = await apiFetch(`${apiUrl('/api/contacts')}?childId=${encodeURIComponent(childId)}&status=approved`, {
    headers: { Authorization: `Bearer ${authToken}` },
  });
  if (!response.ok) throw await readError(response);
  return response.json();
}

export async function fetchParentContacts(childId: string, authToken: string): Promise<ParentContact[]> {
  const response = await apiFetch(`${apiUrl('/api/contacts')}?childId=${encodeURIComponent(childId)}`, {
    headers: { Authorization: `Bearer ${authToken}` },
  });
  if (!response.ok) throw await readError(response);
  return response.json();
}

export async function createParentContact(input: { childId: string; contactName: string; contactPhone?: string; relation?: string }, authToken: string): Promise<ParentContact> {
  const response = await apiFetch(apiUrl('/api/contacts'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
    body: JSON.stringify(input),
  });
  if (!response.ok) throw await readError(response);
  return response.json();
}

export async function setParentContactStatus(contactId: string, decision: 'approved' | 'denied' | 'revoked', authToken: string): Promise<ParentContact> {
  const response = await apiFetch(apiUrl(`/api/contacts/${encodeURIComponent(contactId)}/decision`), {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
    body: JSON.stringify({ decision }),
  });
  if (!response.ok) throw await readError(response);
  return response.json();
}

export async function createParentContactInvite(contactId: string, authToken: string): Promise<ContactInvite> {
  const response = await apiFetch(apiUrl(`/api/contacts/${encodeURIComponent(contactId)}/invite`), {
    method: 'POST',
    headers: { Authorization: `Bearer ${authToken}` },
  });
  if (!response.ok) throw await readError(response);
  return response.json();
}

export async function fetchParentScreenTime(childId: string, authToken: string): Promise<ScreenTimeStatus> {
  const response = await apiFetch(apiUrl(`/api/screen-time/${encodeURIComponent(childId)}`), {
    headers: { Authorization: `Bearer ${authToken}` },
  });
  if (!response.ok) throw await readError(response);
  return response.json();
}

export async function setParentDailyLimit(childId: string, dailyLimitMinutes: number | null, authToken: string): Promise<void> {
  const response = await apiFetch(apiUrl(`/api/screen-time/${encodeURIComponent(childId)}/limit`), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
    body: JSON.stringify({ dailyLimitMinutes }),
  });
  if (!response.ok) throw await readError(response);
}

export async function setParentChildLock(childId: string, locked: boolean, authToken: string): Promise<void> {
  const response = await apiFetch(apiUrl(`/api/screen-time/${encodeURIComponent(childId)}/${locked ? 'lock' : 'unlock'}`), {
    method: 'POST',
    headers: { Authorization: `Bearer ${authToken}` },
  });
  if (!response.ok) throw await readError(response);
}

export async function fetchChildScreenTimeStatus(deviceToken: string): Promise<ChildLockStatus> {
  const response = await apiFetch(apiUrl('/api/child/screen-time/status'), {
    headers: { 'X-Child-Token': deviceToken },
  });
  if (!response.ok) throw await readError(response);
  return response.json();
}

export async function fetchChildBio(deviceToken: string): Promise<BioProfile> {
  const response = await apiFetch(apiUrl('/api/child/me'), {
    headers: { 'X-Child-Token': deviceToken },
  });
  if (!response.ok) throw await readError(response);
  return response.json();
}

export async function updateChildBio(input: {
  name?: string;
  phone?: string | null;
  email?: string | null;
  socialLinks?: BioProfile['socialLinks'];
}, deviceToken: string): Promise<BioProfile> {
  const response = await apiFetch(apiUrl('/api/child/me'), {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', 'X-Child-Token': deviceToken },
    body: JSON.stringify(input),
  });
  if (!response.ok) throw await readError(response);
  return response.json();
}

export async function sendChildScreenTimeHeartbeat(deviceToken: string): Promise<ChildLockStatus> {
  const response = await apiFetch(apiUrl('/api/child/screen-time/heartbeat'), {
    method: 'POST',
    headers: { 'X-Child-Token': deviceToken },
  });
  if (!response.ok) throw await readError(response);
  return response.json();
}

export async function fetchParentGroups(childId: string, authToken: string): Promise<GroupProfile[]> {
  const response = await apiFetch(`${apiUrl('/api/groups')}?childId=${encodeURIComponent(childId)}`, {
    headers: { Authorization: `Bearer ${authToken}` },
  });
  if (!response.ok) throw await readError(response);
  return response.json();
}

export async function createParentGroup(
  childId: string,
  name: string,
  contactIds: string[],
  authToken: string,
): Promise<GroupProfile> {
  const response = await apiFetch(apiUrl('/api/groups'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
    body: JSON.stringify({ childId, name, contactIds }),
  });
  if (!response.ok) throw await readError(response);
  return response.json();
}

function withGroupSenderNames(result: GroupConversation): GroupConversation {
  return {
    ...result,
    messages: result.messages.map((message) => ({
      ...message,
      senderName: result.participantNames[message.senderId] ?? 'Participante',
    })),
  };
}

export async function fetchParentGroupMessages(groupId: string, authToken: string): Promise<PrivateMessage[]> {
  const response = await apiFetch(apiUrl(`/api/groups/${encodeURIComponent(groupId)}/messages`), {
    headers: { Authorization: `Bearer ${authToken}` },
  });
  if (!response.ok) throw await readError(response);
  const result = await response.json() as GroupConversation;
  return withGroupSenderNames(result).messages;
}

export async function sendParentGroupMessage(groupId: string, input: PrivateMessageInput, authToken: string): Promise<PrivateMessage> {
  const response = await postMessage(apiUrl(`/api/groups/${encodeURIComponent(groupId)}/messages`), input, { Authorization: `Bearer ${authToken}` });
  if (!response.ok) throw await readError(response);
  return response.json();
}

export async function fetchParentMirroredConversation(contactUserId: string, authToken: string): Promise<MirroredConversation> {
  const response = await apiFetch(`${apiUrl(`/api/parent/contacts/${encodeURIComponent(contactUserId)}/messages`)}`, {
    headers: { Authorization: `Bearer ${authToken}` },
  });
  if (!response.ok) throw await readError(response);
  return response.json();
}

export async function fetchParentPrivateMessages(childId: string, authToken: string): Promise<PrivateMessage[]> {
  const response = await apiFetch(`${apiUrl('/api/conversations/private')}?childId=${encodeURIComponent(childId)}`, {
    headers: { Authorization: `Bearer ${authToken}` },
  });
  if (!response.ok) throw await readError(response);
  const result = await response.json();
  return result.messages;
}

export async function sendParentPrivateMessage(childId: string, input: PrivateMessageInput, authToken: string): Promise<PrivateMessage> {
  if ('file' in input || 'stickerEmoji' in input) {
    const form = new FormData();
    if (input.replyToMessageId) form.append('replyToMessageId', input.replyToMessageId);
    form.append('childId', childId);
    if ('file' in input) {
      form.append('file', input.file as unknown as Blob);
      if (input.caption) form.append('textContent', input.caption);
    } else {
      form.append('stickerEmoji', input.stickerEmoji);
    }
    const response = await apiFetch(apiUrl('/api/conversations/private/messages'), {
      method: 'POST',
      headers: { Authorization: `Bearer ${authToken}` },
      body: form,
    });
    if (!response.ok) throw await readError(response);
    return response.json();
  }

  const response = await apiFetch(apiUrl('/api/conversations/private/messages'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
    body: JSON.stringify({ childId, textContent: input.textContent, replyToMessageId: input.replyToMessageId }),
  });
  if (!response.ok) throw await readError(response);
  return response.json();
}

export async function fetchChildPrivateMessages(deviceToken: string): Promise<{
  messages: PrivateMessage[];
  parentName: string | null;
  parentId: string | null;
}> {
  const response = await apiFetch(apiUrl('/api/child/conversations/private'), {
    headers: { 'X-Child-Token': deviceToken },
  });
  if (!response.ok) throw await readError(response);
  return response.json();
}

export async function fetchChildGroups(deviceToken: string): Promise<GroupProfile[]> {
  const response = await apiFetch(apiUrl('/api/child/groups'), { headers: { 'X-Child-Token': deviceToken } });
  if (!response.ok) throw await readError(response);
  return response.json();
}

export async function fetchChildGroupMessages(groupId: string, deviceToken: string): Promise<PrivateMessage[]> {
  const response = await apiFetch(apiUrl(`/api/child/groups/${encodeURIComponent(groupId)}/messages`), {
    headers: { 'X-Child-Token': deviceToken },
  });
  if (!response.ok) throw await readError(response);
  const result = await response.json() as GroupConversation;
  return withGroupSenderNames(result).messages;
}

export async function sendChildGroupMessage(groupId: string, input: PrivateMessageInput, deviceToken: string): Promise<PrivateMessage> {
  const response = await postMessage(apiUrl(`/api/child/groups/${encodeURIComponent(groupId)}/messages`), input, { 'X-Child-Token': deviceToken });
  if (!response.ok) throw await readError(response);
  return response.json();
}

async function postMessage(url: string, input: PrivateMessageInput, authHeaders: Record<string, string>): Promise<Response> {
  if ('file' in input || 'stickerEmoji' in input) {
    const form = new FormData();
    if (input.replyToMessageId) form.append('replyToMessageId', input.replyToMessageId);
    if ('file' in input) {
      form.append('file', input.file as unknown as Blob);
      if (input.caption) form.append('textContent', input.caption);
    } else {
      form.append('stickerEmoji', input.stickerEmoji);
    }
    return fetch(url, { method: 'POST', headers: authHeaders, body: form });
  }
  return fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeaders },
    body: JSON.stringify({ textContent: input.textContent, replyToMessageId: input.replyToMessageId }),
  });
}

export async function sendChildPrivateMessage(deviceToken: string, input: PrivateMessageInput): Promise<PrivateMessage> {
  if ('file' in input || 'stickerEmoji' in input) {
    const form = new FormData();
    if (input.replyToMessageId) form.append('replyToMessageId', input.replyToMessageId);
    if ('file' in input) {
      form.append('file', input.file as unknown as Blob);
      if (input.caption) form.append('textContent', input.caption);
    } else {
      form.append('stickerEmoji', input.stickerEmoji);
    }
    const response = await apiFetch(apiUrl('/api/child/conversations/private/messages'), {
      method: 'POST',
      headers: { 'X-Child-Token': deviceToken },
      body: form,
    });
    if (!response.ok) throw await readError(response);
    return response.json();
  }

  const response = await apiFetch(apiUrl('/api/child/conversations/private/messages'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Child-Token': deviceToken },
    body: JSON.stringify({ textContent: input.textContent, replyToMessageId: input.replyToMessageId }),
  });
  if (!response.ok) throw await readError(response);
  return response.json();
}

export async function revokeChildDevice(deviceToken: string): Promise<void> {
  const response = await apiFetch(apiUrl('/api/child/device/revoke'), {
    method: 'POST',
    headers: { 'X-Child-Token': deviceToken },
  });
  if (!response.ok) throw await readError(response);
}

export async function reportChildLocation(
  deviceToken: string,
  location: { latitude: number; longitude: number; accuracyMeters?: number },
): Promise<void> {
  const response = await apiFetch(apiUrl('/api/location'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Child-Token': deviceToken },
    body: JSON.stringify(location),
  });
  if (!response.ok) throw await readError(response);
}

export async function fetchParentChildLocation(
  childId: string,
  authToken: string,
): Promise<ChildLocation | null> {
  const response = await apiFetch(apiUrl(`/api/location/${encodeURIComponent(childId)}`), {
    headers: { Authorization: `Bearer ${authToken}` },
  });
  if (!response.ok) throw await readError(response);
  return response.json();
}

export function pairingTokenFromQr(data: string): string | null {
  try {
    const url = new URL(data);
    return url.searchParams.get('token');
  } catch {
    const embeddedToken = data.match(/[?&]token=([A-Za-z0-9_-]{24,256})/);
    if (embeddedToken) return embeddedToken[1];
    const token = data.trim();
    return /^[A-Za-z0-9_-]{24,256}$/.test(token) ? token : null;
  }
}

/** Foto de perfil (POST multipart, campo "file"). Devolve o caminho relativo da mídia. */
export async function uploadParentPhoto(file: NativeUploadFile, authToken: string): Promise<{ photoUrl: string }> {
  const form = new FormData();
  form.append('file', file as unknown as Blob);
  const response = await apiFetch(apiUrl('/api/me/photo'), {
    method: 'POST',
    headers: { Authorization: `Bearer ${authToken}` },
    body: form,
  });
  if (!response.ok) throw await readError(response);
  return response.json();
}

export async function uploadChildPhoto(file: NativeUploadFile, deviceToken: string): Promise<{ photoUrl: string }> {
  const form = new FormData();
  form.append('file', file as unknown as Blob);
  const response = await apiFetch(apiUrl('/api/child/me/photo'), {
    method: 'POST',
    headers: { 'X-Child-Token': deviceToken },
    body: form,
  });
  if (!response.ok) throw await readError(response);
  return response.json();
}

/** A mídia é privada: o <Image> precisa mandar o mesmo cabeçalho de autenticação. */
export function mediaSource(photoUrl: string, headers: Record<string, string>): { uri: string; headers: Record<string, string> } {
  const uri = photoUrl.startsWith('http') ? photoUrl : apiUrl(photoUrl);
  return { uri, headers };
}

// 1.1: reações. scope "direct" = conversa 1:1; "group" = mensagem de grupo. emoji null remove.
export type ReactionScope = 'direct' | 'group';
export const REACTION_EMOJIS = ['❤️', '😂', '😮', '😢', '🙏', '👍'] as const;

async function postReaction(path: string, emoji: string | null, headers: Record<string, string>): Promise<void> {
  const response = await apiFetch(apiUrl(path), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify({ emoji }),
  });
  if (!response.ok) throw await readError(response);
}

export function reactAsParent(scope: ReactionScope, messageId: string, emoji: string | null, authToken: string): Promise<void> {
  return postReaction(`/api/reactions/${scope}/${encodeURIComponent(messageId)}`, emoji, { Authorization: `Bearer ${authToken}` });
}

export function reactAsChild(scope: ReactionScope, messageId: string, emoji: string | null, deviceToken: string): Promise<void> {
  return postReaction(`/api/child/reactions/${scope}/${encodeURIComponent(messageId)}`, emoji, { 'X-Child-Token': deviceToken });
}

// --- Notificações (Expo Push), 29/11/2026 ---------------------------------
export async function registerParentExpoToken(token: string, platform: 'ios' | 'android', authToken: string): Promise<void> {
  const response = await apiFetch(apiUrl('/api/notifications/expo-token'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
    body: JSON.stringify({ token, platform }),
  });
  if (!response.ok) throw await readError(response);
}

export async function removeParentExpoToken(token: string, authToken: string): Promise<void> {
  const response = await apiFetch(apiUrl('/api/notifications/expo-token/remove'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
    body: JSON.stringify({ token }),
  });
  if (!response.ok) throw await readError(response);
}

export async function registerChildExpoToken(token: string, platform: 'ios' | 'android', deviceToken: string): Promise<void> {
  const response = await apiFetch(apiUrl('/api/child/notifications/expo-token'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Child-Token': deviceToken },
    body: JSON.stringify({ token, platform }),
  });
  if (!response.ok) throw await readError(response);
}

export async function removeChildExpoToken(token: string, deviceToken: string): Promise<void> {
  const response = await apiFetch(apiUrl('/api/child/notifications/expo-token/remove'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Child-Token': deviceToken },
    body: JSON.stringify({ token }),
  });
  if (!response.ok) throw await readError(response);
}
