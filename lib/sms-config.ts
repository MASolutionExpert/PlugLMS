/**
 * SMS provider policy.
 *
 * The console driver writes the one-time code to the server log, so it is a
 * development tool. On a production server it is refused unless the operator
 * sets ALLOW_CONSOLE_SMS=true explicitly: an accidentally left console provider
 * would hand every one-time code to everyone who can read the log.
 */

/** A configuration that cannot work; it is never repaired by guessing. */
export class SmsProviderConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SmsProviderConfigError';
  }
}

export type SmsProviderName = 'console' | 'kavenegar';

export function isProductionEnv(env: NodeJS.ProcessEnv = process.env): boolean {
  return (env.NODE_ENV ?? '').trim().toLowerCase() === 'production';
}

/** Strict provider name parsing: an unknown name is an error, never a fallback. */
export function parseSmsProviderName(raw: string | undefined | null): SmsProviderName {
  const value = (raw ?? '').trim().toLowerCase();
  if (value === 'console' || value === 'kavenegar') return value;
  throw new SmsProviderConfigError(
    `Unknown SMS provider "${value}"; supported providers are "console" and "kavenegar".`,
  );
}

/**
 * Whether the console driver may be used. Outside production it may (it is the
 * development default); in production it needs the explicit ALLOW_CONSOLE_SMS=true.
 */
export function consoleSmsAllowed(env: NodeJS.ProcessEnv = process.env): boolean {
  const raw = (env.ALLOW_CONSOLE_SMS ?? '').trim().toLowerCase();
  if (!raw) return !isProductionEnv(env);
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  throw new SmsProviderConfigError('ALLOW_CONSOLE_SMS must be "true" or "false".');
}

/** Throws when the console driver is not allowed in the current environment. */
export function assertConsoleSmsAllowed(env: NodeJS.ProcessEnv = process.env): void {
  if (consoleSmsAllowed(env)) return;
  throw new SmsProviderConfigError(
    'The console SMS driver is not allowed on a production server; configure Kavenegar or set ALLOW_CONSOLE_SMS=true explicitly.',
  );
}

/**
 * Startup assertion for the environment fallback. The panel (database) is the
 * primary source, so an empty SMS_PROVIDER is not an error here: the provider
 * may still be configured from the super-admin panel.
 */
export function assertSmsEnvironmentConfigured(env: NodeJS.ProcessEnv = process.env): void {
  // An unusable ALLOW_CONSOLE_SMS is always an error: it would silently change the policy.
  consoleSmsAllowed(env);
  const raw = (env.SMS_PROVIDER ?? '').trim();
  if (!raw) return;
  const provider = parseSmsProviderName(raw);
  if (provider === 'console') assertConsoleSmsAllowed(env);
}
