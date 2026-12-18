import type { Request } from 'express';

const DEV_ORIGINS = new Set([
  'tauri://localhost',
  'http://tauri.localhost',
  'https://tauri.localhost',
]);

const configuredOrigins = () => {
  const origins = new Set<string>(DEV_ORIGINS);
  for (const value of [process.env.CORS_ORIGINS, process.env.NEXTAUTH_URL]) {
    if (!value) continue;
    for (const entry of value.split(',')) {
      const trimmed = entry.trim();
      if (!trimmed) continue;
      try {
        origins.add(new URL(trimmed).origin);
      } catch {
        // Ignore malformed optional configuration instead of weakening the allowlist.
      }
    }
  }
  return origins;
};

export const isTrustedOrigin = (origin: string | undefined, req?: Request): boolean => {
  if (!origin || origin === 'null') return !origin;
  if (configuredOrigins().has(origin)) return true;
  if (!req) return false;
  try {
    const originUrl = new URL(origin);
    const host = req.headers['x-forwarded-host'] || req.headers.host;
    if (!host || originUrl.host !== String(host)) return false;
    const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'http').split(',')[0].trim();
    return originUrl.protocol === `${proto}:`;
  } catch {
    return false;
  }
};

export const securityHeaders = (req: Request, res: any, next: any) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(self), geolocation=()');
  next();
};
