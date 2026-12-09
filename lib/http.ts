import { NextResponse } from 'next/server';

/** Build a JSON error response. Messages here are user-facing, so they stay Persian. */
export function errorResponse(message: string, status = 400): NextResponse {
  return NextResponse.json({ error: message }, { status });
}

/** Metadata used by the audit log. Never contains credentials. */
export function requestMeta(request: Request): { ip?: string; userAgent?: string } {
  const headers = request.headers;
  return {
    ip: headers.get('x-forwarded-for')?.split(',')[0]?.trim() || undefined,
    userAgent: headers.get('user-agent') || undefined,
  };
}

/**
 * Raised when the public origin of the deployment is missing or unusable.
 *
 * In production the origin must come from the configuration: a link that is built from a
 * request header can be pointed anywhere by whoever sends the request, which would turn every
 * participant join link into a phishing target. A missing configuration is therefore a hard
 * error instead of a silent fallback.
 */
export class AppOriginConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AppOriginConfigError';
  }
}

/**
 * Reads the configured public origin. Returns null when APP_ORIGIN is not set.
 * The value must be an absolute http(s) URL without a path.
 */
export function configuredOrigin(env: Record<string, string | undefined> = process.env): string | null {
  const raw = (env.APP_ORIGIN ?? '').trim();
  if (!raw) return null;
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new AppOriginConfigError(
      `APP_ORIGIN must be an absolute URL such as "https://lms.example.com" (got "${raw}").`,
    );
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new AppOriginConfigError(
      `APP_ORIGIN must use http or https (got "${raw}").`,
    );
  }
  return parsed.origin;
}

/**
 * Verifies that APP_ORIGIN is configured and usable. Called once at server startup so a
 * misconfigured deployment fails to boot instead of building links from request headers.
 */
export function assertAppOriginConfigured(): void {
  const origin = configuredOrigin();
  if (!origin) {
    throw new AppOriginConfigError(
      'APP_ORIGIN is not configured. Set APP_ORIGIN to the public base URL of the deployment (scripts/install.sh asks for it).',
    );
  }
}

/**
 * Origin of the current request, used to build absolute participant links.
 *
 * In production the configured APP_ORIGIN is mandatory: the request headers are not trusted.
 * In development the header fallback is kept, so a developer can run the app on any host/port.
 */
export function requestOrigin(request: Request): string {
  const configured = configuredOrigin();
  if (configured) return configured;
  if (process.env.NODE_ENV === 'production') {
    throw new AppOriginConfigError(
      'APP_ORIGIN is not configured. Set APP_ORIGIN to the public base URL of the deployment; participant links cannot be built from request headers in production.',
    );
  }
  const headers = request.headers;
  const proto = headers.get('x-forwarded-proto') || 'http';
  const host = headers.get('x-forwarded-host') || headers.get('host') || 'localhost:3000';
  return `${proto}://${host}`;
}
