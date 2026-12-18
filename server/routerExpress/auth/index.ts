import express from 'express';
import passport, { ensureOAuthStrategies } from './config';

import { prisma } from '../../prisma';
import { authenticator } from 'otplib';
import { getGlobalConfig } from '../../routerTrpc/config';
import { verifyToken, generateToken, getTokenFromRequest } from '../../lib/helper';
import { setAuthCookie, clearAuthCookie } from '../../lib/authCookie';
import { checkAuthRateLimit, recordAuthFailure, recordAuthSuccess } from '../../lib/authRateLimit';

import { TwoFactorLogin, TwoFactorRateLimit } from '../../lib/twoFactorLogin';

const router = express.Router();
const pendingLogins = new TwoFactorLogin(prisma.session);
const twoFactorLimit = new TwoFactorRateLimit();

async function handleOAuthCallback(req: any, res: any, err: any, user: any, info: any) {
  if (err) {
    console.error('OAuth authentication failed');
    return res.redirect('/oauth-callback?error=Authentication%20failed');
  }

  if (!user) {
    if (info && info.requiresTwoFactor) {
      const challenge = await pendingLogins.issue(Number(info.userId));
      res.set('Referrer-Policy', 'no-referrer');
      return res.redirect(`/oauth-callback#requiresTwoFactor=true&userId=${info.userId}&challenge=${challenge}`);
    }
    return res.redirect('/oauth-callback?error=Authentication%20failed');
  }

  console.log('oauth verify success, user:', user.id);
  setAuthCookie(req, res, user.token);
  return res.redirect('/oauth-callback?success=true');
}

const logOAuthRequest = (provider: string) => (req: any, res: any, next: any) => {
  console.info('OAuth authentication request', { ip: req.ip });
  next();
};

router.get('/github', logOAuthRequest('GitHub'), async (req, res, next) => {
  await ensureOAuthStrategies('github');
  console.log('GitHub authentication route accessed');
  passport.authenticate('github', { scope: ['user:email'] })(req, res, next);
});

router.get('/callback/:providerId', async (req, res, next) => {
  const providerId = req.params.providerId;
  await ensureOAuthStrategies(providerId);
  console.log(`${providerId} callback route accessed`);
  passport.authenticate(providerId, (err, user, info) => {
    void handleOAuthCallback(req, res, err, user, info).catch(next);
  })(req, res, next);
});

router.get('/google', logOAuthRequest('Google'), async (req, res, next) => {
  await ensureOAuthStrategies('google');
  console.log('Google authentication route accessed');
  passport.authenticate('google', { scope: ['profile', 'email'] })(req, res, next);
});

router.get('/facebook', logOAuthRequest('Facebook'), async (req, res, next) => {
  await ensureOAuthStrategies('facebook');
  console.log('facebook authentication route accessed');
  passport.authenticate('facebook', { scope: ['email'] })(req, res, next);
});

router.get('/twitter', logOAuthRequest('Twitter'), async (req, res, next) => {
  await ensureOAuthStrategies('twitter');
  console.log('twitter authentication route accessed');
  passport.authenticate('twitter')(req, res, next);
});

router.get('/discord', logOAuthRequest('Discord'), async (req, res, next) => {
  await ensureOAuthStrategies('discord');
  console.log('discord authentication route accessed');
  passport.authenticate('discord', { scope: ['identify', 'email'] })(req, res, next);
});


router.post('/login', (req, res, next) => {
  // Throttle brute-force: block a client that has failed too many times recently.
  const limit = checkAuthRateLimit(req);
  if (!limit.ok) {
    res.setHeader('Retry-After', String(limit.retryAfterSec ?? 900));
    return res.status(429).json({ error: 'Too many attempts, please try again later' });
  }
  passport.authenticate('local', async (err, user, info) => {
    if (err) {
      return res.status(500).json({ error: 'Internal server error' });
    }

    if (!user) {
      if (info && info.requiresTwoFactor) {
        let challenge: string;
        try { challenge = await pendingLogins.issue(Number(info.userId)); } catch { return res.status(503).json({ error: 'Unable to start verification' }); }
        return res.status(200).json({
          requiresTwoFactor: true,
          challenge,
          userId: info.userId,
        });
      }
      recordAuthFailure(req);
      return res.status(401).json({ error: info?.message || 'Authentication failed' });
    }

    try {
      console.log('Login successful:', {
        user: user.id
      });

      recordAuthSuccess(req);
      setAuthCookie(req, res, user.token);
      return res.json({
        user: {
          id: user.id,
          name: user.name,
          role: user.role,
          nickname: user.nickname,
          image: user.image,
        },
      });
    } catch (error) {
      console.error('Login error');
      return res.status(500).json({ error: 'Login error' });
    }
  })(req, res, next);
});

router.post('/verify-2fa', async (req: any, res) => {
  try {
    // Throttle brute-force of the 6-digit 2FA code (same limiter as /login).
    const limit = checkAuthRateLimit(req);
    if (!limit.ok) {
      res.setHeader('Retry-After', String(limit.retryAfterSec ?? 900));
      return res.status(429).json({ error: 'Too many attempts, please try again later' });
    }

    if (!twoFactorLimit.allow(req.ip || req.socket.remoteAddress || 'unknown')) {
      return res.status(429).json({ error: 'Too many verification attempts' });
    }
    const userId = req.body.userId;

    if (!userId || typeof req.body.code !== 'string' || !/^\d{6}$/.test(req.body.code)) {
      return res.status(400).json({ error: 'Missing required parameters' });
    }

    const attempt = await pendingLogins.begin(req.body.challenge, userId);
    if (!attempt) return res.status(401).json({ error: 'Invalid or expired login challenge' });

    const user = await prisma.accounts.findUnique({
      where: { id: attempt.userId },
    });

    if (!user || user.disabledAt) {
      return res.status(401).json({ error: 'Account is unavailable' });
    }

    const config = await getGlobalConfig({
      ctx: {
        id: user.id.toString(),
        role: user.role as 'superadmin' | 'user',
        name: user.name,
        sub: user.id.toString(),
        exp: Math.floor(Date.now() / 1000) + 30 * 24 * 60 * 60 * 1000,
        iat: Math.floor(Date.now() / 1000),
      },
    });

    if (!config.twoFactorEnabled || !config.twoFactorSecret) {
      return res.status(401).json({ error: 'Two-factor authentication is not enabled' });
    }

    const isValidToken = authenticator.verify({
      token: req.body.code,
      secret: config.twoFactorSecret ?? '',
    });

    if (!isValidToken) {
      recordAuthFailure(req);
      return res.status(401).json({ error: 'Invalid verification code' });
    }
    recordAuthSuccess(req);

    if (!(await pendingLogins.consume(attempt))) {
      return res.status(401).json({ error: 'Login challenge already used or expired' });
    }
    const token = await generateToken(user, true);

    console.log('2FA verification successful:', {
      user: user.id
    });

    setAuthCookie(req, res, token);
    return res.json({
      user: {
        id: user.id,
        name: user.name,
        role: user.role,
        nickname: user.nickname,
        image: user.image,
      },
    });
  } catch (error) {
    console.error('2FA verification error');
    return res.status(500).json({ error: 'Verification failed' });
  }
});

router.get('/profile', async (req: any, res) => {
  try {
    const tokenData = await getTokenFromRequest(req);
    if (!tokenData) {
      return res.status(401).json({ error: 'Not authenticated' });
    }
    const decoded = tokenData;

    if (!decoded) {
      return res.status(401).json({ error: 'Invalid token' });
    }

    const user = await prisma.accounts.findUnique({
      where: { id: Number(decoded.sub) },
    });

    if (!user || user.disabledAt) {
      return res.status(401).json({ error: 'Account is unavailable' });
    }

    console.log('Profile access:', {
      user: user.id
    });

    res.json({
      user: {
        id: user.id,
        name: user.name,
        role: user.role,
        nickname: user.nickname,
        image: user.image,
      },
    });
  } catch (error) {
    console.error('Profile error');
    return res.status(401).json({ error: 'Authentication failed' });
  }
});

router.get('/:providerId', logOAuthRequest('Custom'), async (req, res, next) => {
  const providerId = req.params.providerId;
  await ensureOAuthStrategies(providerId);
  console.log(`Custom OAuth provider ${providerId} authentication route accessed`);
  
  const predefinedProviders = ['github', 'google', 'facebook', 'twitter', 'discord'];
  if (predefinedProviders.includes(providerId.toLowerCase())) {
    return next();
  }
  
  passport.authenticate(providerId, {
    scope: ['openid', 'profile', 'email'],
    state: Math.random().toString(36).substring(2, 12)
  })(req, res, next);
});


router.post('/logout', (req: any, res) => {
  clearAuthCookie(req, res);
  res.json({ message: 'Logout successful' });
});

router.get('/validate-token', async (req, res) => {
  try {
    const decoded = await getTokenFromRequest(req);
    if (!decoded) {
      return res.status(401).json({ valid: false, error: 'Invalid token' });
    }

    return res.json({ valid: true, user: { id: decoded.id, name: decoded.name, role: decoded.role } });
  } catch (error) {
    console.error('Token validation error');
    return res.status(500).json({ valid: false, error: 'Validation failed' });
  }
});

export default router; 
