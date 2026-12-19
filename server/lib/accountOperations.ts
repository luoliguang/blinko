import { createHmac, randomBytes } from 'node:crypto';
import { TRPCError } from '@trpc/server';
import { prisma } from '../prisma';
import { consumeRateLimit } from './requestRateLimit';
import { verifyToken } from './helper';

export const accountSummary = {
  id: true, name: true, nickname: true, role: true, disabledAt: true, deletedAt: true,
  createdAt: true, registrationSource: true, firstLoginAt: true, lastLoginAt: true, lastActiveAt: true,
  canPublish: true, canComment: true, canUseAi: true, _count: { select: { notes: true } },
} as const;

export async function recordLogin(id: number) {
  await prisma.$executeRaw`UPDATE accounts SET "firstLoginAt" = COALESCE("firstLoginAt", CURRENT_TIMESTAMP), "lastLoginAt" = CURRENT_TIMESTAMP, "lastActiveAt" = CURRENT_TIMESTAMP WHERE id = ${id} AND "disabledAt" IS NULL AND "deletedAt" IS NULL`;
}

export async function requireCapability(id: number, capability: 'canPublish' | 'canComment' | 'canUseAi') {
  const account = await prisma.accounts.findFirst({ where: { id, disabledAt: null, deletedAt: null, [capability]: true }, select: { id: true } });
  if (!account) throw new TRPCError({ code: 'FORBIDDEN', message: '此账号没有执行该操作的权限' });
}

const riskSalt = randomBytes(32).toString('hex');
export async function recordThreshold(kind: string, subject: string, accountId: number | null, windowMs: number) {
  const key = createHmac('sha256', riskSalt).update(subject).digest('hex');
  const dedupKey = `${kind}:${key}:${Math.floor(Date.now() / windowMs)}`;
  await prisma.riskEvent.upsert({ where: { dedupKey }, create: { kind, accountId, dedupKey }, update: { occurrences: { increment: 1 } } });
}

export async function checkPublish(id: number) {
  await requireCapability(id, 'canPublish');
  const windowMs = 60_000;
  const result = consumeRateLimit(String(id), { scope: 'public-write', windowMs, max: 30 });
  if (result.firstRejected) await recordThreshold('publication', String(id), id, windowMs);
  if (!result.allowed) throw new TRPCError({ code: 'TOO_MANY_REQUESTS', message: '发布过于频繁，请稍后重试' });
}

export function hasTokenPermission(permissions: unknown, path: string) {
  if (!Array.isArray(permissions)) return true;
  return permissions.some(permission => typeof permission === 'string' && (permission === '*' || path === permission || path.startsWith(`${permission}.`)));
}

export async function resolveToolAccount(token?: string, runtimeAccountId?: unknown, runtimePermissions?: unknown) {
  const verified = token ? await verifyToken(token) : null;
  if (token && !verified) throw new Error('当前账号授权已失效');
  const id = verified ? Number(verified.sub) : Number(runtimeAccountId);
  if (!Number.isInteger(id) || id <= 0) throw new Error('需要有效的账号授权才能使用此工具');
  const account = await prisma.accounts.findFirst({
    where: { id, disabledAt: null, deletedAt: null, canUseAi: true },
    select: { id: true, name: true, role: true, tokenVersion: true },
  });
  if (!account || (verified && Number(verified.tokenVersion ?? 0) !== account.tokenVersion)) throw new Error('当前账号无权使用 AI 工具');
  const now = Math.floor(Date.now() / 1000);
  return {
    id: String(account.id), sub: String(account.id), name: account.name ?? '', role: account.role,
    tokenVersion: account.tokenVersion, exp: Math.floor(Date.now() / 1000) + 3600, iat: now,
    ...(verified?.permissions ? { permissions: verified.permissions } : Array.isArray(runtimePermissions) ? { permissions: runtimePermissions.filter(permission => typeof permission === 'string') } : {}),
  };
}

export async function checkComment(id: number) {
  await requireCapability(id, 'canComment');
  const windowMs = 60_000;
  const result = consumeRateLimit(String(id), { scope: 'comment-write', windowMs, max: 60 });
  if (result.firstRejected) await recordThreshold('comment', String(id), id, windowMs);
  if (!result.allowed) throw new TRPCError({ code: 'TOO_MANY_REQUESTS', message: '评论过于频繁，请稍后重试' });
}
