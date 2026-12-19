import { expect, test } from 'bun:test';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

const base = process.env.BLINKO_E2E_URL;
const password = randomUUID();
const adminPassword = 'e2e-admin-password';
const newPassword = randomUUID();
const suffix = randomUUID().slice(0, 8);
const admin = 'e2e-admin';
const member = `reg-member-${suffix}`;
const outsider = `reg-outsider-${suffix}`;

async function request(urlPath: string, cookie = '', input?: unknown, headers: Record<string, string> = {}) {
  const response = await fetch(`${base}${urlPath}`, {
    method: input === undefined ? 'GET' : 'POST',
    headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}), ...headers },
    body: input === undefined ? undefined : JSON.stringify(input),
  });
  return { response, body: await response.json() };
}

async function rpc(urlPath: string, input: unknown, cookie = '', mutation = false, headers: Record<string, string> = {}) {
  const payload = { json: input };
  const result = await request(`/api/trpc/${urlPath}${mutation ? '' : `?input=${encodeURIComponent(JSON.stringify(payload))}`}`, cookie, mutation ? payload : undefined, headers);
  return { status: result.response.status, data: result.body.result?.data?.json, code: result.body.error?.json?.data?.code, message: result.body.error?.json?.data?.message, error: result.body.error };
}

async function login(username: string, pass = username === admin ? adminPassword : password) {
  const { response } = await request('/api/auth/login', '', { username, password: pass });
  return { status: response.status, cookie: response.headers.get('set-cookie')?.split(';')[0] ?? '' };
}

async function mcp(token: string, payload: unknown, sessionId = '') {
  const response = await fetch(`${base}/mcp`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      ...(sessionId ? { 'mcp-session-id': sessionId } : {}),
    },
    body: JSON.stringify(payload),
  });
  return { status: response.status, sessionId: response.headers.get('mcp-session-id') ?? '', text: await response.text() };
}

test.skipIf(!base)('account security regressions over HTTP', async () => {
  expect([200, 403]).toContain((await rpc('users.register', { name: admin, password: adminPassword }, '', true)).status);
  const adminCookie = (await login(admin)).cookie;
  for (const name of [member, outsider]) {
    expect((await rpc('users.upsertUserByAdmin', { name, password, reason: 'E2E fixture' }, adminCookie, true)).status).toBe(200);
  }
  let memberCookie = (await login(member)).cookie;
  const outsiderCookie = (await login(outsider)).cookie;
  const accounts = await rpc('operations.accounts', { search: member, status: 'all', sort: 'createdAt', direction: 'desc', page: 1, size: 20 }, adminCookie);
  const memberId = accounts.data.items[0].id;
  const privateNote = await rpc('notes.upsert', { content: `reg-private-${suffix}`, type: 0 }, memberCookie, true);
  expect(privateNote.status).toBe(200);
  const privateNoteId = privateNote.data.id;

  expect((await rpc('ai.AIComment', { noteId: privateNoteId, content: 'summarize this private note' }, outsiderCookie, true)).status).toBe(403);
  expect((await rpc('comments.list', { noteId: privateNoteId }, outsiderCookie)).status).toBe(403);
  const lowToken = (await rpc('users.genLowPermToken', undefined, outsiderCookie, true)).data.token as string;
  expect(lowToken.length).toBeGreaterThan(20);
  const init = await mcp(lowToken, { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'e2e', version: '1.0' } } });
  expect(init.status).toBe(200);
  const sessionId = init.sessionId;
  if (sessionId) {
    await mcp(lowToken, { jsonrpc: '2.0', method: 'notifications/initialized' }, sessionId);
  }
  const called = await mcp(lowToken, { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'searchBlinko', arguments: { searchText: `reg-private-${suffix}` } } }, sessionId);
  expect(called.status).toBe(200);
  expect(called.text).toContain('当前令牌无权执行此操作');
  expect(called.text).not.toContain(`reg-private-${suffix}`);

  const uploadBody = new FormData();
  uploadBody.append('file', new File([`purge-regression-file-${suffix}`], 'purge.txt', { type: 'text/plain' }));
  const uploadResponse = await fetch(`${base}/api/file/upload`, { method: 'POST', headers: { Cookie: memberCookie }, body: uploadBody });
  expect(uploadResponse.status).toBe(200);
  const upload = await uploadResponse.json();
  const publicNote = await rpc('notes.upsert', {
    content: `reg-public-${suffix}`,
    type: 0,
    isShare: true,
    attachments: [{ name: upload.fileName, path: upload.filePath, size: upload.size, type: upload.type }],
  }, memberCookie, true);
  expect(publicNote.status).toBe(200);
  const publicItem = (await rpc('notes.publicList', { accountId: memberId }, '', true)).data.find((note: { content: string }) => note.content === `reg-public-${suffix}`);
  expect(publicItem).toBeTruthy();
  const shared = await rpc('notes.shareNote', { id: publicItem.id, isCancel: false }, memberCookie, true);
  expect(shared.status).toBe(200);
  const shareUrl = shared.data.shareEncryptedUrl;
  const publicDetail = () => rpc('notes.publicDetail', { shareEncryptedUrl: shareUrl }, '', true);
  expect((await publicDetail()).data.data?.id).toBe(publicItem.id);
  const physicalFile = path.join(path.resolve(import.meta.dir, '../../.blinko/files'), String(upload.filePath).replace('/api/file/', ''));
  expect(existsSync(physicalFile)).toBe(true);

  const change = (action: string) => rpc('operations.changeAccount', { id: memberId, action, reason: 'E2E regression' }, adminCookie, true);
  expect((await change('disable')).status).toBe(200);
  expect((await publicDetail()).data.data ?? null).toBeNull();
  expect((await rpc('comments.list', { noteId: privateNoteId }, outsiderCookie)).status).toBe(403);
  expect((await change('enable')).status).toBe(200);
  expect((await publicDetail()).data.data?.id).toBe(publicItem.id);
  memberCookie = (await login(member)).cookie;

  const changed = await rpc('users.upsertUser', { id: memberId, originalPassword: password, password: newPassword }, memberCookie, true);
  expect(changed.status).toBe(200);
  expect((await rpc('notes.upsert', { content: 'old session after password change', type: 0 }, memberCookie, true)).status).toBe(401);
  expect((await login(member)).status).toBe(401);
  expect((await login(member, newPassword)).status).toBe(200);
  const audit = await rpc('operations.audit', { size: 100 }, adminCookie);
  expect(audit.data.items.some((item: { action: string; target: string }) => item.action === 'account.credentials' && item.target === `#${memberId}`)).toBe(true);

  const moderate = (state: string, action: string, confirmation?: string) => rpc('operations.moderate', { ids: [publicItem.id], state, action, reason: 'E2E purge regression', confirmation }, adminCookie, true);
  expect((await moderate('visible', 'hide')).status).toBe(200);
  expect((await moderate('hidden', 'delete')).status).toBe(200);
  expect((await moderate('deleted', 'purge', 'DELETE 1')).status).toBe(200);
  expect(existsSync(physicalFile)).toBe(false);
  const purgeAudit = await rpc('operations.audit', { size: 100 }, adminCookie);
  expect(purgeAudit.data.items.some((item: { action: string; target: string; changes?: { purgedAttachments?: number } }) => item.action === 'note.purge' && item.target === `#${publicItem.id}` && item.changes?.purgedAttachments === 1)).toBe(true);
}, 120_000);
