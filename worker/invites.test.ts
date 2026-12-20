import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hasActiveInvite, redeemInvite } from './invites';

const code = 'a'.repeat(64);
const inviteId = 'b'.repeat(64);
const hash = async () => inviteId;

function inviteStore(expiresAt: number) {
  let owner: string | undefined;
  let version = 0;

  return async (path: string, init?: RequestInit) => {
    const url = new URL(path, 'https://firestore.test');
    assert.equal(url.pathname, `/flightInvites/${inviteId}`);

    if (init?.method === 'PATCH') {
      if (url.searchParams.get('currentDocument.updateTime') !== String(version)) {
        return new Response(null, { status: 412 });
      }
      const update = JSON.parse(String(init.body));
      owner = update.fields.redeemedBy.stringValue;
      version += 1;
      return Response.json({});
    }

    return Response.json({
      updateTime: String(version),
      fields: {
        expiresAt: { integerValue: String(expiresAt) },
        ...(owner ? { redeemedBy: { stringValue: owner } } : {}),
      },
    });
  };
}

test('only one account can claim an invite, and its retries are idempotent', async () => {
  const expiresAt = Date.now() + 60_000;
  const fetchDocument = inviteStore(expiresAt);
  assert.equal(await hasActiveInvite(fetchDocument, inviteId, 'alice'), false);

  const [alice, bob] = await Promise.all([
    redeemInvite(fetchDocument, hash, code, 'alice'),
    redeemInvite(fetchDocument, hash, code, 'bob'),
  ]);

  assert.equal(Number(Boolean(alice)) + Number(Boolean(bob)), 1);
  const owner = alice ? 'alice' : 'bob';
  const otherUser = alice ? 'bob' : 'alice';
  assert.deepEqual(await redeemInvite(fetchDocument, hash, code, owner), { inviteId, expiresAt });
  assert.equal(await hasActiveInvite(fetchDocument, inviteId, owner), true);
  assert.equal(await hasActiveInvite(fetchDocument, inviteId, otherUser), false);
});

test('expired invites cannot be redeemed or used to submit', async () => {
  const fetchDocument = inviteStore(Date.now() - 1);
  assert.equal(await redeemInvite(fetchDocument, hash, code, 'alice'), null);
  assert.equal(await hasActiveInvite(fetchDocument, inviteId, 'alice'), false);
});
