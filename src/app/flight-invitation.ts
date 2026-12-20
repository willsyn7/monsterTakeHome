interface FlightInvitation {
  inviteId: string;
  expiresAt: number;
}

const inviteCodeKey = 'airport-invite-code';

export function readInvitationCode(): string | null {
  const fragment = new URLSearchParams(window.location.hash.slice(1));
  if (fragment.has('invite')) {
    const code = fragment.get('invite') ?? '';
    window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search);
    sessionStorage.setItem(inviteCodeKey, code);
  }
  return sessionStorage.getItem(inviteCodeKey);
}

export function clearInvitationCode(): void {
  sessionStorage.removeItem(inviteCodeKey);
}

export function saveInvitation(uid: string, invitation: FlightInvitation): void {
  sessionStorage.setItem(`airport-invite:${uid}`, JSON.stringify(invitation));
}

export function readInvitation(uid: string): FlightInvitation | null {
  const key = `airport-invite:${uid}`;
  const value = sessionStorage.getItem(key);
  if (!value) return null;

  try {
    const invitation = JSON.parse(value) as FlightInvitation;
    if (/^[a-f0-9]{64}$/.test(invitation.inviteId) && invitation.expiresAt > Date.now()) {
      return invitation;
    }
  } catch {
    // Ignore malformed browser storage.
  }

  sessionStorage.removeItem(key);
  return null;
}

export type { FlightInvitation };
