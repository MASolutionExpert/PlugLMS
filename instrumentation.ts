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

  // A production server without usable secrets must not start serving traffic:
  // there is no fallback secret, so the deployment would be unable to authenticate
  // anybody. Failing here makes the misconfiguration obvious instead of silent.
  //
  // Five settings are checked:
  // - the JWT signing secrets (they mint and validate every session),
  // - APP_ORIGIN (participant join links are built from it; deriving it from request
  //   headers would let a caller choose where the links point),
  // - OTP_PEPPER (the pepper that makes a stored OTP hash unbrute-forceable),
  // - JOIN_LINK_TTL_HOURS (the lifetime of a participant join link; an unusable value would
  //   break the first import instead of failing here),
  // - MAINTENANCE_ENABLED (the housekeeping switch; an unusable value would silently run
  //   the wrong behaviour instead of failing here),
  // - the SMS environment fallback (the console driver writes the one-time codes to the log;
  //   on a production server it needs the explicit ALLOW_CONSOLE_SMS=true opt-in).
  if (process.env.NODE_ENV === 'production') {
    const { assertJwtSecretsConfigured } = await import('./lib/jwt');
    assertJwtSecretsConfigured();
    const { assertAppOriginConfigured } = await import('./lib/http');
    assertAppOriginConfigured();
    const { assertOtpPepperConfigured } = await import('./lib/crypto');
    assertOtpPepperConfigured();
    const { assertJoinLinkTtlConfigured } = await import('./lib/join-token');
    assertJoinLinkTtlConfigured();
    const { assertMaintenanceConfigured } = await import('./lib/maintenance');
    assertMaintenanceConfigured();
    const { assertSmsEnvironmentConfigured } = await import('./lib/sms-config');
    assertSmsEnvironmentConfigured();
  }

  // The housekeeping flag is read once, here: an unusable value stops the boot instead
  // of silently enabling or disabling the prune.
  const { parseMaintenanceEnabled, runMaintenance } = await import('./lib/maintenance');
  if (!parseMaintenanceEnabled()) return;

  const globals = globalThis as MaintenanceGlobals;
  if (globals.__pluglmsMaintenanceTimer) return;

  void runMaintenance('scheduled');
  globals.__pluglmsMaintenanceTimer = setInterval(() => {
    void runMaintenance('scheduled');
  }, intervalMs());
  // Do not keep the process alive only for housekeeping.
  globals.__pluglmsMaintenanceTimer.unref?.();
}
