import { expect, test } from 'bun:test';
import { randomUUID } from 'node:crypto';

const base = process.env.BLINKO_E2E_URL;
const password = randomUUID();
const adminPassword = 'e2e-admin-password';
const suffix = randomUUID().slice(0, 8);
const admin = 'e2e-admin';
const member = `ops-member-${suffix}`;

async function request(path: string, cookie = '', input?: unknown) {
  const response = await fetch(`${base}${path}`, {
    method: input === undefined ? 'GET' : 'POST',
    headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
    body: input === undefined ? undefined : JSON.stringify(input),
  });
  return { response, body: await response.json() };
}

async function rpc(path: string, input: unknown, cookie = '', mutation = false) {
  const payload = { json: input };
  const result = await request(`/api/trpc/${path}${mutation ? '' : `?input=${encodeURIComponent(JSON.stringify(payload))}`}`, cookie, mutation ? payload : undefined);
  return { status: result.response.status, data: result.body.result?.data?.json, code: result.body.error?.json?.data?.code };
}

async function login(username: string, loginPassword = username === admin ? adminPassword : password) {
  const { response } = await request('/api/auth/login', '', { username, password: loginPassword });
  expect(response.status).toBe(200);
  return response.headers.get('set-cookie')!.split(';')[0];
}

// Run against a freshly migrated, isolated instance with no existing accounts.
test.skipIf(!base)('account lifecycle, public moderation, privacy and audit over HTTP', async () => {
  const query = { search: '', status: 'all', sort: 'createdAt', direction: 'desc', page: 1, size: 20 };
  expect((await rpc('operations.accounts', query)).status).toBe(401);
  expect([200, 403]).toContain((await rpc('users.register', { name: admin, password: adminPassword }, '', true)).status);
  const adminCookie = await login(admin);
  expect((await rpc('users.upsertUserByAdmin', { name: member, password, reason: 'E2E fixture' }, adminCookie, true)).status).toBe(200);
  let memberCookie = await login(member);
  expect((await rpc('operations.accounts', query, memberCookie)).status).toBe(403);
  const accounts = await rpc('operations.accounts', { ...query, search: member }, adminCookie);
  expect(accounts.status).toBe(200);
  expect(accounts.data.total).toBe(1);
  const account = accounts.data.items[0];
  expect(account.registrationSource).toBe('admin');
  expect(account.firstLoginAt).toBeTruthy();
  expect(account.lastActiveAt).toBeTruthy();
  const id = account.id;
  const privateNote = await rpc('notes.upsert', { content: `private-${suffix}`, type: 0 }, memberCookie, true);
  expect(privateNote.status).toBe(200);
  expect((await rpc('notes.upsert', { content: `public-${suffix}`, type: 0, isShare: true }, memberCookie, true)).status).toBe(200);
  const reviewed = await rpc('operations.notes', { state: 'visible', accountId: id }, adminCookie);
  expect(reviewed.status).toBe(200);
  expect(reviewed.data.total).toBe(1);
  const noteId = reviewed.data.items[0].id;
  expect(reviewed.data.items[0].content).toBe(`public-${suffix}`);
  expect((await rpc('operations.notes', { state: 'visible', search: `private-${suffix}` }, adminCookie)).data.total).toBe(0);
  const moderate = (state: string, action: string, confirmation?: string) => rpc('operations.moderate', { ids: [noteId], state, action, reason: 'E2E moderation', confirmation }, adminCookie, true);
  const publicNotes = () => rpc('notes.publicList', { accountId: id }, '', true);
  expect((await publicNotes()).data.some((note: { id: number }) => note.id === noteId)).toBe(true);
  expect((await moderate('visible', 'hide')).status).toBe(200);
  expect((await publicNotes()).data.some((note: { id: number }) => note.id === noteId)).toBe(false);
  expect((await moderate('hidden', 'delete')).status).toBe(200);
  expect((await moderate('deleted', 'restore')).status).toBe(200);
  expect((await publicNotes()).data.some((note: { id: number }) => note.id === noteId)).toBe(true);
  const change = (action: string, values = {}) => rpc('operations.changeAccount', { id, action, reason: 'E2E account action', ...values }, adminCookie, true);
  expect((await change('permissions', { canPublish: false, canComment: false, canUseAi: false })).status).toBe(200);
  expect((await rpc('notes.upsert', { content: 'old session', type: 0 }, memberCookie, true)).status).toBe(401);
  memberCookie = await login(member);
  expect((await rpc('notes.upsert', { content: 'blocked publishing', type: 0, isShare: true }, memberCookie, true)).status).toBe(403);
  expect((await rpc('comments.create', { noteId, content: 'blocked comment' }, memberCookie, true)).status).toBe(403);
  expect((await rpc('notes.upsert', { content: 'private remains writable', type: 0 }, memberCookie, true)).status).toBe(200);
  expect((await change('disable')).status).toBe(200);
  expect((await publicNotes()).data.some((note: { id: number }) => note.id === noteId)).toBe(false);
  expect((await request('/api/auth/login', '', { username: member, password })).response.status).toBe(401);
  expect((await change('enable')).status).toBe(200);
  memberCookie = await login(member);
  expect((await change('logout')).status).toBe(200);
  expect((await rpc('notes.upsert', { content: 'revoked', type: 0 }, memberCookie, true)).status).toBe(401);
  expect((await rpc('operations.mark', { id, reason: 'E2E risk' }, adminCookie, true)).status).toBe(200);
  const risk = await rpc('operations.risks', { resolved: false, kind: 'manual' }, adminCookie);
  expect(risk.data.items[0].accountId).toBe(id);
  expect((await rpc('operations.resolve', { id: risk.data.items[0].id, reason: 'E2E resolved' }, adminCookie, true)).status).toBe(200);
  expect((await moderate('visible', 'delete')).status).toBe(200);
  expect((await moderate('deleted', 'purge', 'incorrect')).status).toBe(409);
  expect((await moderate('deleted', 'purge', 'DELETE 1')).status).toBe(200);
  expect((await change('delete', { confirmation: member })).status).toBe(200);
  expect((await rpc('operations.accountDetail', { id }, adminCookie)).data.deletedAt).toBeTruthy();
  const audit = await rpc('operations.audit', { size: 100 }, adminCookie);
  expect(audit.data.items.map((item: { action: string }) => item.action)).toContain('note.purge');
  expect(audit.data.items.map((item: { action: string }) => item.action)).toContain('account.delete');
}, 120_000);
