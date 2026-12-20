// Invite codes and their SHA-256 document IDs both use 64 hexadecimal characters.
const inviteHexPattern = /^[a-f0-9]{64}$/;

type FirestoreFetch = (path: string, init?: RequestInit) => Promise<Response>;

interface InviteDocument {
  updateTime: string;
  fields: {
    expiresAt: { integerValue: string };
    redeemedBy?: { stringValue: string };
  };
}

async function readInvite(fetchDocument: FirestoreFetch, inviteId: string) {
  if (!inviteHexPattern.test(inviteId)) return null;

  const response = await fetchDocument(`flightInvites/${inviteId}`);
  if (response.status === 404) return null;
  if (!response.ok) throw new Error('Invite lookup failed.');

  const invite = (await response.json()) as InviteDocument;
  const expiresAt = Number(invite.fields?.expiresAt?.integerValue);
  if (!Number.isSafeInteger(expiresAt) || expiresAt <= Date.now()) return null;
  return { expiresAt, updateTime: invite.updateTime, owner: invite.fields.redeemedBy?.stringValue };
}

export async function redeemInvite(
  fetchDocument: FirestoreFetch,
  hash: (value: string) => Promise<string>,
  code: unknown,
  uid: string,
) {
  if (typeof code !== 'string' || !inviteHexPattern.test(code)) return null;

  const inviteId = await hash(code);
  const invite = await readInvite(fetchDocument, inviteId);
  if (!invite) return null;
  if (invite.owner === uid) return { inviteId, expiresAt: invite.expiresAt };
  if (invite.owner || !invite.updateTime) return null;

  // Only the first write against this version of the document can succeed.
  const query = new URLSearchParams({
    'updateMask.fieldPaths': 'redeemedBy',
    'currentDocument.updateTime': invite.updateTime,
  });
  const response = await fetchDocument(`flightInvites/${inviteId}?${query}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ fields: { redeemedBy: { stringValue: uid } } }),
  });
  if (response.ok) return { inviteId, expiresAt: invite.expiresAt };
  if (![400, 409, 412].includes(response.status)) throw new Error('Invite redemption failed.');

  // A concurrent retry by the same user should still succeed.
  const current = await readInvite(fetchDocument, inviteId);
  if (current?.owner === uid) return { inviteId, expiresAt: current.expiresAt };
  if (!current || current.owner) return null;
  throw new Error('Invite redemption failed.');
}

export async function hasActiveInvite(
  fetchDocument: FirestoreFetch,
  inviteId: string,
  uid: string,
): Promise<boolean> {
  const invite = await readInvite(fetchDocument, inviteId);
  return invite?.owner === uid;
}
