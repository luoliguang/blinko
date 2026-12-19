import { randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { TRPCError } from '@trpc/server';
import { z } from 'zod';
import { authProcedure, demoAuthMiddleware, router, superAdminAuthMiddleware } from '../middleware';
import type { Context } from '../context';
import { prisma } from '../prisma';
import { accountSummary } from '../lib/accountOperations';
import { FileService } from '../lib/files';

const admin = authProcedure.use(superAdminAuthMiddleware);
const write = admin.use(demoAuthMiddleware);
const id = z.number().int().positive();
const reason = z.string().trim().min(1).max(500);
const pageInput = z.object({ page: id.default(1), size: id.max(100).default(20) });
const paging = ({ page, size }: z.infer<typeof pageInput>) => ({ skip: (page - 1) * size, take: size });
const role = z.enum(['user', 'superadmin']);
const moderation = z.enum(['visible', 'hidden', 'deleted']);
const accountAction = z.enum(['permissions', 'disable', 'enable', 'logout', 'delete']);
const changeInput = z.object({ id, action: accountAction, reason, role: role.optional(), canPublish: z.boolean().optional(), canComment: z.boolean().optional(), canUseAi: z.boolean().optional(), confirmation: z.string().optional() });
const conflict = () => new TRPCError({ code: 'CONFLICT', message: '记录状态已变更，请刷新后重试' });

async function operator(tx: Prisma.TransactionClient, ctx: Context) {
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(72861934)::text`;
  const actorId = Number(ctx.id);
  const actor = await tx.accounts.findFirst({ where: { id: actorId, role: 'superadmin', disabledAt: null, deletedAt: null, tokenVersion: Number(ctx.tokenVersion ?? 0) }, select: { id: true } });
  if (!actor) throw new TRPCError({ code: 'FORBIDDEN' });
  return actorId;
}

async function applyAccountChange(tx: Prisma.TransactionClient, actorId: number, input: z.infer<typeof changeInput>, batch = false) {
  if (actorId === input.id) throw new TRPCError({ code: 'FORBIDDEN', message: '无法通过此操作修改当前管理员账号' });
  const account = await tx.accounts.findFirst({ where: { id: input.id, deletedAt: null }, select: { name: true, role: true, disabledAt: true, canPublish: true, canComment: true, canUseAi: true } });
  if (!account) throw new TRPCError({ code: 'NOT_FOUND' });
  if (batch && account.role !== 'user') throw new TRPCError({ code: 'FORBIDDEN' });
  const revoke = { tokenVersion: { increment: 1 }, apiToken: '' };
  let data: Prisma.accountsUpdateInput = revoke;
  const now = new Date();
  switch (input.action) {
    case 'permissions':
      if (account.role === 'superadmin' && input.role && input.role !== 'superadmin') {
        const remaining = await tx.accounts.count({ where: { role: 'superadmin', disabledAt: null, deletedAt: null, id: { not: input.id } } });
        if (remaining === 0) throw new TRPCError({ code: 'FORBIDDEN', message: '至少需要保留一名可用的超级管理员' });
      }
      data = { ...revoke, role: input.role, canPublish: input.canPublish, canComment: input.canComment, canUseAi: input.canUseAi };
      break;
    case 'disable':
      if (account.disabledAt) throw conflict();
      data = { ...revoke, disabledAt: now };
      break;
    case 'enable':
      if (!account.disabledAt) throw conflict();
      data = { ...revoke, disabledAt: null };
      break;
    case 'delete':
      if (account.role === 'superadmin' || (!batch && input.confirmation !== account.name)) throw new TRPCError({ code: 'BAD_REQUEST', message: '请检查目标账号角色和确认账号名' });
      data = { ...revoke, deletedAt: now, disabledAt: now };
      await tx.notes.updateMany({ where: { accountId: input.id }, data: { isShare: false } });
      await tx.attachments.updateMany({ where: { accountId: input.id }, data: { isShare: false } });
      await tx.conversation.updateMany({ where: { accountId: input.id }, data: { isShare: false } });
      break;
    case 'logout': break;
  }
  const after = await tx.accounts.update({ where: { id: input.id }, data, select: { role: true, canPublish: true, canComment: true, canUseAi: true } });
  await tx.adminAudit.create({ data: { actorId, action: `account.${input.action}`, target: `#${input.id}`, reason: input.reason, changes: { before: { role: account.role, canPublish: account.canPublish, canComment: account.canComment, canUseAi: account.canUseAi }, after } } });
}

export async function changeAccount(input: z.infer<typeof changeInput>, ctx: Context) {
  return prisma.$transaction(async tx => {
    const actorId = await operator(tx, ctx);
    await applyAccountChange(tx, actorId, input);
    return true;
  });
}

function reviewable(state: z.infer<typeof moderation>): Prisma.notesWhereInput {
  const base = { moderationState: state, isShare: true, isRecycle: false };
  if (state !== 'visible') return base;
  return { ...base, sharePassword: '', OR: [{ shareExpiryDate: null }, { shareExpiryDate: { gt: new Date() } }] };
}

export const operationsRouter = router({
  accounts: admin.input(pageInput.extend({ search: z.string().trim().max(128), status: z.enum(['all', 'active', 'disabled', 'deleted']), role: role.optional(), sort: z.enum(['createdAt', 'lastActiveAt', 'name', 'notes']), direction: z.enum(['asc', 'desc']) })).query(async ({ input }) => {
    const where: Prisma.accountsWhereInput = {
      deletedAt: input.status === 'deleted' ? { not: null } : input.status === 'all' ? undefined : null,
      disabledAt: input.status === 'disabled' ? { not: null } : input.status === 'active' ? null : undefined,
      role: input.role,
      ...(input.search && { OR: [{ name: { contains: input.search, mode: 'insensitive' } }, { nickname: { contains: input.search, mode: 'insensitive' } }, ...(/^\d{1,9}$/.test(input.search) ? [{ id: Number(input.search) }] : [])] }),
    };
    const orderBy = input.sort === 'notes' ? { notes: { _count: input.direction } } : input.sort === 'lastActiveAt' ? { lastActiveAt: { sort: input.direction, nulls: 'last' as const } } : { [input.sort]: input.direction };
    const [total, items] = await prisma.$transaction([prisma.accounts.count({ where }), prisma.accounts.findMany({ where, ...paging(input), orderBy: [orderBy, { id: 'asc' }], select: accountSummary })], { isolationLevel: 'RepeatableRead' });
    return { total, items };
  }),
  accountDetail: admin.input(z.object({ id })).query(async ({ input }) => {
    const account = await prisma.accounts.findFirst({
      where: { id: input.id },
      select: { ...accountSummary, loginType: true, image: true, description: true, updatedAt: true },
    });
    if (!account) throw new TRPCError({ code: 'NOT_FOUND' });
    const [visible, hidden, deleted, risks, openRisks] = await prisma.$transaction([
      prisma.notes.count({ where: { ...reviewable('visible'), accountId: input.id } }),
      prisma.notes.count({ where: { ...reviewable('hidden'), accountId: input.id } }),
      prisma.notes.count({ where: { ...reviewable('deleted'), accountId: input.id } }),
      prisma.riskEvent.count({ where: { accountId: input.id } }),
      prisma.riskEvent.count({ where: { accountId: input.id, resolvedAt: null } }),
    ], { isolationLevel: 'RepeatableRead' });
    return { ...account, publicNotes: { visible, hidden, deleted }, riskEvents: { total: risks, open: openRisks } };
  }),
  changeAccount: write.input(changeInput).mutation(({ input, ctx }) => changeAccount(input, ctx)),
  changeAccounts: write.input(z.object({ ids: z.array(id).min(1).max(100), action: z.enum(['disable', 'delete']), reason, confirmation: z.string().optional() }).refine(value => value.action !== 'delete' || value.confirmation === `DELETE ${new Set(value.ids).size}`, { message: '请输入正确的删除确认内容' })).mutation(async ({ input, ctx }) => {
    const ids = [...new Set(input.ids)].sort((a, b) => a - b);
    return prisma.$transaction(async tx => {
      const actorId = await operator(tx, ctx);
      for (const id of ids) {
        await applyAccountChange(tx, actorId, { id, action: input.action, reason: input.reason }, true);
      }
      return { count: ids.length };
    }, { timeout: 30_000 });
  }),
  notes: admin.input(pageInput.extend({ accountId: id.optional(), state: moderation, search: z.string().trim().max(128).optional() })).query(async ({ input }) => {
    const where: Prisma.notesWhereInput = { ...reviewable(input.state), accountId: input.accountId, ...(input.search ? { AND: [{ OR: [{ content: { contains: input.search, mode: 'insensitive' } }, { account: { name: { contains: input.search, mode: 'insensitive' } } }] }] } : {}) };
    const [total, items] = await prisma.$transaction([prisma.notes.count({ where }), prisma.notes.findMany({ where, ...paging(input), orderBy: { id: 'desc' }, select: { id: true, content: true, createdAt: true, updatedAt: true, moderationState: true, account: { select: { id: true, name: true } } } })], { isolationLevel: 'RepeatableRead' });
    return { total, items };
  }),
  moderate: write.input(z.object({ ids: z.array(id).min(1).max(100), state: moderation, action: z.enum(['hide', 'delete', 'restore', 'purge']), reason, confirmation: z.string().optional() })).mutation(async ({ input, ctx }) => {
    const { count, paths } = await prisma.$transaction(async tx => {
    const actorId = await operator(tx, ctx);
    const ids = [...new Set(input.ids)].sort((a, b) => a - b);
    await tx.$queryRaw`SELECT id FROM notes WHERE id IN (${Prisma.join(ids)}) ORDER BY id FOR UPDATE`;
    const where = { ...reviewable(input.state), id: { in: ids } };
    if (await tx.notes.count({ where }) !== ids.length) throw conflict();
    const action = input.action;
    if ((action === 'purge' && (input.state !== 'deleted' || input.confirmation !== `DELETE ${ids.length}`)) || (action === 'hide' && input.state !== 'visible') || (action === 'delete' && input.state === 'deleted') || (action === 'restore' && input.state === 'visible')) throw conflict();
    let paths: string[] = [];
    if (action === 'purge') {
      const noteId = { in: ids };
      const attachments = await tx.attachments.findMany({ where: { noteId }, select: { path: true } });
      paths = attachments.map(item => item.path).filter(Boolean);
      await tx.noteReference.deleteMany({ where: { OR: [{ fromNoteId: noteId }, { toNoteId: noteId }] } });
      await tx.tagsToNote.deleteMany({ where: { noteId } });
      await tx.comments.deleteMany({ where: { noteId } });
      await tx.attachments.deleteMany({ where: { noteId } });
      await tx.notes.deleteMany({ where });
    } else {
      await tx.notes.updateMany({ where, data: { moderationState: action === 'hide' ? 'hidden' : action === 'delete' ? 'deleted' : 'visible' } });
    }
    await tx.adminAudit.create({ data: { actorId, action: `note.${action}`, target: ids.map(n => `#${n}`).join(', '), reason: input.reason, changes: { previous: input.state, ids, ...(action === 'purge' ? { purgedAttachments: paths.length } : {}) } } });
    return { count: ids.length, paths };
    });
    for (const path of paths) {
      try {
        await FileService.deleteFile(path);
      } catch (error) {
        console.error(`Purged note attachment cleanup failed: ${path}`, error);
      }
    }
    return count;
  }),
  risks: admin.input(pageInput.extend({ resolved: z.boolean(), kind: z.string().trim().max(64).optional() })).query(async ({ input }) => {
    const where: Prisma.riskEventWhereInput = { resolvedAt: input.resolved ? { not: null } : null, kind: input.kind || undefined };
    const [total, items] = await prisma.$transaction([prisma.riskEvent.count({ where }), prisma.riskEvent.findMany({ where, ...paging(input), orderBy: { id: 'desc' }, select: { id: true, accountId: true, kind: true, detail: true, occurrences: true, createdAt: true, resolvedBy: true, resolution: true, resolvedAt: true } })], { isolationLevel: 'RepeatableRead' });
    const relatedIds = [...new Set(items.flatMap(item => [item.accountId, item.resolvedBy]).filter((value): value is number => typeof value === 'number'))];
    const people = relatedIds.length ? await prisma.accounts.findMany({ where: { id: { in: relatedIds } }, select: { id: true, name: true, nickname: true } }) : [];
    const names = new Map(people.map(person => [person.id, person.nickname || person.name]));
    return { total, items: items.map(item => ({ ...item, accountName: item.accountId ? names.get(item.accountId) ?? `#${item.accountId}` : null, resolverName: item.resolvedBy ? names.get(item.resolvedBy) ?? `#${item.resolvedBy}` : null })) };
  }),
  mark: write.input(z.object({ id, reason })).mutation(({ input, ctx }) => prisma.$transaction(async tx => {
    const actorId = await operator(tx, ctx);
    await tx.accounts.findUniqueOrThrow({ where: { id: input.id } });
    const event = await tx.riskEvent.create({ data: { dedupKey: randomUUID(), kind: 'manual', accountId: input.id, detail: input.reason } });
    await tx.adminAudit.create({ data: { actorId, action: 'risk.mark', target: `#${input.id}`, reason: input.reason, changes: { eventId: event.id } } });
    return true;
  })),
  resolve: write.input(z.object({ id, reason })).mutation(({ input, ctx }) => prisma.$transaction(async tx => {
    const actorId = await operator(tx, ctx);
    const result = await tx.riskEvent.updateMany({ where: { id: input.id, resolvedAt: null }, data: { resolvedAt: new Date(), resolvedBy: actorId, resolution: input.reason } });
    if (!result.count) throw conflict();
    await tx.adminAudit.create({ data: { actorId, action: 'risk.resolve', target: `#${input.id}`, reason: input.reason } });
    return true;
  })),
  audit: admin.input(pageInput.extend({ search: z.string().trim().max(128).optional(), action: z.string().trim().max(64).optional() })).query(async ({ input }) => {
    const where: Prisma.adminAuditWhereInput = {
      ...(input.action ? { action: input.action } : {}),
      ...(input.search ? { OR: [{ target: { contains: input.search, mode: 'insensitive' } }, { reason: { contains: input.search, mode: 'insensitive' } }, { action: { contains: input.search, mode: 'insensitive' } }] } : {}),
    };
    const [total, items] = await prisma.$transaction([prisma.adminAudit.count({ where }), prisma.adminAudit.findMany({ where, ...paging(input), orderBy: { id: 'desc' } })], { isolationLevel: 'RepeatableRead' });
    const actorIds = [...new Set(items.map(item => item.actorId))];
    const actors = actorIds.length ? await prisma.accounts.findMany({ where: { id: { in: actorIds } }, select: { id: true, name: true, nickname: true } }) : [];
    const names = new Map(actors.map(actor => [actor.id, actor.nickname || actor.name]));
    return { total, items: items.map(item => ({ ...item, actorName: names.get(item.actorId) ?? `#${item.actorId}` })) };
  }),
});
