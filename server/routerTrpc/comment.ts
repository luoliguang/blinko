import { router, authProcedure, publicProcedure } from '../middleware';
import { TRPCError } from '@trpc/server';
import { z } from 'zod';
import { prisma } from '../prisma';
import { commentsSchema, accountsSchema, NotificationType } from '@shared/lib/prismaZodType';
import { checkComment, requireCapability } from '../lib/accountOperations';
import { CreateNotification } from './notification';
import { buildCommentWebhookPayload, commentAccountSelect, commentWebhookInclude, sendCommentWebhook, sendPersonalCommentWebhook } from '@server/lib/commentWebhook';

const accountSchema = accountsSchema.pick({
  id: true,
  name: true,
  nickname: true,
  image: true
});

const baseCommentSchema = commentsSchema.extend({
  account: accountSchema.nullable(),
});

const commentWithRelationsSchema: z.ZodType<any> = baseCommentSchema.extend({
  note: z.object({
    account: z.object({
      id: z.number()
    }).nullable()
  }).nullable(),
  replies: z.any().optional()
});

async function getNestedComments(commentIds: number[]): Promise<any[]> {
  if (commentIds.length === 0) return [];

  const comments = await prisma.comments.findMany({
    where: {
      parentId: {
        in: commentIds
      }
    },
    include: {
      account: {
        select: {
          id: true,
          name: true,
          nickname: true,
          image: true
        }
      }
    },
    orderBy: { createdAt: 'asc' }
  });

  for (const comment of comments as any[]) {
    comment.replies = await getNestedComments([comment.id]);
  }

  return comments;
}

async function getCommentDeleteSnapshots(rootComment: any): Promise<any[]> {
  const comments = [rootComment];
  const seenIds = new Set<number>([rootComment.id]);
  let parentIds = [rootComment.id];

  while (parentIds.length > 0) {
    const replies = await prisma.comments.findMany({
      where: {
        parentId: {
          in: parentIds
        }
      },
      include: {
        account: {
          select: commentAccountSelect
        }
      },
      orderBy: { createdAt: 'asc' }
    });
    const nextReplies = replies.filter((comment) => !seenIds.has(comment.id));
    if (nextReplies.length === 0) {
      break;
    }

    for (const reply of nextReplies) {
      seenIds.add(reply.id);
    }
    comments.push(...nextReplies);
    parentIds = nextReplies.map((comment) => comment.id);
  }

  return comments;
}

// Security fix: Check if user has access to a note
export async function checkNoteAccess(noteId: number, ctx: any): Promise<boolean> {
  const note = await prisma.notes.findFirst({
    where: { id: noteId },
    select: {
      accountId: true,
      isShare: true,
      moderationState: true,
      isRecycle: true,
      sharePassword: true,
      shareExpiryDate: true,
      account: { select: { disabledAt: true, deletedAt: true } }
    }
  });

  if (!note) {
    return false;
  }
  const ownerActive = !note.account || (!note.account.disabledAt && !note.account.deletedAt);
  if (!ownerActive) {
    return false;
  }

  // Check if note is publicly shared (no password, not expired)
  const isPubliclyShared = note.moderationState === 'visible' && !note.isRecycle && note.isShare && 
    note.sharePassword === '' && 
    (note.shareExpiryDate === null || note.shareExpiryDate > new Date());

  if (isPubliclyShared) {
    return true;
  }

  // If user is not authenticated, deny access to private notes
  if (!ctx.id) {
    return false;
  }

  const userId = Number(ctx.id);


  // Check if user is the note owner
  if (note.accountId === userId) {
    return true;
  }

  // Check if note is internally shared with the user
  const internalShare = await prisma.noteInternalShare.findFirst({
    where: {
      noteId: noteId,
      accountId: userId
    }
  });

  return !!internalShare;
}

export const commentRouter = router({
  create: authProcedure
    .meta({ openapi: { method: 'POST', path: '/v1/comment/create', summary: 'Create a comment', protect: true, tags: ['Comment'] } })
    .input(z.object({
      content: z.string().trim().min(1).max(10000),
      noteId: z.number(),
      parentId: z.number().optional(),
      guestName: z.string().optional()
    }))
    .output(z.boolean())
    .mutation(async function ({ input, ctx }) {
      const { content, noteId, parentId } = input;
      await checkComment(Number(ctx.id));

      // Security fix: Check if user has access to the note
      const hasAccess = await checkNoteAccess(noteId, ctx);
      if (!hasAccess) {
        throw new TRPCError({
          code: 'FORBIDDEN',
          message: 'You do not have permission to comment on this note'
        });
      }

      const note = await prisma.notes.findFirst({
        where: {
          id: noteId
        },
        select: {
          accountId: true,
          content: true
        }
      });

      if (!note) {
        throw new TRPCError({
          code: 'NOT_FOUND',
          message: 'Note not found'
        });
      }

      let parentComment: { accountId: number | null } | null = null;
      if (parentId) {
        parentComment = await prisma.comments.findFirst({
          where: { id: parentId, noteId }
        });
        if (!parentComment) {
          throw new Error('Parent comment not found');
        }
      }

      let validGuestUA = '';
      try {
        validGuestUA = JSON.stringify(ctx.userAgent)
      } catch (error) {
      }

      if (content.includes('@Blinko AI')) {
        await requireCapability(Number(ctx.id), 'canUseAi');
        import('@server/aiServer')
          .then(({ AiService }) => AiService.AIComment({ content, noteId }))
          .catch((error) => console.error('AI comment error:', error));
      }

      const comment = await prisma.comments.create({
        data: {
          content,
          noteId,
          parentId,
          accountId: ctx.id ? Number(ctx.id) : null,
          guestName: null,
          guestIP: ctx.ip?.toString(),
          guestUA: validGuestUA
        },
        include: commentWebhookInclude
      });
      sendCommentWebhook('comment.created', comment, ctx);

      // Personal webhooks (per-account, set by superadmin out-of-band):
      // 1. Notify the commenter about their own comment.
      sendPersonalCommentWebhook(comment.accountId, 'comment.created', comment, { audience: 'self' });
      // 2. If this is a reply, notify the parent comment's author (unless replying to self).
      if (parentComment?.accountId && parentComment.accountId !== comment.accountId) {
        sendPersonalCommentWebhook(parentComment.accountId, 'comment.created', comment, {
          audience: 'reply',
          parentCommentId: parentId
        });
      }

      if (Number(ctx.id) !== note?.accountId || !ctx.id) {
        CreateNotification({
          type: NotificationType.COMMENT,
          title: 'comment-notification',
          content: ctx.name + ':' + content,
          metadata: {
            noteId,
            commentId: comment.id,
            guestName: null,
            noteContent: note?.content?.substring(0, 80) ?? '',
          },
          accountId: Number(note?.accountId),
        })
      }
      return true
    }),

  list: publicProcedure
    .meta({ openapi: { method: 'POST', path: '/v1/comment/list', summary: 'Get comments list', tags: ['Comment'] } })
    .input(z.object({
      noteId: z.number(),
      page: z.number().default(1),
      size: z.number().default(20),
      orderBy: z.enum(['asc', 'desc']).default('desc')
    }))
    .output(z.object({
      total: z.number(),
      items: z.array(commentWithRelationsSchema)
    }))
    .query(async function ({ input, ctx }) {
      const { noteId, page, size, orderBy } = input;

      // Security fix: Check if user has access to the note
      const hasAccess = await checkNoteAccess(noteId, ctx);
      if (!hasAccess) {
        throw new TRPCError({
          code: 'FORBIDDEN',
          message: 'You do not have permission to view comments for this note'
        });
      }

      // Comment visibility: 'public' (default) = everyone sees all comments;
      // 'private' = each visitor only sees their own comment threads, while the
      // note creator sees everything.
      const note = await prisma.notes.findFirst({
        where: { id: noteId },
        select: { accountId: true, metadata: true }
      });
      const visibility = (note?.metadata as any)?.commentVisibility ?? 'public';
      const isCreator = !!ctx.id && note?.accountId === Number(ctx.id);

      // Base filter: top-level comments of this note
      const topWhere: any = { noteId, parentId: null };
      if (visibility === 'private' && !isCreator) {
        if (ctx.id) {
          // Logged-in visitor: match by account id
          topWhere.accountId = Number(ctx.id);
        } else {
          // Anonymous visitor: match by IP + browser fingerprint
          let ua = '';
          try { ua = JSON.stringify(ctx.userAgent); } catch { }
          topWhere.guestIP = ctx.ip?.toString();
          topWhere.guestUA = ua;
        }
      }

      const [total, comments] = await Promise.all([
        prisma.comments.count({
          where: topWhere
        }),
        prisma.comments.findMany({
          where: topWhere,
          orderBy: { createdAt: orderBy },
          skip: (page - 1) * size,
          take: size,
          include: {
            account: {
              select: {
                id: true,
                name: true,
                nickname: true,
                image: true
              }
            },
            note: {
              select: {
                account: {
                  select: {
                    id: true
                  }
                }
              }
            },
          }
        })
      ]);

      // Load nested replies recursively
      for (const comment of comments as any[]) {
        comment.replies = await getNestedComments([comment.id]);
      }

      return {
        total,
        items: comments
      };
    }),

  delete: authProcedure
    .meta({ openapi: { method: 'POST', path: '/v1/comment/delete', summary: 'Delete a comment', protect: true, tags: ['Comment'] } })
    .input(z.object({
      id: z.number()
    }))
    .output(z.object({ success: z.boolean() }))
    .mutation(async function ({ input, ctx }) {
      const comment = await prisma.comments.findFirst({
        where: {
          id: input.id,
          OR: [
            { accountId: Number(ctx.id) },
            { note: { accountId: Number(ctx.id) } }
          ]
        },
        include: commentWebhookInclude
      });

      if (!comment) {
        throw new Error('Comment not found or no permission');
      }

      const deletedComments = await getCommentDeleteSnapshots(comment);
      const deletedCommentIds = deletedComments.map((comment) => comment.id);

      await prisma.comments.deleteMany({
        where: {
          id: {
            in: deletedCommentIds
          }
        }
      });
      sendCommentWebhook('comment.deleted', comment, ctx, {
        deletedCommentIds,
        deletedComments: deletedComments.map((comment) => buildCommentWebhookPayload('comment.deleted', comment).comment)
      });

      return { success: true };
    }),

  update: authProcedure
    .meta({ openapi: { method: 'POST', path: '/v1/comment/update', summary: 'Update a comment', protect: true, tags: ['Comment'] } })
    .input(z.object({
      id: z.number(),
      content: z.string().trim().min(1).max(10000)
    }))
    .output(commentWithRelationsSchema)
    .mutation(async function ({ input, ctx }) {
      const { id, content } = input;
      await requireCapability(Number(ctx.id), 'canComment');

      const comment = await prisma.comments.findFirst({
        where: {
          id,
          accountId: Number(ctx.id)
        },
        include: commentWebhookInclude
      });

      if (!comment) {
        throw new Error('Comment not found or no permission');
      }

      const updatedComment = await prisma.comments.update({
        where: { id },
        data: { content },
        include: commentWebhookInclude
      });
      sendCommentWebhook('comment.updated', updatedComment, ctx);

      return updatedComment;
    })
});
