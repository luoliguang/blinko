import { router, publicProcedure, authProcedure, superAdminAuthMiddleware, demoAuthMiddleware } from '../middleware';
import { TRPCError } from '@trpc/server';
import { z } from 'zod';
import { prisma } from '../prisma';
import { Prisma } from '@prisma/client';
import { hashPassword, verifyPassword } from '@prisma/seed';
import { generateTOTP, generateTOTPQRCode, verifyTOTP, generateApiToken } from "@server/lib/helper";
import { recordThreshold } from '../lib/accountOperations';
import { changeAccount } from './operations';
import { createSeed } from '@prisma/seedData';
import { getGlobalConfig } from './config';
import { getTurnstilePublicConfig, verifyTurnstileToken } from '@server/lib/turnstile';
import { consumeRateLimit } from '@server/lib/requestRateLimit';

const REGISTRATION_LOCK_ID = 72861933;

// Registration is allowed only when the global `isAllowRegister` config is
// explicitly true. Anything else — missing, false, or a malformed/stringified
// value — denies. This default-deny is safer than the old `=== false` check,
// which let any non-boolean value through, and it reads the global row (userId
// null) explicitly so a stray per-user row can't flip the decision.
const isRegistrationAllowed = async (db: Pick<typeof prisma, 'config'> = prisma): Promise<boolean> => {
  const row = await db.config.findFirst({ where: { key: 'isAllowRegister', userId: null } });
  const value = (row?.config as any)?.value;
  return value === true || value === 'true';
};

export const userRouter = router({
  list: authProcedure.use(superAdminAuthMiddleware)
    .meta({
      openapi: {
        method: 'GET', path: '/v1/user/list', summary: 'Find user list',
        description: 'Find user list, need super admin permission', tags: ['User']
      }
    })
    .input(z.void())
    .output(z.array(z.object({
      id: z.number(),
      name: z.string().nullable(),
      nickname: z.string().nullable(),
      role: z.string(),
      loginType: z.string().nullable(),
      image: z.string().nullable(),
      description: z.string().nullable(),
      linkAccountId: z.number().nullable(),
      createdAt: z.date(),
      updatedAt: z.date(),
      disabledAt: z.date().nullable(),
    })))
    .query(async () => {
      return await prisma.accounts.findMany({
        where: { deletedAt: null },
        select: {
          id: true, name: true, nickname: true, role: true, loginType: true,
          image: true, description: true, linkAccountId: true,
          createdAt: true, updatedAt: true, disabledAt: true,
        }
      })
    }),
  publicUserList: publicProcedure
    .meta({
      openapi: {
        method: 'GET', path: '/v1/user/public-user-list', summary: 'Find public user list',
        description: 'Find public user list without admin permission. Only returns non-sensitive information.', tags: ['User']
      }
    })
    .input(z.void())
    .output(z.array(z.object({
      id: z.number().int(),
      nickname: z.string(),
      image: z.string().nullable(),
      description: z.string().nullable(),
    })))
    .query(async () => {
      // Security fix: Only return non-sensitive public information
      // Removed: name, role, loginType, createdAt, updatedAt, linkAccountId
      return await prisma.accounts.findMany({
        where: { disabledAt: null, deletedAt: null },
        select: {
          id: true,
          nickname: true,
          image: true,
          description: true,
          // Removed sensitive fields: name, role, loginType, createdAt, updatedAt, linkAccountId
        }
      })
    }),
  nativeAccountList: authProcedure
    .meta({
      openapi: {
        method: 'GET', path: '/v1/user/native-account-list', summary: 'Find native account list',
        description: 'find native account list which use username and password to login', tags: ['User']
      }
    })
    .input(z.void())
    .output(z.array(z.object({
      id: z.number().int(),
      name: z.string(),
      nickname: z.string(),
    })))
    .query(async () => {
      const accounts = await prisma.accounts.findMany({
        where: {
          disabledAt: null,
          deletedAt: null,
          loginType: '',
          NOT: {
            id: {
              in: (await prisma.accounts.findMany({
                where: { linkAccountId: { not: null } },
                select: { linkAccountId: true }
              })).map(a => a.linkAccountId!)
            }
          }
        },
        select: {
          id: true,
          name: true,
          nickname: true,
        }
      })
      return accounts
    }),
  linkAccount: authProcedure
    .meta({
      openapi: {
        method: 'POST', path: '/v1/user/link-account', summary: 'Link account',
        description: 'Link account', tags: ['User']
      }
    })
    .input(z.object({
      id: z.number(),
      originalPassword: z.string().min(1)
    }))
    .output(z.boolean())
    .mutation(async ({ input, ctx }) => {
      const user = await prisma.accounts.findFirst({ where: { id: input.id } })
      if (!user) {
        throw new TRPCError({ code: 'NOT_FOUND', message: 'User not found' })
      }
      if (user.id === Number(ctx.id) || user.loginType || !user.password || !(await verifyPassword(input.originalPassword, user.password))) {
        throw new TRPCError({ code: 'UNAUTHORIZED', message: 'Invalid account credentials' });
      }
      await prisma.accounts.update({ where: { id: Number(ctx.id) }, data: { linkAccountId: user.id } })
      return true
    }),
  unlinkAccount: authProcedure
    .meta({
      openapi: {
        method: 'POST', path: '/v1/user/unlink-account', summary: 'Unlink account',
        description: 'Unlink account', tags: ['User']
      }
    })
    .input(z.object({ id: z.number() }))
    .output(z.boolean())
    .mutation(async ({ input, ctx }) => {
      if (input.id !== Number(ctx.id)) {
        throw new TRPCError({ code: 'FORBIDDEN', message: 'You can only unlink your own account' });
      }
      await prisma.accounts.updateMany({
        where: { linkAccountId: input.id },
        data: { linkAccountId: null }
      })
      return true
    }),
  detail: authProcedure
    .meta({
      openapi: {
        method: 'GET', path: '/v1/user/detail', summary: 'Find user detail from user id',
        description: 'Find user detail from user id, need login. Can only view own info unless superadmin.', tags: ['User']
      }
    })
    .input(z.object({ id: z.number().optional() }))
    .output(z.object({
      id: z.number(),
      name: z.string(),
      nickName: z.string(),
      token: z.string(),
      isLinked: z.boolean(),
      loginType: z.string(),
      image: z.string().nullable(),
      role: z.string()
    }))
    .query(async ({ input, ctx }) => {
      const requestedId = input.id ?? Number(ctx.id);
      const currentUserId = Number(ctx.id);

      // Get current user to check permissions
      const currentUser = await prisma.accounts.findFirst({
        where: { id: currentUserId }
      });

      if (!currentUser) {
        throw new TRPCError({
          code: 'UNAUTHORIZED',
          message: 'Current user not found'
        });
      }

      // Security fix: Only allow viewing own info unless current user is superadmin
      if (requestedId !== currentUserId) {
        if (currentUser.role !== 'superadmin') {
          throw new TRPCError({
            code: 'UNAUTHORIZED',
            message: 'You can only view your own information'
          });
        }
      }

      // Get requested user
      const user = await prisma.accounts.findFirst({
        where: { id: requestedId }
      });

      if (!user) {
        throw new TRPCError({
          code: 'NOT_FOUND',
          message: 'User not found'
        });
      }

      const isLinked = await prisma.accounts.findFirst({
        where: { linkAccountId: requestedId }
      });

      // Security fix: Only return token when viewing own info
      const token = requestedId === currentUserId ? (user.apiToken ?? '') : '';

      return {
        id: requestedId,
        name: user.name ?? '',
        nickName: user.nickname ?? '',
        token: token,
        loginType: user.loginType ?? '',
        isLinked: isLinked ? true : false,
        image: user.image ?? null,
        role: user.role ?? ''
      }
    }),
  canRegister: publicProcedure
    .meta({ openapi: { method: 'POST', path: '/v1/user/can-register', summary: 'Check if can register admin', tags: ['User'] } })
    .input(z.void())
    .output(z.boolean())
    .mutation(async () => {
      try {
        const count = await prisma.accounts.count()
        if (count == 0) {
          return true
        } else {
          return await isRegistrationAllowed()
        }
      } catch {
        console.info(JSON.stringify({ event: 'security.registration_config_error' }))
        return false
      }
    }),
  registrationConfig: publicProcedure
    .meta({ openapi: { method: 'GET', path: '/v1/user/registration-config', summary: 'Get public registration configuration', tags: ['User'] } })
    .input(z.void())
    .output(z.object({
      enabled: z.boolean(),
      turnstileRequired: z.boolean(),
      turnstileConfigured: z.boolean(),
      turnstileSiteKey: z.string().nullable(),
    }))
    .query(async () => {
      const count = await prisma.accounts.count()
      const enabled = count === 0 ? true : await isRegistrationAllowed()
      const turnstile = getTurnstilePublicConfig()
      return {
        enabled,
        turnstileRequired: count > 0,
        turnstileConfigured: turnstile.configured,
        turnstileSiteKey: turnstile.siteKey,
      }
    }),
  register: publicProcedure
    .meta({
      openapi: {
        method: 'POST', path: '/v1/user/register', summary: 'Register user or admin',
        description: 'Register user or admin. Human verification is required after the first account.', tags: ['User']
      }
    })
    .input(z.object({
      name: z.string().trim().min(1).max(64),
      password: z.string().min(1).max(128),
      turnstileToken: z.string().max(2048).optional(),
      source: z.enum(['web', 'app', 'api']).optional(),
    }))
    .output(z.union([z.boolean(), z.any()]))
    .mutation(async ({ input, ctx }) => {
      const { name, password, turnstileToken } = input
      const registrationSource = input.source ?? 'web'
      const rateLimit = consumeRateLimit(ctx?.ip || 'unknown', { windowMs: 15 * 60 * 1000, max: 10, scope: 'registration' })
      if (rateLimit.firstRejected) await recordThreshold('registration', ctx?.ip || 'unknown', null, 15 * 60 * 1000)
      if (!rateLimit.allowed) {
        throw new TRPCError({ code: 'TOO_MANY_REQUESTS', message: 'Too many registration attempts. Please try again later.' })
      }

      const initialCount = await prisma.accounts.count()
      let humanVerified = false
      if (initialCount > 0) {
        if (!(await isRegistrationAllowed())) {
          throw new TRPCError({ code: 'FORBIDDEN', message: 'not allow register' })
        }
        const verification = await verifyTurnstileToken({ token: turnstileToken, remoteIp: ctx?.ip })
        if (!verification.success) {
          console.info(JSON.stringify({
            event: 'security.turnstile',
            result: verification.reason,
            errorCodes: verification.errorCodes,
            path: 'users.register',
            ip: ctx?.ip ?? null,
          }))
          if (verification.reason === 'not_configured' || verification.reason === 'verification_unavailable') {
            throw new TRPCError({ code: 'PRECONDITION_FAILED', message: 'Human verification is temporarily unavailable. Please try again later.' })
          }
          if (verification.reason === 'missing_token') {
            throw new TRPCError({ code: 'BAD_REQUEST', message: 'Please complete human verification.' })
          }
          throw new TRPCError({ code: 'BAD_REQUEST', message: 'Human verification failed. Please try again.' })
        }
        humanVerified = true
      }

      const passwordHash = await hashPassword(password)
      const firstAccountId = await prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(${REGISTRATION_LOCK_ID})::text`
        const currentCount = await tx.accounts.count()
        if (currentCount === 0) {
          if (initialCount !== 0) {
            throw new TRPCError({ code: 'CONFLICT', message: 'Registration state changed. Please try again.' })
          }
          const res = await tx.accounts.create({
            data: {
              name,
              password: passwordHash,
              nickname: name,
              role: 'superadmin',
              registrationSource: 'setup',
            }
          })
          await tx.accounts.update({
            where: { id: res.id },
            data: {
              apiToken: await generateApiToken({ id: res.id, name, role: 'superadmin' }, undefined, tx)
            }
          })
          await tx.config.create({
            data: {
              key: 'theme',
              config: { value: 'system' },
              userId: res.id
            }
          })
          return res.id
        }
        if (!humanVerified) {
          throw new TRPCError({ code: 'PRECONDITION_FAILED', message: 'Please complete human verification and try again.' })
        }
        if (!(await isRegistrationAllowed(tx))) {
          throw new TRPCError({ code: 'FORBIDDEN', message: 'not allow register' })
        }
        const hasSameUser = await tx.accounts.findFirst({ where: { name } })
        if (hasSameUser) {
          await recordThreshold('registration_conflict', ctx?.ip || 'unknown', null, 15 * 60 * 1000)
          throw new TRPCError({
            code: 'CONFLICT',
            message: 'Username already exists'
          });
        }
        const res = await tx.accounts.create({ data: { name, password: passwordHash, nickname: name, role: 'user', registrationSource } })
        await tx.accounts.update({ where: { id: res.id }, data: { apiToken: await generateApiToken({ id: res.id, name, role: 'user' }, undefined, tx) } })
        return null
      }, { timeout: 15000, maxWait: 10000 })
      if (firstAccountId !== null) await createSeed(firstAccountId)
      return true
    }),
  regenToken: authProcedure
    .meta({ openapi: { method: 'POST', path: '/v1/user/regen-token', summary: 'Regen token', tags: ['User'] } })
    .input(z.void())
    .output(z.boolean())
    .mutation(async ({ ctx }) => {
      const user = await prisma.accounts.findFirst({ where: { id: Number(ctx.id), deletedAt: null } })
      if (user) {
        const token = await generateApiToken({ id: user.id, name: user.name ?? '', role: user.role })

        await prisma.accounts.update({ where: { id: user.id }, data: { apiToken: token } })
        return true
      } else {
        return false
      }
    }),
  genLowPermToken: authProcedure
    .meta({ openapi: { method: 'POST', path: '/v1/user/gen-low-perm-token', summary: 'Generate low permission token', tags: ['User'] } })
    .input(z.void())
    .output(z.object({
      token: z.string()
    }))
    .mutation(async ({ ctx }) => {
      const user = await prisma.accounts.findFirst({ where: { id: Number(ctx.id), deletedAt: null } });
      if (!user) {
        throw new TRPCError({ code: 'NOT_FOUND', message: 'User not found' });
      }

      const token = await generateApiToken({
        id: user.id,
        name: user.name ?? '',
        role: user.role,
      }, ['notes.upsert', 'ai.completions']);

      return { token };
    }),
  genTokenByUserId: authProcedure.use(superAdminAuthMiddleware)
    .meta({
      openapi: {
        method: 'POST',
        path: '/v1/user/gen-token-by-user-id',
        summary: 'Generate tokens by user IDs',
        description: 'Generate tokens for specific users by user IDs, need super admin permission',
        tags: ['User']
      }
    })
    .input(z.object({
      userIds: z.array(z.number())
    }))
    .output(z.array(z.object({
      userId: z.number(),
      token: z.string(),
      name: z.string(),
      success: z.boolean(),
      error: z.string().optional()
    })))
    .mutation(async ({ input }) => {
      const results: Array<{
        userId: number;
        token: string;
        name: string;
        success: boolean;
        error?: string;
      }> = [];

      for (const userId of input.userIds) {
        try {
          const user = await prisma.accounts.findFirst({ where: { id: userId, deletedAt: null } });
          if (!user) {
            results.push({
              userId,
              token: '',
              name: '',
              success: false,
              error: 'User not found'
            });
            continue;
          }

          const token = await generateApiToken({
            id: user.id,
            name: user.name ?? '',
            role: user.role
          });

          results.push({
            userId: user.id,
            token,
            name: user.name ?? '',
            success: true
          });
        } catch (error) {
          results.push({
            userId,
            token: '',
            name: '',
            success: false,
            error: error instanceof Error ? error.message : 'Unknown error'
          });
        }
      }

      return results;
    }),
  upsertUser: authProcedure.use(demoAuthMiddleware)
    .meta({
      openapi: {
        method: 'POST', path: '/v1/user/upsert', summary: 'Update or create user',
        description: 'Update or create user, need login. Can only update own account.', tags: ['User']
      }
    })
    .input(z.object({
      id: z.number().optional(),
      name: z.string().optional(),
      originalPassword: z.string().optional(),
      password: z.string().optional(),
      nickname: z.string().optional(),
      image: z.string().optional()
    }))
    .output(z.union([z.boolean(), z.any()]))
    .mutation(async ({ input, ctx }) => {
      return prisma.$transaction(async (tx) => {
        const { id, nickname, name, password, originalPassword, image } = input
        const currentUserId = Number(ctx.id)

        const currentUser = await tx.accounts.findFirst({
          where: { id: currentUserId, disabledAt: null, deletedAt: null }
        });

        if (!currentUser) {
          throw new TRPCError({
            code: 'UNAUTHORIZED',
            message: 'Current user not found'
          });
        }

        const update: Prisma.accountsUpdateInput = {}
        if (id) {
          const targetId = id;
          
          // Security fix: Ownership check - only allow updating own account unless superadmin
          if (targetId !== currentUserId && currentUser.role !== 'superadmin') {
            throw new TRPCError({
              code: 'FORBIDDEN',
              message: 'You can only update your own account'
            });
          }

          const targetUser = await tx.accounts.findFirst({
            where: { id: targetId, deletedAt: null }
          });

          if (!targetUser) {
            throw new TRPCError({
              code: 'NOT_FOUND',
              message: 'User not found'
            });
          }

          // Security fix: If updating password, originalPassword is required
          if (password) {
            if (!originalPassword) {
              throw new TRPCError({
                code: 'BAD_REQUEST',
                message: 'Original password is required when changing password'
              });
            }

            // Verify original password
            if (!(await verifyPassword(originalPassword, targetUser.password ?? ''))) {
              throw new TRPCError({
                code: 'UNAUTHORIZED',
                message: 'Original password is incorrect'
              });
            }

            const passwordHash = await hashPassword(password);
            update.password = passwordHash;
            update.tokenVersion = { increment: 1 };
            update.apiToken = '';
          }

          if (name) update.name = name;
          if (nickname) update.nickname = nickname;
          if (image) update.image = image;

          const updated = await tx.accounts.updateMany({ where: { id: targetId, deletedAt: null }, data: update });
          if (updated.count !== 1) {
            throw new TRPCError({ code: 'NOT_FOUND', message: 'User not found' });
          }
          if (password) {
            await tx.adminAudit.create({
              data: {
                actorId: currentUserId,
                action: 'account.credentials',
                target: `#${targetId}`,
                reason: '用户修改登录密码',
                changes: {
                  before: { name: targetUser.name, nickname: targetUser.nickname },
                  after: { name: name ?? targetUser.name, nickname: nickname ?? targetUser.nickname, credentialsChanged: true }
                }
              }
            });
          }
          return true;
        } else {
          throw new TRPCError({ code: 'FORBIDDEN', message: 'Account creation is only available through verified registration' });
        }
      })
    }),
  upsertUserByAdmin: authProcedure.use(superAdminAuthMiddleware).use(demoAuthMiddleware)
    .meta({
      openapi: {
        method: 'POST', path: '/v1/user/upsert-by-admin', summary: 'Update or create user by admin'
        , description: 'Create an account or update its credentials. Requires super admin permission.', tags: ['User']
      }
    })
    .input(z.object({
      id: z.number().optional(),
      name: z.string().trim().min(1).max(64).optional(),
      password: z.string().min(1).max(128).optional(),
      nickname: z.string().trim().max(64).optional(),
      reason: z.string().trim().max(500).optional(),
    }))
    .output(z.boolean())
    .mutation(async ({ input, ctx }) => {
      return prisma.$transaction(async (tx) => {
        const actorId = Number(ctx.id)
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(72861934)::text`
        const { id, nickname, name, password, reason } = input
        if (id) {
          const target = await tx.accounts.findFirst({ where: { id, deletedAt: null }, select: { name: true, nickname: true, role: true } })
          if (!target) throw new TRPCError({ code: 'NOT_FOUND', message: 'User not found' })
          const update: Prisma.accountsUpdateInput = {}
          if (name && name !== target.name) {
            const hasSameUser = await tx.accounts.findFirst({ where: { name } })
            if (hasSameUser) throw new TRPCError({ code: 'CONFLICT', message: 'Username already exists' })
            update.name = name
          }
          if (nickname) update.nickname = nickname
          if (password) {
            update.password = await hashPassword(password)
            update.tokenVersion = { increment: 1 }
            update.apiToken = ''
          }
          if (!Object.keys(update).length) return true
          await tx.accounts.update({ where: { id }, data: update })
          await tx.adminAudit.create({ data: { actorId, action: 'account.credentials', target: `#${id}`, reason: reason || '管理员更新账号资料', changes: { before: target, after: { name: name ?? target.name, nickname: nickname ?? target.nickname, credentialsChanged: !!password } } } })
          return true
        }
        if (!name || !password) throw new TRPCError({ code: 'BAD_REQUEST', message: 'Username and password are required' })
        const hasSameUser = await tx.accounts.findFirst({ where: { name } })
        if (hasSameUser) throw new TRPCError({ code: 'CONFLICT', message: 'Username already exists' })
        const passwordHash = await hashPassword(password)
        const res = await tx.accounts.create({ data: { name, password: passwordHash, nickname: name, role: 'user', registrationSource: 'admin' } })
        await tx.accounts.update({ where: { id: res.id }, data: { apiToken: await generateApiToken({ id: res.id, name, role: 'user' }, undefined, tx) } })
        await tx.adminAudit.create({ data: { actorId, action: 'account.create', target: `#${res.id}`, reason: reason || '管理员创建账号', changes: { name, role: 'user' } } })
        return true
      })
    }),
  generate2FASecret: authProcedure.use(demoAuthMiddleware)
    .input(z.object({
      name: z.string()
    }))
    .mutation(async ({ input }) => {
      const secret = generateTOTP();
      const qrCode = generateTOTPQRCode(input.name, secret);
      return { secret, qrCode };
    }),
  verify2FAToken: authProcedure.use(demoAuthMiddleware)
    .input(z.object({
      token: z.string(),
      secret: z.string()
    }))
    .mutation(async ({ input }) => {
      const isValid = verifyTOTP(input.token, input.secret);
      if (!isValid) {
        throw new Error('Invalid verification code');
      }
      return true;
    }),
  deleteUser: authProcedure.use(superAdminAuthMiddleware).use(demoAuthMiddleware)
    .meta({
      openapi: {
        method: 'DELETE', path: '/v1/user/delete', summary: 'Disable and delete user',
        description: 'Soft-delete an account after name confirmation. Content is retained for audit and recovery. Requires super admin permission.', tags: ['User']
      }
    })
    .input(z.object({ id: z.number(), confirmation: z.string(), reason: z.string().trim().min(1).max(500).default('管理员删除账号') }))
    .output(z.boolean())
    .mutation(async ({ input, ctx }) => changeAccount({ id: input.id, action: 'delete', confirmation: input.confirmation, reason: input.reason }, ctx)),
  login: publicProcedure
    .meta({
      openapi: {
        method: 'POST',
        path: '/v1/user/login',
        summary: 'Legacy login disabled',
        description: 'Disabled. Use /api/auth/login to establish an HttpOnly session.',
        tags: ['User']
      }
    })
    .input(z.object({ name: z.string(), password: z.string() }))
    .output(z.never())
    .mutation(async () => {
      throw new TRPCError({
        code: 'FORBIDDEN',
        message: 'Legacy login is disabled; use /api/auth/login',
      });
    }),
})
