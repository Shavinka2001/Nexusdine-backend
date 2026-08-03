import { config as loadEnv } from 'dotenv';

// Ensure .env is available when CORS is resolved at gateway import time
loadEnv();

/**
 * Production-safe CORS origins for HTTP + Socket.IO.
 *
 * Env:
 * - FRONTEND_URL          Single Vercel URL (e.g. https://nexusdine.vercel.app)
 * - CORS_ORIGINS          Comma-separated list of extra origins
 * - CORS_ALLOW_ALL=true   Reflect any Origin (useful for previews; keep credentials on)
 */
export function resolveCorsOrigin():
  | boolean
  | string[]
  | ((
      origin: string | undefined,
      callback: (err: Error | null, allow?: boolean) => void,
    ) => void) {
  if (process.env.CORS_ALLOW_ALL === 'true') {
    // With credentials, the `cors` package reflects the request Origin when `true`.
    return true;
  }

  const origins = new Set<string>([
    'http://localhost:3000',
    'http://127.0.0.1:3000',
  ]);

  const frontend = process.env.FRONTEND_URL?.trim();
  if (frontend) origins.add(frontend.replace(/\/$/, ''));

  for (const part of (process.env.CORS_ORIGINS ?? '').split(',')) {
    const value = part.trim().replace(/\/$/, '');
    if (value) origins.add(value);
  }

  const allowVercel =
    process.env.CORS_ALLOW_VERCEL !== 'false'; // default on for *.vercel.app previews

  return (
    origin: string | undefined,
    callback: (err: Error | null, allow?: boolean) => void,
  ) => {
    if (!origin) {
      // Non-browser / same-origin / server-to-server
      callback(null, true);
      return;
    }
    if (origins.has(origin)) {
      callback(null, true);
      return;
    }
    if (allowVercel) {
      try {
        const host = new URL(origin).hostname;
        if (host.endsWith('.vercel.app')) {
          callback(null, true);
          return;
        }
      } catch {
        /* ignore invalid origin */
      }
    }
    callback(null, false);
  };
}
