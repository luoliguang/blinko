import type { Request, Response } from 'express';
import { isTrustedOrigin } from './requestSecurity';

export const AUTH_COOKIE_NAME = 'blinko_session';
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

const isDesktopOrigin = (req: Request) => {
  const origin = req.headers.origin;
  if (!origin) return false;
  return origin === 'tauri://localhost' || origin === 'http://tauri.localhost' || origin === 'https://tauri.localhost';
};

const useSecureCookie = (req: Request) =>
  process.env.NODE_ENV === 'production' || req.secure || req.headers['x-forwarded-proto'] === 'https';

export const setAuthCookie = (req: Request, res: Response, token: string) => {
  const crossSiteDesktop = isDesktopOrigin(req) && isTrustedOrigin(req.headers.origin, req);
  res.cookie(AUTH_COOKIE_NAME, token, {
    httpOnly: true,
    secure: useSecureCookie(req),
    sameSite: crossSiteDesktop ? 'none' : 'lax',
    path: '/',
    maxAge: SESSION_TTL_MS,
  });
};

export const clearAuthCookie = (req: Request, res: Response) => {
  res.clearCookie(AUTH_COOKIE_NAME, {
    httpOnly: true,
    secure: useSecureCookie(req),
    sameSite: isDesktopOrigin(req) ? 'none' : 'lax',
    path: '/',
  });
};
