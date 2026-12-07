/**
 * Next.js instrumentation hook — validates the startup configuration and starts the periodic
 * data-retention housekeeping.
 *
 * The project runs as one container (charter section 2), so there is no separate worker or cron
 * daemon: the same Node process that serves the app also runs the prune on a timer. `register()`
 * runs once per server boot, never per request, and the timer is stored on `globalThis` so a
 * hot-reload in development does not stack up parallel timers.
 *
 * The prune itself never deletes anything a caller can still use; the rules are in lib/retention.ts.
 */

const HOURLY_MS = 3_600_000;

/** Default cadence: four runs a day. Override with MAINTENANCE_INTERVAL_HOURS when needed. */
function intervalMs(): number {
  const hours = Number(process.env.MAINTENANCE_INTERVAL_HOURS);
  return Number.isFinite(hours) && hours > 0 ? hours * HOURLY_MS : 6 * HOURLY_MS;
}

type MaintenanceGlobals = { __pluglmsMaintenanceTimer?: NodeJS.Timeout };

export async function register(): Promise<void> {
  // Only the Node server runtime can talk to PostgreSQL; skip the edge runtime and the build phase.
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  if (process.env.NEXT_PHASE === 'phase-production-build') return;

  // A production server without usable JWT secrets must not start serving traffic:
  // there is no fallback secret, so the deployment would be unable to authenticate
  // anybody. Failing here makes the misconfiguration obvious instead of silent.
  if (process.env.NODE_ENV === 'production') {
    const { assertJwtSecretsConfigured } = await import('./lib/jwt');
    assertJwtSecretsConfigured();
  }

  if (process.env.MAINTENANCE_ENABLED === 'false') return;

  const globals = globalThis as MaintenanceGlobals;
  if (globals.__pluglmsMaintenanceTimer) return;

  const { runMaintenance } = await import('./lib/maintenance');
  void runMaintenance('scheduled');
  globals.__pluglmsMaintenanceTimer = setInterval(() => {
    void runMaintenance('scheduled');
  }, intervalMs());
  // Do not keep the process alive only for housekeeping.
  globals.__pluglmsMaintenanceTimer.unref?.();
}
