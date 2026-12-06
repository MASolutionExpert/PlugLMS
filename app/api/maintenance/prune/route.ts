import { NextRequest, NextResponse } from 'next/server';
import { authorize } from '@/lib/auth-guard';
import { errorResponse, requestMeta } from '@/lib/http';
import { logAudit } from '@/lib/audit';
import { runMaintenance } from '@/lib/maintenance';

/**
 * POST /api/maintenance/prune — manual trigger for the retention housekeeping (SUPER_ADMIN only).
 *
 * The same prune runs on a schedule inside the container; this endpoint lets an owner reclaim rows
 * on demand without waiting for the next tick. It never removes anything the retention window
 * would keep: the predicates live in lib/retention.ts and are the single source of truth.
 */
export async function POST(request: NextRequest) {
  const guard = authorize(request); // SUPER_ADMIN bypasses; operators are refused here
  if (!guard.ok) return guard.response;
  if (!guard.auth.roles.includes('SUPER_ADMIN')) {
    return errorResponse('فقط سوپر ادمین می‌تواند نگهداشت داده‌ها را اجرا کند', 403);
  }

  const run = await runMaintenance('manual');
  if (!run) return errorResponse('نگهداشت داده‌ها ناموفق بود؛ در اجرای بعدی دوباره تلاش می‌شود', 500);

  await logAudit({
    userId: guard.auth.sub,
    action: 'run_maintenance',
    entity: 'settings',
    meta: { ...run.pruned },
    ...requestMeta(request),
  });

  return NextResponse.json({ item: run });
}
