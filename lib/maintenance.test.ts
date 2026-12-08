/**
 * Maintenance harness: the retention boundaries are tested in lib/retention.test.ts; here we pin
 * the logging and error-handling contract — one line per run, never throws, and a failed prune
 * returns null so the caller can decide.
 */

import {
  MaintenanceConfigError,
  assertMaintenanceConfigured,
  parseMaintenanceEnabled,
  runMaintenance,
} from './maintenance';

const fakePrune = jest.fn();

describe('MAINTENANCE_ENABLED', () => {
  it('enables the housekeeping job when the flag is unset', () => {
    expect(parseMaintenanceEnabled({})).toBe(true);
    expect(parseMaintenanceEnabled({ MAINTENANCE_ENABLED: '  ' })).toBe(true);
  });

  it('accepts only "true" and "false", in any case', () => {
    expect(parseMaintenanceEnabled({ MAINTENANCE_ENABLED: 'true' })).toBe(true);
    expect(parseMaintenanceEnabled({ MAINTENANCE_ENABLED: 'TRUE' })).toBe(true);
    expect(parseMaintenanceEnabled({ MAINTENANCE_ENABLED: 'false' })).toBe(false);
    expect(parseMaintenanceEnabled({ MAINTENANCE_ENABLED: ' False ' })).toBe(false);
  });

  it('refuses any other value instead of guessing', () => {
    expect(() => parseMaintenanceEnabled({ MAINTENANCE_ENABLED: '0' })).toThrow(MaintenanceConfigError);
    expect(() => parseMaintenanceEnabled({ MAINTENANCE_ENABLED: 'yes' })).toThrow(
      /must be "true" or "false"/,
    );
  });

  it('refuses to start with an unusable configured value', () => {
    const original = process.env.MAINTENANCE_ENABLED;
    process.env.MAINTENANCE_ENABLED = 'maybe';
    try {
      expect(() => assertMaintenanceConfigured()).toThrow(MaintenanceConfigError);
    } finally {
      if (original === undefined) delete process.env.MAINTENANCE_ENABLED;
      else process.env.MAINTENANCE_ENABLED = original;
    }
  });
});

describe('runMaintenance', () => {
  beforeEach(() => fakePrune.mockReset());

  it('sums the per-table counts and logs one line when rows were reclaimed', async () => {
    const logs: string[] = [];
    const originalLog = console.log;
    console.log = (...parts: unknown[]) => logs.push(parts.map(String).join(' '));
    try {
      fakePrune.mockResolvedValueOnce({ otpCodes: 3, refreshTokens: 1, examAttempts: 2 });
      const run = await runMaintenance('manual', fakePrune);
      expect(run).not.toBeNull();
      expect(run!.pruned).toEqual({
        otpCodes: 3,
        refreshTokens: 1,
        examAttempts: 2,
        total: 6,
        dryRun: false,
        examAttemptsDisabled: false,
      });
      expect(logs).toHaveLength(1);
      expect(logs[0]).toContain('[maintenance] manual prune removed');
      expect(logs[0]).toContain('3 expired OTP code(s)');
      expect(logs[0]).toContain('1 expired/revoked refresh token(s)');
      expect(logs[0]).toContain('2 finished exam attempt(s)');
    } finally {
      console.log = originalLog;
    }
  });

  it('logs the "nothing to reclaim" line when the prune was a no-op', async () => {
    const logs: string[] = [];
    const originalLog = console.log;
    console.log = (...parts: unknown[]) => logs.push(parts.map(String).join(' '));
    try {
      fakePrune.mockResolvedValueOnce({ otpCodes: 0, refreshTokens: 0, examAttempts: 0 });
      const run = await runMaintenance('scheduled', fakePrune);
      expect(run!.pruned.total).toBe(0);
      expect(logs).toHaveLength(1);
      expect(logs[0]).toContain('nothing to reclaim');
    } finally {
      console.log = originalLog;
    }
  });

  it('marks a dry run and says that nothing was deleted', async () => {
    const logs: string[] = [];
    const originalLog = console.log;
    console.log = (...parts: unknown[]) => logs.push(parts.map(String).join(' '));
    try {
      fakePrune.mockResolvedValueOnce({ otpCodes: 2, refreshTokens: 0, examAttempts: 0, dryRun: true });
      const run = await runMaintenance('manual', fakePrune);
      expect(run!.pruned.dryRun).toBe(true);
      expect(logs[0]).toContain('would remove');
      expect(logs[0]).toContain('dry run: nothing was deleted');
    } finally {
      console.log = originalLog;
    }
  });

  it('reports that attempt pruning is disabled when no retention window is configured', async () => {
    const logs: string[] = [];
    const originalLog = console.log;
    console.log = (...parts: unknown[]) => logs.push(parts.map(String).join(' '));
    try {
      fakePrune.mockResolvedValueOnce({
        otpCodes: 0,
        refreshTokens: 0,
        examAttempts: 0,
        dryRun: false,
        examAttemptsDisabled: true,
      });
      const run = await runMaintenance('scheduled', fakePrune);
      expect(run!.pruned.examAttemptsDisabled).toBe(true);
      expect(logs[0]).toContain('exam attempt pruning is disabled');
    } finally {
      console.log = originalLog;
    }
  });

  it('reports a failing prune as null instead of throwing', async () => {
    const errors: string[] = [];
    const originalError = console.error;
    console.error = (...parts: unknown[]) => errors.push(parts.map(String).join(' '));
    try {
      fakePrune.mockRejectedValueOnce(new Error('db unreachable'));
      const run = await runMaintenance('scheduled', fakePrune);
      expect(run).toBeNull();
      expect(errors).toHaveLength(1);
      expect(errors[0]).toContain('prune failed');
    } finally {
      console.error = originalError;
    }
  });
});
