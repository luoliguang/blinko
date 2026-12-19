import type { Request, Response, NextFunction } from 'express';

type Bucket = { count: number; resetAt: number };
const buckets = new Map<string, Bucket>();

export type RateLimitOptions = {
  windowMs: number;
  max: number;
  scope: string;
};

export type RateLimitResult = {
  allowed: boolean;
  firstRejected: boolean;
  retryAfterSeconds: number;
};

export function consumeRateLimit(key: string, options: RateLimitOptions): RateLimitResult {
  const now = Date.now();
  const storageKey = `${options.scope}:${key}`;
  const existing = buckets.get(storageKey);
  const bucket = !existing || existing.resetAt <= now
    ? { count: 0, resetAt: now + options.windowMs }
    : existing;
  bucket.count += 1;
  buckets.set(storageKey, bucket);
  if (buckets.size > 50000) {
    for (const [k, v] of buckets) if (v.resetAt <= now) buckets.delete(k);
  }
  return {
    allowed: bucket.count <= options.max,
    firstRejected: bucket.count === options.max + 1,
    retryAfterSeconds: Math.max(1, Math.ceil((bucket.resetAt - now) / 1000)),
  };
}

export function isRateLimited(key: string, options: RateLimitOptions): boolean {
  const bucket = buckets.get(`${options.scope}:${key}`);
  return !!bucket && bucket.resetAt > Date.now() && bucket.count >= options.max;
}

export function rateLimit(options: RateLimitOptions, onThreshold?: (ip: string) => Promise<void>) {
  return (req: Request, res: Response, next: NextFunction) => {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const result = consumeRateLimit(ip, options);
    if (result.firstRejected && onThreshold) void onThreshold(ip).catch(() => console.error('Risk event persistence failed'));
    if (!result.allowed) {
      res.setHeader('Retry-After', String(result.retryAfterSeconds));
      return res.status(429).json({ error: 'Too many requests, please try again later' });
    }
    next();
  };
}
