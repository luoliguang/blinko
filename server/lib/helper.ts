import axios from "axios";
import { authenticator } from 'otplib';
import crypto from 'crypto';
import { Feed } from "feed";
import jwt from 'jsonwebtoken';
import { prisma } from "@server/prisma";
import { User } from "@server/context";
import { Request as ExpressRequest } from 'express';
import { getGlobalConfig } from "@server/routerTrpc/config";
import { publicNoteWhere } from './publicNotes';
import { AUTH_COOKIE_NAME } from "@server/lib/authCookie";

type SendWebhookOptions = {
  activityType?: string;
  configUserId?: number | null;
}

export const getWebhookActivityType = (webhookType: string, activityType?: string) => {
  if (activityType) {
    return activityType;
  }
  return `blinko.note.${webhookType}`;
}

const getWebhookConfigContext = (ctx: any, configUserId?: number | null) => {
  if (!configUserId) {
    return ctx;
  }
  return {
    ...ctx,
    id: configUserId.toString(),
    sub: configUserId.toString()
  };
}

export const SendWebhook = async (data: any, webhookType: string, ctx: any, options: SendWebhookOptions = {}) => {
  try {
    const globalConfig = await getGlobalConfig({ ctx: getWebhookConfigContext(ctx, options.configUserId) })
    if (globalConfig.webhookEndpoint) {
      const activityType = getWebhookActivityType(webhookType, options.activityType);
      const isComment = activityType.startsWith('blinko.comment');
      const eventKey = isComment ? 'comment' : `note.${webhookType}`;
      const filter = globalConfig.webhookEventFilter;
      if (Array.isArray(filter) && filter.length > 0 && !filter.includes(eventKey)) {
        return;
      }
      await axios.post(globalConfig.webhookEndpoint, { data, webhookType, activityType })
    }
  } catch (error) {
    console.log('request webhook error:', error)
  }
}

export function generateTOTP(): string {
  return authenticator.generateSecret();
}

export function generateTOTPQRCode(username: string, secret: string): string {
  return authenticator.keyuri(username, 'Blinko', secret);
}

export function verifyTOTP(token: string, secret: string): boolean {
  try {
    return authenticator.verify({ token, secret });
  } catch (err) {
    return false;
  }
}


export async function generateFeed(userId: number, origin: string, rows: number = 20) {
  const hasAccountId: any = {}
  if (userId != 0) {
    hasAccountId.accountId = userId
  }
  const notes = await prisma.notes.findMany({
    where: {
      ...hasAccountId,
      ...publicNoteWhere(),
    },
    orderBy: { updatedAt: 'desc' },
    take: rows,
    select: {
      content: true,
      updatedAt: true,
      shareEncryptedUrl: true,
      tags: {
        include: { tag: true }
      },
      account: {
        select: {
          name: true
        }
      },
    }
  });

  const feed = new Feed({
    title: "Blinko Public Notes",
    description: "Latest public notes",
    id: origin,
    link: origin,
    copyright: "All rights reserved",
    updated: new Date(),
    image: `${origin}/logo-dark-title.png`,
    feedLinks: {
      atom: `${origin}/api/rss/${userId}/atom`,
      rss: `${origin}/api/rss/${userId}/rss`
    },
  });

  notes.forEach(note => {
    const title = note.content.split('\n')[0] || 'Untitled';
    feed.addItem({
      title,
      link: `${origin}/share/${note.shareEncryptedUrl}`,
      description: note.content.substring(0, 200) + '...',
      date: note.updatedAt,
      author: [{
        name: note.account!.name
      }],
      category: note.tags.map(i => {
        return {
          name: i.tag.name
        }
      })
    });
  });

  return feed;
}

let isLoading = false

export const getNextAuthSecret = async (db: Pick<typeof prisma, 'config'> = prisma) => {
  const configKey = 'JWT_SECRET';
  let secret = process.env.JWT_SECRET;
  if (isLoading) {
    return secret!
  }
  if (!secret || secret === 'my_ultra_secure_nextauth_secret') {
    const savedSecret = await db.config.findFirst({
      where: { key: configKey }
    });
    if (savedSecret) {
      // @ts-ignore
      secret = savedSecret.config.value as string;
    } else {
      const newSecret = crypto.randomBytes(32).toString('base64');
      await db.config.create({
        data: {
          key: configKey,
          config: { value: newSecret }
        }
      });
      secret = newSecret;
    }
  }
  isLoading = false
  return secret;
}

export const generateApiToken = async (user: { id: number, name: string, role: string }, permissions?: string[], db: Pick<typeof prisma, 'accounts' | 'config'> = prisma) => {
  const secret = await getNextAuthSecret(db);
  const account = await db.accounts.findUnique({
    where: { id: user.id },
    select: { tokenVersion: true, disabledAt: true, deletedAt: true }
  });
  if (!account || account.disabledAt || account.deletedAt) {
    throw new Error('Account is unavailable');
  }
  return jwt.sign(
    {
      role: user.role,
      name: user.name,
      sub: user.id.toString(),
      tokenVersion: account.tokenVersion,
      exp: Math.floor(Date.now() / 1000) + (60 * 60 * 24 * 365 * 100),
      iat: Math.floor(Date.now() / 1000),
      permissions
    },
    secret
  );
};

export const generateToken = async (user: any, twoFactorVerified = false) => {
  const secret = await getNextAuthSecret();
  const account = await prisma.accounts.findUnique({
    where: { id: Number(user.id) },
    select: { tokenVersion: true, disabledAt: true, deletedAt: true }
  });
  if (!account || account.disabledAt || account.deletedAt) {
    throw new Error('Account is unavailable');
  }
  return jwt.sign(
    {
      sub: user.id,
      name: user.name,
      role: user.role || 'user',
      twoFactorVerified,
      tokenVersion: account.tokenVersion,
      exp: Math.floor(Date.now() / 1000) + (60 * 60 * 24 * 30),
      iat: Math.floor(Date.now() / 1000)
    },
    secret,
    { algorithm: 'HS256' }
  );
};

export const verifyToken = async (token: string) => {
  try {
    const secret = await getNextAuthSecret();
    const decoded = jwt.verify(token, secret) as User & { tokenVersion?: number };
    const account = await prisma.accounts.findUnique({
      where: { id: Number(decoded.sub) },
      select: { id: true, name: true, role: true, disabledAt: true, deletedAt: true, tokenVersion: true, lastActiveAt: true }
    });
    if (!account || account.disabledAt || account.deletedAt) return null;
    if (Number(decoded.tokenVersion ?? 0) !== account.tokenVersion) return null;
    const cutoff = new Date(Date.now() - 15 * 60_000);
    if (!account.lastActiveAt || account.lastActiveAt < cutoff) {
      await prisma.accounts.updateMany({
        where: { id: account.id, disabledAt: null, deletedAt: null, OR: [{ lastActiveAt: null }, { lastActiveAt: { lt: cutoff } }] },
        data: { lastActiveAt: new Date() },
      });
    }
    return {
      ...decoded,
      sub: String(account.id),
      name: account.name,
      role: account.role,
      tokenVersion: account.tokenVersion
    } as User;
  } catch {
    return null;
  }
};

export const getTokenFromRequest = async (req: ExpressRequest) => {
  try {
    const authHeader = req.headers?.authorization;
    const bearerToken = typeof authHeader === 'string' && authHeader.startsWith('Bearer ')
      ? authHeader.slice(7).trim()
      : '';
    const cookieToken = typeof (req as any).cookies?.[AUTH_COOKIE_NAME] === 'string'
      ? (req as any).cookies[AUTH_COOKIE_NAME]
      : '';
    const token = bearerToken || cookieToken;
    if (!token) return null;
    const tokenData = await verifyToken(token);
    if (!tokenData) return null;
    return { ...tokenData, id: tokenData.sub, token };
  } catch {
    return null;
  }
};

export const getAllPathTags = async () => {
  const flattenTags = await prisma.tag.findMany();
  const hasHierarchy = flattenTags.some(tag => tag.parent != null);
  if (hasHierarchy) {
    const buildHashTagTreeFromDb = (tags: any[]) => {
      const tagMap = new Map();
      const rootNodes: any[] = [];
      tags.forEach(tag => {
        tagMap.set(tag.id, { ...tag, children: [] });
      });
      tags.forEach(tag => {
        if (tag.parent) {
          const parentNode = tagMap.get(tag.parent);
          if (parentNode) {
            parentNode.children.push(tagMap.get(tag.id));
          } else {
            rootNodes.push(tagMap.get(tag.id));
          }
        } else {
          rootNodes.push(tagMap.get(tag.id));
        }
      });

      return rootNodes;
    };

    const generateTagPaths = (node: any, parentPath = '') => {
      const currentPath = parentPath ? `${parentPath}/${node.name}` : `#${node.name}`;
      const paths = [currentPath];

      if (node.children && node.children.length > 0) {
        node.children.forEach((child: any) => {
          const childPaths = generateTagPaths(child, currentPath);
          paths.push(...childPaths);
        });
      }

      return paths;
    };

    const listTags = buildHashTagTreeFromDb(flattenTags);
    let pathTags: string[] = [];

    listTags.forEach(node => {
      pathTags = pathTags.concat(generateTagPaths(node));
    });

    return pathTags;
  } else {
    const tagPathMap = new Map();
    const tagSet = new Set<string>();
    flattenTags.forEach(tag => {
      const tagName = tag.name.startsWith('#') ? tag.name.substring(1) : tag.name;
      tagSet.add(tagName);
      tagPathMap.set(tagName, `#${tagName}`);
    });
    const pathTags: string[] = [];
    tagSet.forEach((tag: string) => {
      pathTags.push(`#${tag}`);
      if (tag.includes('/')) {
        const parts = tag.split('/');
        let currentPath = '#' + parts[0];
        pathTags.push(currentPath);

        for (let i = 1; i < parts.length; i++) {
          currentPath += '/' + parts[i];
          pathTags.push(currentPath);
        }
      }
    });
    return [...new Set(pathTags)];
  }
};


export const resetSequences = async () => {
  await prisma.$executeRaw`SELECT setval('notes_id_seq', (SELECT MAX(id) FROM "notes") + 1);`;
  await prisma.$executeRaw`SELECT setval('tag_id_seq', (SELECT MAX(id) FROM "tag") + 1);`;
  await prisma.$executeRaw`SELECT setval('"tagsToNote_id_seq"', (SELECT MAX(id) FROM "tagsToNote") + 1);`;
  await prisma.$executeRaw`SELECT setval('attachments_id_seq', (SELECT MAX(id) FROM "attachments") + 1);`;
}

export const getUserFromSession = (req: any) => {
  if (req && req.isAuthenticated && req.isAuthenticated() && req.user) {
    const user = req.user;
    return {
      id: user.id.toString(),
      sub: user.id.toString(),
      name: user.name,
      role: user.role || 'user',
      exp: Math.floor(Date.now() / 1000) + 30 * 24 * 60 * 60 * 1000,
      iat: Math.floor(Date.now() / 1000),
    };
  }
  return null;
};

export const getUserFromRequest = async (req: any) => {
  const sessionUser = getUserFromSession(req);
  if (sessionUser) {
    return sessionUser;
  }

  return await getTokenFromRequest(req);
};

