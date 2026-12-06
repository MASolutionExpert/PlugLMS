import { NextRequest, NextResponse } from 'next/server';
import { authorize } from '@/lib/auth-guard';
import { errorResponse } from '@/lib/http';
import { listAudit } from '@/lib/audit-list';

/**
 * GET /api/audit — paginated audit trail (audit.view only).
 *
 * The audit log is append-only; this endpoint is strictly read-only. `cursor` is the id of the last
 * row of the previous page and `action` is an optional exact filter for operator searches.
 */
export async function GET(request: NextRequest) {
  const guard = authorize(request, 'audit.view');
  if (!guard.ok) return guard.response;

  const rawCursor = request.nextUrl.searchParams.get('cursor') ?? '';
  const cursor = rawCursor ? Number(rawCursor) : null;
  if (cursor !== null && (!Number.isInteger(cursor) || cursor <= 0)) {
    return errorResponse('پارامتر صفحه نامعتبر است');
  }

  const rawLimit = Number(request.nextUrl.searchParams.get('limit') ?? '50');
  const limit = Number.isFinite(rawLimit) ? Math.trunc(rawLimit) : 50;

  const action = request.nextUrl.searchParams.get('action')?.trim() || null;
  if (action && (action.length > 100 || !/^[a-z0-9_.:-]+$/i.test(action))) {
    return errorResponse('فیلتر عملیات نامعتبر است');
  }

  const page = await listAudit({ cursor, limit, action });
  return NextResponse.json(page);
}
