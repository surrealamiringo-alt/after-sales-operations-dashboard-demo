import type { SyncJobDto } from '@shared/api.interface';
import { syncJobCountLabel, syncJobSkippedCount } from '@shared/sync-job-display';

describe('sync result display compatibility', () => {
  const legacy: SyncJobDto = {
    id: 'old-permission-failure',
    sourceId: 'sheet',
    sourceName: '售后',
    status: 'failed',
    totalCount: 155960,
    failedCount: 155960,
    insertedCount: 0,
    updatedCount: 0,
    startedAt: '2026-12-15T03:19:10Z',
  };

  it('does not render historical snapshot size as a verified failed-row count', () => {
    expect(syncJobCountLabel(legacy)).toBe('本次数量未核实');
    expect(syncJobSkippedCount(legacy)).toBe(0);
    expect(syncJobCountLabel({ ...legacy, status: 'running', countsVerified: false })).toBe('本次数量未核实');
  });

  it('recognizes skipped rows in both old and new successful jobs', () => {
    const oldSuccess: SyncJobDto = { ...legacy, status: 'succeeded', totalCount: 49693, failedCount: 23 };
    expect(syncJobSkippedCount(oldSuccess)).toBe(23);
    expect(syncJobCountLabel(oldSuccess)).toBe('49,693 条');
    expect(syncJobSkippedCount({ ...oldSuccess, countsVerified: true, failedCount: 0, skippedCount: 23 })).toBe(23);
  });
});
