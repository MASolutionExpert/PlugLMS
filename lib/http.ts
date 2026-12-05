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

/** Origin of the current request, used to build absolute participant links. */
export function requestOrigin(request: Request): string {
  const configured = process.env.APP_ORIGIN;
  if (configured) return configured.replace(/\/+$/, '');
  const headers = request.headers;
  const proto = headers.get('x-forwarded-proto') || 'http';
  const host = headers.get('x-forwarded-host') || headers.get('host') || 'localhost:3000';
  return `${proto}://${host}`;
}
