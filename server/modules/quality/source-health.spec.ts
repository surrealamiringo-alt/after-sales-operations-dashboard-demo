import { sourceHealth } from './source-health';
import { createSeedStore } from './quality.seed';

describe('source freshness', () => {
  it('does not show an old successful pull as fresh and does not invent refurbishment frequency', () => {
    const data = createSeedStore();
    const sheet = data.sources.find((source) => source.id === 'sheet')!;
    sheet.lastSync = '2026-11-23 12:00';
    sheet.status = '正常';
    const result = sourceHealth(data, new Date('2026-12-14T03:00:00Z'));
    expect(result.find((source) => source.id === 'sheet')).toMatchObject({
      syncOutcome: 'succeeded',
      freshness: 'stale',
    });
    expect(result.find((source) => source.id === 'refurb-sheet')).toMatchObject(
      { freshness: 'unknown', expectedFrequency: '更新频率待确认' },
    );
  });

  it('separates latest attempt, success and partial skip without requiring business activity', () => {
    const data = createSeedStore();
    data.syncJobs = [
      {
        id: 'partial',
        sourceId: 'sheet',
        sourceName: '售后',
        status: 'succeeded',
        totalCount: 10,
        insertedCount: 0,
        updatedCount: 9,
        failedCount: 0,
        skippedCount: 1,
        startedAt: '2026-12-14T03:00:00Z',
        finishedAt: '2026-12-14T03:01:00Z',
      },
    ];
    const result = sourceHealth(data, new Date('2026-12-14T03:02:00Z')).find(
      (source) => source.id === 'sheet',
    );
    expect(result).toMatchObject({
      syncOutcome: 'partial',
      lastAttemptAt: '2026-12-14T03:00:00Z',
      lastSuccessAt: '2026-12-14T03:01:00Z',
    });
    expect(result?.freshness).toBe('stale');
    expect(result?.freshnessMessage).toContain('零业务期');
  });

  it('keeps each source error, success time, row count and business date independent', () => {
    const data = createSeedStore();
    data.records = [
      { ...data.records[0], id: 'sheet-demo01-1', date: '2026-12-14' },
      { ...data.records[0], id: 'base-demoRef1005-b9', source: '飞书多维表格', date: '2026-11-30' },
      { ...data.records[0], id: 'base-demoRef1007-fs68', source: '飞书多维表格', date: '2026-12-01' },
    ];
    data.syncJobs = [{
      id: 'denied', sourceId: 'sheet', sourceName: '售后', status: 'failed',
      countsVerified: false, totalCount: 0, failedCount: 0, insertedCount: 0, updatedCount: 0,
      startedAt: '2026-12-15T03:19:10Z', errorSummary: '飞书错误码 131006：应用缺少读取权限',
    }];
    const result = sourceHealth(data);
    expect(result.find((source) => source.id === 'sheet')).toMatchObject({
      records: 1, latestBusinessDate: '2026-12-14', syncOutcome: 'failed',
    });
    expect(result.find((source) => source.id === 'sheet')?.lastErrorSummary).toContain('131006');
    for (const id of ['cooler-b9-base', 'cooler-bs3-base', 'keyboard-fs68-base']) {
      expect(result.find((source) => source.id === id)?.lastErrorSummary).toBeNull();
      expect(result.find((source) => source.id === id)?.lastSuccessAt).toBeNull();
    }
    expect(result.find((source) => source.id === 'cooler-b9-base')).toMatchObject({
      records: 1, latestBusinessDate: '2026-11-30',
    });
    expect(result.find((source) => source.id === 'keyboard-fs68-base')?.latestBusinessDate).toBe('2026-12-01');
    data.syncJobs[0] = { ...data.syncJobs[0], status: 'succeeded', errorSummary: undefined };
    expect(sourceHealth(data).find((source) => source.id === 'sheet')?.lastErrorSummary).toBeNull();
  });
});
