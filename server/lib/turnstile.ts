const SITEVERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
const CLOUDFLARE_TEST_SITE_KEYS = new Set([
  '1x00000000000000000000AA', '2x00000000000000000000AB',
  '1x00000000000000000000BB', '2x00000000000000000000BB',
  '3x00000000000000000000FF',
]);
const CLOUDFLARE_TEST_SECRET_KEYS = new Set([
  '1x0000000000000000000000000000000AA',
  '2x0000000000000000000000000000000AA',
  '3x0000000000000000000000000000000AA',
]);

const readEnv = (name: string) => (process.env[name] ?? '').trim();

const readAllowedHostnames = () => {
  return readEnv('TURNSTILE_ALLOWED_HOSTNAMES')
    .split(',')
    .map((hostname) => hostname.trim().toLowerCase())
    .filter(Boolean);
};

const getRawConfig = () => {
  const siteKey = readEnv('TURNSTILE_SITE_KEY');
  const secretKey = readEnv('TURNSTILE_SECRET_KEY');
  const allowedHostnames = readAllowedHostnames();
  const usesCloudflareTestKey =
    CLOUDFLARE_TEST_SITE_KEYS.has(siteKey) || CLOUDFLARE_TEST_SECRET_KEYS.has(secretKey);
  const testKeysAllowed = readEnv('TURNSTILE_TEST_MODE') === 'true' && readEnv('TURNSTILE_ALLOW_TEST_KEYS') === 'true';
  const usable = Boolean(siteKey && secretKey) && allowedHostnames.length > 0 && (!usesCloudflareTestKey || testKeysAllowed);

  return { siteKey, secretKey, allowedHostnames, usable };
};

export const getTurnstilePublicConfig = () => {
  const config = getRawConfig();
  return {
    configured: config.usable,
    siteKey: config.usable ? config.siteKey : null,
  };
};

export type TurnstileFailureReason =
  | 'not_configured'
  | 'missing_token'
  | 'invalid_token'
  | 'hostname_mismatch'
  | 'verification_unavailable';

export type TurnstileVerificationResult =
  | { success: true }
  | { success: false; reason: TurnstileFailureReason; errorCodes: string[] };

export const verifyTurnstileToken = async ({
  token,
  remoteIp,
}: {
  token?: string | null;
  remoteIp?: string | null;
}): Promise<TurnstileVerificationResult> => {
  const config = getRawConfig();
  if (!config.usable) {
    return { success: false, reason: 'not_configured', errorCodes: [] };
  }

  const response = typeof token === 'string' ? token.trim() : '';
  if (!response || response.length > 2048) {
    return { success: false, reason: 'missing_token', errorCodes: [] };
  }

  const body = new URLSearchParams({ secret: config.secretKey, response });
  const ip = typeof remoteIp === 'string' ? remoteIp.trim() : '';
  if (ip && ip !== 'unknown') {
    body.set('remoteip', ip);
  }

  try {
    const result = await fetch(SITEVERIFY_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
    });
    if (!result.ok) {
      return { success: false, reason: 'verification_unavailable', errorCodes: [`http-${result.status}`] };
    }

    const payload = (await result.json()) as {
      success?: boolean;
      hostname?: string;
      'error-codes'?: string[];
    };
    const errorCodes = Array.isArray(payload['error-codes'])
      ? payload['error-codes'].map(String).slice(0, 5)
      : [];

    if (payload.success !== true) {
      return { success: false, reason: 'invalid_token', errorCodes };
    }

    if (config.allowedHostnames.length > 0) {
      const hostname = typeof payload.hostname === 'string' ? payload.hostname.trim().toLowerCase() : '';
      if (!config.allowedHostnames.includes(hostname)) {
        return { success: false, reason: 'hostname_mismatch', errorCodes: ['hostname-mismatch'] };
      }
    }

    return { success: true };
  } catch {
    return { success: false, reason: 'verification_unavailable', errorCodes: ['network-error'] };
  }
};
