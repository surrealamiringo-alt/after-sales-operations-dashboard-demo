import type { PostgresJsDatabase } from '@lark-apaas/fullstack-nestjs-core';
import type { AfterSalesRecordDto } from '@shared/api.interface';
import { gzipSync } from 'zlib';
import { createHash } from 'crypto';
import { createSeedStore } from './quality.seed';
import {
  findNewestCompleteSnapshot,
  QualityStore,
  uniqueAfterSalesRecords,
} from './quality.store';

describe('after-sales source identity', () => {
  it('removes four imported copies while retaining a separate source record', () => {
    const row: AfterSalesRecordDto = {
      ...createSeedStore().records[0],
      id: 'sheet-demo01-47001',
      week: '2026-W47',
      source: '飞书电子表格',
    };
    const separate = { ...row, id: 'sheet-demo01-47002' };
    const changed = { ...row, customerReason: '后续修正的备注' };
    expect(
      uniqueAfterSalesRecords([
        row,
        { ...row },
        { ...row },
        { ...row },
        separate,
        changed,
      ]),
    ).toEqual([row, separate, changed]);
  });

  it('repairs duplicate rows in an already saved snapshot when it is loaded', () => {
    const data = createSeedStore();
    const row = data.records[0];
    data.records = [row, { ...row }, { ...row }, { ...row }];
    const store = new QualityStore();
    const hydrate = Reflect.get(store, 'hydrate') as (
      persisted: typeof data,
      allowDemoDefaults: boolean,
    ) => void;
    hydrate.call(store, data, false);
    Reflect.set(store, 'initializationStatus', 'ready');
    expect(store.read().records).toEqual([row]);
  });
});

describe('issue progress persistence', () => {
  it('persists report state separately without cloning after-sales records', async () => {
    let savedKey = '';
    const db = { insert: () => ({ values: (value: { settingKey: string }) => {
      savedKey = value.settingKey;
      return { onConflictDoUpdate: async () => undefined };
    } }) } as unknown as PostgresJsDatabase;
    const store = new QualityStore(db);
    const seed = createSeedStore();
    Reflect.set(store, 'data', seed);
    Reflect.set(store, 'initializationStatus', 'ready');
    jest.spyOn(store, 'snapshot').mockImplementation(() => { throw new Error('must not clone all records'); });
    await store.mutateImprovementReports((draft) => {
      draft.weeklyImprovementRuns = [{ reportingWeek: '2026-W49', status: 'succeeded', attemptedAt: '2026-12-14T03:00:00Z' }];
    });
    expect(savedKey).toBe('quality_store_improvement_reports');
    expect(store.read().records).toBe(seed.records);
    expect(store.read().weeklyImprovementRuns?.[0]?.status).toBe('succeeded');
  });
  it('stores only edited issues without cloning the full snapshot', async () => {
    let written:
      | { settingValue: { issues: Array<{ id: string; summary: string }> } }
      | undefined;
    const db = {
      insert: () => ({
        values: (value: typeof written) => {
          written = value;
          return { onConflictDoUpdate: async () => undefined };
        },
      }),
    } as unknown as PostgresJsDatabase;
    const store = new QualityStore(db);
    const seed = createSeedStore();
    const records = seed.records;
    Reflect.set(store, 'data', seed);
    Reflect.set(store, 'initializationStatus', 'ready');
    jest.spyOn(store, 'snapshot').mockImplementation(() => {
      throw new Error('full snapshot must not be cloned');
    });

    const issueId = seed.issues[0].id;
    const issues = await store.mutateIssueProgress((draft) => {
      draft.issues[0].summary = '已安排复测';
    });

    expect(issues.find((issue) => issue.id === issueId)?.summary).toBe(
      '已安排复测',
    );
    expect(store.read().records).toBe(records);
    expect(written?.settingValue.issues).toHaveLength(1);
    expect(written?.settingValue.issues[0]).toMatchObject({
      id: issueId,
      summary: '已安排复测',
    });
  });

  it('merges saved progress with fresh synced issue data after restart', async () => {
    const seed = createSeedStore();
    const original = seed.issues[0];
    const persisted = { ...original, returns: 2, summary: '人工改善进展' };
    seed.issues[0] = { ...original, returns: 25, summary: '最新同步内容' };
    const db = {
      select: () => ({
        from: () => ({
          where: () => ({
            limit: async () => [{ settingValue: { issues: [persisted] } }],
          }),
        }),
      }),
    } as unknown as PostgresJsDatabase;
    const store = new QualityStore(db);
    Reflect.set(store, 'data', seed);
    Reflect.set(store, 'initializationStatus', 'ready');
    const load = Reflect.get(
      store,
      'loadIssueProgressOverlay',
    ) as () => Promise<void>;

    await load.call(store);

    expect(store.read().issues[0]).toMatchObject({
      returns: 25,
      summary: '人工改善进展',
    });
    expect(store.read().issues).toHaveLength(seed.issues.length);
  });
});

describe('independent after-sales persistence', () => {
  function fixture() {
    const settings = new Map<string, unknown>();
    const db = {
      insert: () => ({ values: ({ settingKey, settingValue }: {
        settingKey: string; settingValue: unknown;
      }) => ({ onConflictDoUpdate: async () => { settings.set(settingKey, settingValue); } }) }),
      select: () => ({ from: () => ({ where: (condition: { queryChunks: Array<{ value?: unknown } | string> }) => {
        const param = condition.queryChunks.find((chunk) => typeof chunk !== 'string' && typeof chunk.value === 'string') as { value: string } | undefined;
        return {
        limit: async () => [{ settingValue: settings.get(param?.value ?? '') }],
        then: (resolve: (rows: Array<{ settingKey: string; settingValue: unknown }>) => void) =>
          resolve([...settings].map(([settingKey, settingValue]) => ({ settingKey, settingValue }))),
      }; } }) }),
    } as unknown as PostgresJsDatabase;
    const seed = createSeedStore();
    const row = seed.records[0];
    const b9: AfterSalesRecordDto = { ...row, id: 'base-demoRef1005-old', source: '飞书多维表格' };
    const bs3: AfterSalesRecordDto = { ...row, id: 'base-demoRef1006-old', source: '飞书多维表格' };
    const keyboard: AfterSalesRecordDto = { ...row, id: 'base-demoRef1007-old', source: '飞书多维表格' };
    const oldSheet: AfterSalesRecordDto = { ...row, id: 'sheet-demo01-old', week: '2026-W49' };
    seed.records = [oldSheet, b9, bs3, keyboard];
    const store = new QualityStore(db);
    Reflect.set(store, 'data', seed);
    Reflect.set(store, 'initializationStatus', 'ready');
    return { settings, db, seed, store, b9, bs3, keyboard, oldSheet };
  }

  it('merges concurrent source results inside the queue and restores all scopes after restart', async () => {
    const { db, seed, store, b9, bs3, keyboard, oldSheet } = fixture();
    const sheet = { ...oldSheet, id: 'sheet-demo01-new', week: '2026-W50' };
    const newB9 = { ...b9, id: 'base-demoRef1005-new' };
    const newKeyboard = { ...keyboard, id: 'base-demoRef1007-new' };
    await Promise.all([
      store.replaceAfterSalesRecords([sheet], () => undefined, { sourceId: 'sheet', weeks: [sheet.week] }),
      store.replaceAfterSalesRecords([newB9], () => undefined, { sourceId: 'cooler-b9-base' }),
      store.replaceAfterSalesRecords([newKeyboard], () => undefined, { sourceId: 'keyboard-fs68-base' }),
    ]);
    expect(store.read().records.map((row) => row.id)).toEqual([
      oldSheet.id, bs3.id, sheet.id, newB9.id, newKeyboard.id,
    ]);
    const restored = new QualityStore(db);
    Reflect.set(restored, 'data', structuredClone(seed));
    Reflect.set(restored, 'initializationStatus', 'ready');
    const load = Reflect.get(restored, 'loadIndependentAfterSalesSources') as () => Promise<void>;
    await load.call(restored);
    await load.call(restored);
    expect(restored.read().records).toEqual(expect.arrayContaining(store.read().records));
    expect(restored.read().records).toHaveLength(store.read().records.length);
    // A genuinely empty source removes only that source, including on restart.
    await store.replaceAfterSalesRecords([], () => undefined, { sourceId: 'cooler-b9-base' });
    await load.call(restored);
    expect(restored.read().records.map((row) => row.id)).toEqual([
      oldSheet.id, bs3.id, sheet.id, newKeyboard.id,
    ]);
  });

  it('migrates a legacy combined overlay without deleting supplemental history on a main-sheet update', async () => {
    const { settings, store, b9, bs3, keyboard, oldSheet } = fixture();
    const legacy = { latestWeek: oldSheet.week, weeks: [oldSheet.week], records: [oldSheet, b9, bs3, keyboard] };
    const raw = JSON.stringify(legacy);
    const prefix = 'quality_store_after_sales_legacy_';
    settings.set(prefix + '0001', {
      version: 'legacy', index: 1, count: 1,
      chunk: gzipSync(Buffer.from(raw)).toString('base64'),
    });
    settings.set('quality_store_after_sales_current', {
      version: 'legacy', prefix, chunkCount: 1,
      checksum: createHash('sha256').update(raw).digest('hex'),
    });
    const load = Reflect.get(store, 'loadAfterSalesOverlay') as () => Promise<void>;
    await load.call(store);
    const newSheet = { ...oldSheet, id: 'sheet-demo01-updated' };
    await store.replaceAfterSalesRecords([newSheet], () => undefined, { sourceId: 'sheet', weeks: [oldSheet.week] });
    await load.call(store);
    expect(store.read().records.map((row) => row.id)).toEqual([b9.id, bs3.id, keyboard.id, newSheet.id]);
  });

  it('keeps writes from different cloud instances and refreshes a warm instance without restarting', async () => {
    const { db, seed, store, b9, keyboard, oldSheet } = fixture();
    const other = new QualityStore(db);
    Reflect.set(other, 'data', structuredClone(seed));
    Reflect.set(other, 'initializationStatus', 'ready');
    const newSheet = { ...oldSheet, id: 'sheet-demo01-w50', week: '2026-W50' };
    await Promise.all([
      store.replaceAfterSalesRecords([newSheet], () => undefined, { sourceId: 'sheet', weeks: ['2026-W50'] }),
      other.replaceAfterSalesRecords([{ ...b9, id: 'base-demoRef1005-new' }], () => undefined, { sourceId: 'cooler-b9-base' }),
    ]);
    await store.refreshAfterSalesSources();
    expect(store.read().records.map((row) => row.id)).toEqual(expect.arrayContaining([
      newSheet.id, 'base-demoRef1005-new', keyboard.id,
    ]));
    await other.replaceAfterSalesRecords([{ ...keyboard, id: 'base-demoRef1007-new' }], (draft) => {
      const source = draft.sources.find((item) => item.id === 'keyboard-fs68-base')!;
      source.lastAttemptAt = '2026-12-15T05:00:00Z';
      source.lastSync = '2026-12-15 13:00';
      source.status = '正常';
    }, { sourceId: 'keyboard-fs68-base' });
    await store.refreshAfterSalesSources();
    expect(store.read().records.map((row) => row.id)).toContain('base-demoRef1007-new');
    expect(store.read().sources.find((item) => item.id === 'keyboard-fs68-base')?.lastSync).toBe('2026-12-15 13:00');
  });

  it('retains changed weeks from successive main-source syncs in its own pointer', async () => {
    const { db, seed, store, oldSheet } = fixture();
    const first = { ...oldSheet, week: '2026-W50', id: 'sheet-demo01-w50' };
    const second = { ...first, week: '2026-W51', id: 'sheet-demo01-w51' };
    await store.replaceAfterSalesRecords([first], () => undefined, { sourceId: 'sheet', weeks: [first.week] });
    await store.replaceAfterSalesRecords([second], () => undefined, { sourceId: 'sheet', weeks: [second.week] });
    const restored = new QualityStore(db);
    Reflect.set(restored, 'data', structuredClone(seed));
    Reflect.set(restored, 'initializationStatus', 'ready');
    await restored.refreshAfterSalesSources();
    expect(restored.read().records.map((row) => row.id)).toEqual(expect.arrayContaining([oldSheet.id, first.id, second.id]));
  });

  it('persists independent health state and migrates obsolete combined source cards', async () => {
    const { db, seed, store } = fixture();
    await store.mutateAfterSalesSyncState((draft) => {
      const source = draft.sources.find((item) => item.id === 'cooler-b9-base')!;
      source.lastSync = '2026-12-15 13:00';
      source.lastAttemptAt = '2026-12-15T05:01:00Z';
      source.lastErrorSummary = '91403';
      source.status = '异常';
    });
    const restored = new QualityStore(db);
    const hydrate = Reflect.get(restored, 'hydrate') as (data: typeof seed, demo: boolean) => void;
    seed.sources.push({ id: 'cooler-summary-base', name: '旧汇总', type: '飞书多维表格', lastSync: '随售后主表同步', records: 0, status: '正常' });
    hydrate.call(restored, seed, false);
    Reflect.set(restored, 'initializationStatus', 'ready');
    const load = Reflect.get(restored, 'loadIndependentAfterSalesSources') as () => Promise<void>;
    await load.call(restored);
    expect(restored.read().sources.find((item) => item.id === 'cooler-summary-base')).toBeUndefined();
    expect(restored.read().sources.find((item) => item.id === 'cooler-b9-base')).toMatchObject({
      lastSync: '2026-12-15 13:00', status: '异常', lastErrorSummary: '91403', records: 1,
    });
    expect(restored.read().sources.find((item) => item.id === 'keyboard-fs68-base')?.lastSync).toBe('独立同步待首次确认');
  });
});

describe('findNewestCompleteSnapshot', () => {
  it('ignores mixed incomplete versions and returns the newest complete version', () => {
    const prefix = 'quality_store_slot_a_';
    const rows = [
      {
        settingKey: `${prefix}0001`,
        settingValue: {
          version: '2026-new',
          index: 1,
          count: 2,
          chunk: 'new-1',
        },
      },
      {
        settingKey: `${prefix}0002`,
        settingValue: {
          version: '2026-old',
          index: 2,
          count: 2,
          chunk: 'old-2',
        },
      },
      {
        settingKey: `${prefix}old-0001`,
        settingValue: {
          version: '2026-old',
          index: 1,
          count: 2,
          chunk: 'old-1',
        },
      },
    ];

    expect(findNewestCompleteSnapshot(rows, prefix)).toEqual({
      version: '2026-old',
      chunks: [
        {
          version: '2026-old',
          index: 1,
          count: 2,
          chunk: 'old-1',
        },
        {
          version: '2026-old',
          index: 2,
          count: 2,
          chunk: 'old-2',
        },
      ],
    });
  });

  it('returns null when no version has every chunk', () => {
    expect(
      findNewestCompleteSnapshot(
        [
          {
            settingKey: 'quality_store_slot_b_0001',
            settingValue: {
              version: 'broken',
              index: 1,
              count: 2,
              chunk: 'only-one',
            },
          },
        ],
        'quality_store_slot_b_',
      ),
    ).toBeNull();
  });
});

describe('bounded snapshot persistence', () => {
  function database() {
    const settings = new Map<string, unknown>();
    let failChunks = false;
    const db = {
      insert: () => ({ values: (value: { settingKey: string; settingValue: unknown }) => ({
        onConflictDoUpdate: async () => {
          if (failChunks && /quality_store_version_/.test(value.settingKey)) throw new Error('storage interrupted');
          settings.set(value.settingKey, value.settingValue);
        },
      }) }),
      select: () => ({ from: () => ({ where: () => ({
        limit: async () => [{ settingValue: settings.get('selected') }],
      }) }) }),
    } as unknown as PostgresJsDatabase;
    const store = new QualityStore(db);
    const seed = createSeedStore();
    Reflect.set(store, 'data', seed);
    Reflect.set(store, 'initializationStatus', 'ready');
    return { settings, store, seed, fail: () => { failChunks = true; } };
  }

  it('loads a streamed full snapshot and keeps the old pointer when a later write fails', async () => {
    const { store, settings, seed, fail } = database();
    Reflect.set(store, 'databaseChunkSize', 128);
    const persist = Reflect.get(store, 'persistToDatabase') as () => Promise<void>;
    await persist.call(store);
    const pointer = settings.get('quality_store_current') as {
      version: string; checksum: string; chunkKeyPrefix: string; chunkCount: number;
    };
    const chunks = [...settings].filter(([key]) => key.startsWith(pointer.chunkKeyPrefix)).map(([, value]) => value);
    expect(chunks).toHaveLength(pointer.chunkCount);
    const restored = new QualityStore();
    const hydrate = Reflect.get(restored, 'hydrateChunks') as (...args: unknown[]) => Promise<void>;
    await hydrate.call(restored, pointer.version, chunks, 'gzip-base64', pointer.checksum, seed.records.length);
    Reflect.set(restored, 'initializationStatus', 'ready');
    expect(restored.read().records).toEqual(seed.records);
    fail();
    await expect(persist.call(store)).rejects.toThrow('storage interrupted');
    expect(settings.get('quality_store_current')).toBe(pointer);
  });

  it('commits sync state and metadata separately, restores them, and isolates failed edits', async () => {
    const { store, settings, seed } = database();
    jest.spyOn(store, 'snapshot').mockImplementation(() => { throw new Error('must not clone records'); });
    await store.mutateSyncState((draft) => {
      draft.warehouseSalesSyncedAt = '2026-12-15T05:00:00Z';
    });
    await store.mutateMetadata(['issueMappings'], (draft) => { draft.issueMappings = []; });
    expect(store.read().records).toBe(seed.records);
    expect(settings.has('quality_store_current')).toBe(false);
    const before = store.read().issues[0].summary;
    await expect(store.mutateMetadata(['issues'], (draft) => {
      draft.issues[0].summary = 'must not leak';
      throw new Error('cancel edit');
    })).rejects.toThrow('cancel edit');
    expect(store.read().issues[0].summary).toBe(before);
    settings.set('selected', settings.get('quality_store_sync_state'));
    const loadState = Reflect.get(store, 'loadSyncState') as () => Promise<void>;
    Reflect.set(store, 'data', createSeedStore());
    await loadState.call(store);
    expect(store.read().warehouseSalesSyncedAt).toBe('2026-12-15T05:00:00Z');
    settings.set('selected', settings.get('quality_store_metadata'));
    const loadMetadata = Reflect.get(store, 'loadMetadata') as () => Promise<void>;
    await loadMetadata.call(store);
    expect(store.read().issueMappings).toEqual([]);
  });

  it('ignores metadata attached to an older base snapshot and does not roll back newer jobs', async () => {
    const { store, settings } = database();
    const before = store.read().sales;
    settings.set('selected', { baseVersion: 'obsolete', fields: { sales: { '2026-W50': { F5PRO: 1 } } } });
    await (Reflect.get(store, 'loadMetadata') as () => Promise<void>).call(store);
    expect(store.read().sales).toBe(before);
    const recent = { id: 'recent', sourceId: 'base', sourceName: '问题表', status: 'succeeded',
      totalCount: 1, insertedCount: 0, updatedCount: 1, failedCount: 0, startedAt: '2026-12-15T06:00:00Z' };
    const older = { ...recent, id: 'older', sourceId: 'sheet', startedAt: '2026-12-15T05:00:00Z' };
    Reflect.set(store, 'data', { ...store.read(), syncJobs: [recent] });
    settings.set('selected', { syncJobs: [older] });
    await (Reflect.get(store, 'loadAfterSalesSyncState') as () => Promise<void>).call(store);
    expect(store.read().syncJobs.map((job) => job.id)).toEqual(['recent', 'older']);
  });
});
