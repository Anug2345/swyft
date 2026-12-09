import type { User } from 'firebase/auth';

export interface ApiJsonResult<T> {
  ok: boolean;
  status: number;
  data?: T;
  code?: string;
  message?: string;
  aborted?: boolean;
}

function sleep(ms: number) {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

async function parseSafeJson<T>(res: Response): Promise<T | null> {
  const text = await res.text();
  if (!text) return null;
  try {
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

function friendlyHttpMessage(status: number): string {
  if (status === 413) return 'Captured image was too large. Trying a tighter crop.';
  if (status === 401) return 'Session expired. Refreshing sign-in...';
  if (status === 408 || status === 504) return 'Request timed out on slow network. Retrying...';
  if (status === 429) return 'Scanner rate limit reached. Pausing briefly.';
  if (status >= 500) return 'Server temporarily busy. Check connection and try again.';
  return `Request failed (${status}).`;
}

export async function authorizedPostJson<T extends { ok?: boolean; code?: string; message?: string }>(params: {
  url: string;
  user: User;
  body: unknown;
  timeoutMs?: number;
  retries?: number;
  signal?: AbortSignal;
}): Promise<ApiJsonResult<T>> {
  const { url, user, body, timeoutMs = 15_000, retries = 1, signal } = params;

  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return {
      ok: false,
      status: 0,
      code: 'OFFLINE',
      message: 'Internet connection offline.',
    };
  }

  let forceTokenRefresh = false;
  const maxAttempts = 1 + Math.max(0, retries);

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    if (signal?.aborted) {
      return { ok: false, status: 0, aborted: true, code: 'ABORTED', message: 'Cancelled.' };
    }

    const controller = new AbortController();
    const onExternalAbort = () => controller.abort();
    signal?.addEventListener('abort', onExternalAbort, { once: true });
    const timer = window.setTimeout(() => controller.abort(), timeoutMs);

    try {
      const idToken = await user.getIdToken(forceTokenRefresh);
      forceTokenRefresh = false;

      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      });

      const parsed = await parseSafeJson<T>(res);

      // Token expired/clock skew -> refresh Firebase token once and retry immediately
      if (res.status === 401 && attempt + 1 < maxAttempts) {
        forceTokenRefresh = true;
        continue;
      }

      if (!res.ok || !parsed || parsed.ok === false) {
        const shouldRetry = (res.status >= 500 || res.status === 408) && attempt + 1 < maxAttempts;
        if (shouldRetry) {
          await sleep(550 * (attempt + 1));
          continue;
        }
        return {
          ok: false,
          status: res.status,
          data: parsed ?? undefined,
          code: parsed?.code || `HTTP_${res.status}`,
          message: parsed?.message || friendlyHttpMessage(res.status),
        };
      }

      return {
        ok: true,
        status: res.status,
        data: parsed,
      };
    } catch (err) {
      if (signal?.aborted) {
        return { ok: false, status: 0, aborted: true, code: 'ABORTED', message: 'Cancelled.' };
      }

      const isTimeout = err instanceof DOMException && err.name === 'AbortError';
      if (attempt + 1 < maxAttempts) {
        await sleep(550 * (attempt + 1));
        continue;
      }

      return {
        ok: false,
        status: 0,
        code: isTimeout ? 'TIMEOUT' : 'NETWORK_ERROR',
        message: isTimeout
          ? 'Connection timed out while contacting SWYFT server.'
          : 'Unable to reach SWYFT server. Check your internet connection.',
      };
    } finally {
      window.clearTimeout(timer);
      signal?.removeEventListener('abort', onExternalAbort);
    }
  }

  return {
    ok: false,
    status: 0,
    code: 'NETWORK_ERROR',
    message: 'Unable to reach SWYFT server.',
  };
}
