/**
 * Maintenance harness: the retention boundaries are tested in lib/retention.test.ts; here we pin
 * the logging and error-handling contract — one line per run, never throws, and a failed prune
 * returns null so the caller can decide.
 */

import { runMaintenance } from './maintenance';

const fakePrune = jest.fn();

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
      expect(run!.pruned).toEqual({ otpCodes: 3, refreshTokens: 1, examAttempts: 2, total: 6 });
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
