import {
  Inject,
  Injectable,
  Logger,
  OnModuleInit,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  DRIZZLE_DATABASE,
  type PostgresJsDatabase,
} from '@lark-apaas/fullstack-nestjs-core';
import { createWriteStream, promises as fs } from 'fs';
import { dirname, join, resolve } from 'path';
import { Readable } from 'stream';
import { pipeline } from 'stream/promises';
import { eq, like, sql } from 'drizzle-orm';
import { systemSettings, weeklySales } from '@server/database/schema';
import { jsonChunks, readSnapshot, writeCompressedSnapshot } from './snapshot-stream';
import type {
  AfterSalesRecordDto,
  ImprovementHistoryDto,
  ProductMappingDto,
  QualityBootstrapDto,
  RefurbishmentRecordDto,
  ReturnRateRecordDto,
  ReturnRatePeriodDays,
  ReturnRateUploadRecordDto,
  SampleShipmentRecordDto,
  SourceConfigDto,
  WeeklyImprovementReportDto,
  WeeklyImprovementRunDto,
  WeeklySalesDto,
  WeeklySubModelSalesDto,
  RefurbIssueMappingDto,
  TopIssueDto,
} from '@shared/api.interface';
import {
  isF5SProSourceValue,
  normalizeProductFamily,
} from '@shared/product-submodels';
import { createSeedStore, productMappingsSeed, sourceSeeds } from './quality.seed';
import {
  AFTER_SALES_SOURCE_NAMES,
  AFTER_SALES_SOURCE_IDS,
  afterSalesSourceId,
  inAfterSalesScope,
  isAfterSalesSourceId,
  mergeAfterSalesSourceRecords,
  type AfterSalesReplacementScope,
} from '@shared/after-sales-sources';

export type QualityStoreData = QualityBootstrapDto & {
  improvementHistories?: ImprovementHistoryDto[];
  issueMappings: RefurbIssueMappingDto[];
  records: AfterSalesRecordDto[];
  refurbishmentRecords: RefurbishmentRecordDto[];
  returnRateRecords: ReturnRateRecordDto[];
  returnRateUploadRecords: ReturnRateUploadRecordDto[];
  sampleShipmentRecords: SampleShipmentRecordDto[];
  warehouseSales: Record<'抖音' | '天猫', WeeklySalesDto>;
  warehouseSubModelSales: Record<'抖音' | '天猫', WeeklySubModelSalesDto>;
  warehouseSalesSyncedAt: string | null;
  weeklyImprovementReports: WeeklyImprovementReportDto[];
  weeklyImprovementRuns?: WeeklyImprovementRunDto[];
  revisions: Record<string, Record<string, number>>;
  salesBreakdown: Record<
    string,
    Record<
      string,
      {
        selfOperatedQuantity: number | null;
        selfOperatedBySubModel?: Record<string, number>;
        popQuantity: number | null;
        popBySubModel?: Record<string, number>;
      }
    >
  >;
};

type SnapshotPointer = {
  version?: string;
  chunkCount?: number;
  chunkKeyPrefix?: string;
  encoding?: 'raw' | 'gzip-base64';
  slot?: 'a' | 'b';
  checksum?: string;
  recordCount?: number;
};

type SnapshotChunk = {
  version?: string;
  index?: number;
  count?: number;
  chunk?: string;
};

type SnapshotChunkRow = {
  settingKey: string;
  settingValue: unknown;
};

const METADATA_KEYS = [
  'productMappings', 'issueMappings', 'issues', 'sales', 'revisions',
  'salesBreakdown', 'returnRateRecords', 'returnRateUploadRecords',
  'refurbishmentRecords', 'sampleShipmentRecords',
] as const satisfies readonly (keyof QualityStoreData)[];
type MetadataKey = (typeof METADATA_KEYS)[number];

type AfterSalesOverlay = {
  latestWeek?: string;
  weeks?: string[];
  scopes?: AfterSalesReplacementScope[];
  records: AfterSalesRecordDto[];
  source?: SourceConfigDto;
  syncJobs?: QualityStoreData['syncJobs'];
};

function overlayScopes(overlay: AfterSalesOverlay): AfterSalesReplacementScope[] {
  if (overlay.scopes) return overlay.scopes;
  // Legacy overlays bundled the main sheet and all three Base tables. Only
  // replace Base sources actually present; never discard unknown source rows.
  const weeks = [...new Set([
    ...(overlay.weeks ?? (overlay.latestWeek ? [overlay.latestWeek] : [])),
    ...overlay.records.filter((row) => afterSalesSourceId(row) === 'sheet')
      .map((row) => row.week),
  ])];
  const baseIds = new Set(overlay.records.map(afterSalesSourceId));
  return [
    ...(weeks.length ? [{ sourceId: 'sheet' as const, weeks }] : []),
    ...[...baseIds].filter((id) => id && id !== 'sheet').map((sourceId) => ({
      sourceId: sourceId!,
    })),
  ];
}

// Remove only exact copies of the same imported source row. Different source
// ids must survive even when all visible business fields happen to match.
export function uniqueAfterSalesRecords(
  records: AfterSalesRecordDto[],
): AfterSalesRecordDto[] {
  // Keep short source-row keys, not a JSON copy of every business field. The
  // latter retained hundreds of MB while importing large production tables.
  const seen = new Map<string, AfterSalesRecordDto | AfterSalesRecordDto[]>();
  const fields: Array<keyof AfterSalesRecordDto> = [
    'id', 'source', 'sourceId', 'week', 'month', 'date', 'afterSalesType', 'product',
    'productModel', 'orderNo', 'sn', 'platform', 'productLine', 'returnCategory',
    'returnReason', 'actualIssue', 'sku', 'customerReason',
  ];
  return records.filter((row) => {
    const key = `${row.source}\u0000${row.id}`;
    const previous = seen.get(key);
    if (!previous) {
      seen.set(key, row);
      return true;
    }
    const matches = Array.isArray(previous) ? previous : [previous];
    if (matches.some((match) => fields.every((field) => match[field] === row[field]))) return false;
    seen.set(key, [...matches, row]);
    return true;
  });
}

export function findNewestCompleteSnapshot(
  rows: SnapshotChunkRow[],
  prefix: string,
) {
  const versions = new Map<string, SnapshotChunk[]>();
  for (const row of rows) {
    if (!row.settingKey.startsWith(prefix)) continue;
    const chunk = row.settingValue as SnapshotChunk;
    if (!chunk.version) continue;
    const versionChunks = versions.get(chunk.version) ?? [];
    versionChunks.push(chunk);
    versions.set(chunk.version, versionChunks);
  }

  for (const [version, versionChunks] of [...versions.entries()].sort(
    ([left], [right]) => right.localeCompare(left),
  )) {
    const chunks = versionChunks.sort(
      (left, right) => Number(left.index) - Number(right.index),
    );
    const chunkCount = Number(chunks[0]?.count);
    if (
      Number.isInteger(chunkCount) &&
      chunkCount > 0 &&
      chunks.length === chunkCount &&
      chunks.every(
        (chunk, index) =>
          chunk.version === version &&
          chunk.index === index + 1 &&
          chunk.count === chunkCount &&
          typeof chunk.chunk === 'string',
      )
    ) {
      return { version, chunks };
    }
  }
  return null;
}

export type WeeklySalesStoreItem = {
  productId: string;
  salesQuantity: number | null;
  selfOperatedQuantity: number | null;
  selfOperatedBySubModel?: Record<string, number>;
  popQuantity: number | null;
  popBySubModel?: Record<string, number>;
  note?: string;
};

@Injectable()
export class QualityStore implements OnModuleInit {
  private readonly logger = new Logger(QualityStore.name);
  private readonly filePath = process.env.QUALITY_STORE_FILE
    ? resolve(process.cwd(), process.env.QUALITY_STORE_FILE)
    : join(process.cwd(), '.quality-data', 'store.json');
  private readonly legacyDatabaseSettingKey = 'quality_store_snapshot';
  private readonly databasePointerKey = 'quality_store_current';
  private readonly issueProgressDatabaseSettingKey =
    'quality_store_issue_progress';
  private readonly afterSalesOverlayPointerKey =
    'quality_store_after_sales_current';
  private readonly afterSalesSyncStateKey =
    'quality_store_after_sales_sync_state';
  private readonly syncStateKey = 'quality_store_sync_state';
  private readonly metadataKey = 'quality_store_metadata';
  private baseSnapshotVersion: string | undefined;
  private metadataUpdatedAt = '';
  private afterSalesOverlay: AfterSalesOverlay | undefined;
  private readonly sourceOverlayVersions = new Map<string, string>();
  private readonly sourceStateVersions = new Map<string, string>();
  private refreshPromise: Promise<void> | undefined;
  private issueProgressOverrides: TopIssueDto[] = [];
  private readonly databaseChunkSize = 600_000;
  private data: QualityStoreData = this.createEmptyProductionStore();
  private mutationQueue: Promise<void> = Promise.resolve();
  private initializationStatus: 'pending' | 'ready' | 'failed' = 'pending';
  private initializationPromise: Promise<void> = Promise.resolve();

  constructor(
    @Optional()
    @Inject(DRIZZLE_DATABASE)
    private readonly db?: PostgresJsDatabase,
  ) {}

  async onModuleInit(): Promise<void> {
    const initialize = async () => {
      await (this.db && process.env.MIAODA_STANDALONE !== '1'
        ? this.initializeFromDatabase()
        : this.initializeFromFile());
      await this.loadSyncState();
      if (this.db && process.env.MIAODA_STANDALONE !== '1') {
        await this.loadIndependentAfterSalesSources();
      }
    };
    this.initializationPromise = initialize().then(
      () => {
        this.normalizeStoredF5SProRecords();
        this.initializationStatus = 'ready';
      },
      (error: unknown) => {
        this.initializationStatus = 'failed';
        this.logger.error(
          `Quality data initialization failed: ${String(error)}`,
        );
      },
    );
    await this.initializationPromise;
  }

  private normalizeStoredF5SProRecords() {
    const hasF5SProMapping = this.data.productMappings.some(
      (mapping) => mapping.productId === 'F5SP' && mapping.enabled,
    );
    if (!hasF5SProMapping) return;

    for (const row of this.data.records) {
      const canRemap =
        row.product === 'F5S' ||
        isF5SProSourceValue(row.product) ||
        row.product.startsWith('__UNMAPPED__:');
      if (!canRemap) continue;

      const sourceProduct = normalizeProductFamily(row.productModel);
      if (sourceProduct === 'F5S') {
        row.product = 'F5S';
      } else if (sourceProduct === 'F5SP') {
        row.product = 'F5SP';
        if (!row.sku || isF5SProSourceValue(row.sku)) {
          row.sku = 'F5SP';
        }
      }
    }
  }

  private async initializeFromDatabase() {
    const pointerRows = await this.db!.select({
      settingValue: systemSettings.settingValue,
    })
      .from(systemSettings)
      .where(eq(systemSettings.settingKey, this.databasePointerKey))
      .limit(1);
    const pointer = pointerRows[0]?.settingValue as SnapshotPointer | undefined;

    if (pointer?.version && Number.isInteger(pointer.chunkCount)) {
      try {
        await this.loadChunkedSnapshot(
          pointer.version,
          pointer.chunkCount!,
          pointer.chunkKeyPrefix,
          pointer.encoding ?? 'raw',
          pointer.checksum,
          pointer.recordCount,
        );
      } catch (error) {
        this.logger.error(
          `Current cloud snapshot ${pointer.version} could not be loaded: ${String(error)}`,
        );
        const recovered = await this.loadLegacySlotFallback(pointer.slot);
        if (!recovered) throw error;
        this.logger.warn(
          `Recovered quality data from legacy snapshot ${recovered.version}`,
        );
      }
      await this.loadMetadata();
      await this.loadWeeklySalesOverlay();
      await this.loadAfterSalesOverlay();
      await this.loadAfterSalesSyncState();
      await this.loadIssueProgressOverlay();
      await this.loadImprovementReportState();
      await this.loadImprovementHistory();
      return;
    }

    const legacyRows = await this.db!.select({
      settingValue: systemSettings.settingValue,
    })
      .from(systemSettings)
      .where(eq(systemSettings.settingKey, this.legacyDatabaseSettingKey))
      .limit(1);
    if (legacyRows[0]?.settingValue) {
      this.hydrate(
        legacyRows[0].settingValue as Partial<QualityStoreData>,
        false,
      );
      await this.loadMetadata();
      await this.loadWeeklySalesOverlay();
      await this.loadAfterSalesOverlay();
      await this.loadAfterSalesSyncState();
      await this.loadIssueProgressOverlay();
      await this.loadImprovementReportState();
      await this.loadImprovementHistory();
      return;
    }

    this.data = this.createEmptyProductionStore();
    await this.loadMetadata();
    await this.loadWeeklySalesOverlay();
    await this.loadAfterSalesOverlay();
    await this.loadAfterSalesSyncState();
    await this.loadIssueProgressOverlay();
    await this.loadImprovementReportState();
    await this.loadImprovementHistory();
    this.logger.error(
      'No cloud quality snapshot is configured. Demo data was not loaded.',
    );
  }

  private async loadChunkedSnapshot(
    version: string,
    chunkCount: number,
    configuredPrefix?: string,
    encoding: 'raw' | 'gzip-base64' = 'raw',
    expectedChecksum?: string,
    expectedRecordCount?: number,
  ) {
    const prefix = configuredPrefix ?? `quality_store_chunk_${version}_`;
    const rows = await this.db!.select({
      settingKey: systemSettings.settingKey,
      settingValue: systemSettings.settingValue,
    })
      .from(systemSettings)
      .where(like(systemSettings.settingKey, `${prefix}%`));
    const chunks = rows
      .filter((row) => row.settingKey.startsWith(prefix))
      .map((row) => row.settingValue as SnapshotChunk)
      .filter((chunk) => !chunk.version || chunk.version === version)
      .sort((left, right) => Number(left.index) - Number(right.index));

    if (
      chunks.length !== chunkCount ||
      chunks.some(
        (chunk, index) =>
          chunk.index !== index + 1 ||
          (chunk.count != null && chunk.count !== chunkCount) ||
          typeof chunk.chunk !== 'string',
      )
    ) {
      throw new Error(
        `Cloud snapshot ${version} is incomplete: expected ${chunkCount} chunks, received ${chunks.length}`,
      );
    }

    await this.hydrateChunks(
      version,
      chunks,
      encoding,
      expectedChecksum,
      expectedRecordCount,
    );
  }

  private async loadLegacySlotFallback(failedSlot?: 'a' | 'b') {
    const slots: Array<'a' | 'b'> =
      failedSlot === 'a'
        ? ['b', 'a']
        : failedSlot === 'b'
          ? ['a', 'b']
          : ['b', 'a'];
    for (const slot of slots) {
      const prefix = this.legacySlotChunkKeyPrefix(slot);
      const rows = await this.db!.select({
        settingKey: systemSettings.settingKey,
        settingValue: systemSettings.settingValue,
      })
        .from(systemSettings)
        .where(like(systemSettings.settingKey, `${prefix}%`));
      const snapshot = findNewestCompleteSnapshot(rows, prefix);
      if (!snapshot) continue;
      try {
        await this.hydrateChunks(snapshot.version, snapshot.chunks, 'gzip-base64');
        return { version: snapshot.version, slot };
      } catch (error) {
        this.logger.error(
          `Legacy cloud snapshot ${snapshot.version} could not be loaded: ${String(error)}`,
        );
      }
    }
    return null;
  }

  private async hydrateChunks(
    version: string,
    chunks: SnapshotChunk[],
    encoding: 'raw' | 'gzip-base64',
    expectedChecksum?: string,
    expectedRecordCount?: number,
  ) {
    const parsed = await readSnapshot<Partial<QualityStoreData>>(
      chunks.map((chunk) => chunk.chunk!), encoding === 'gzip-base64', expectedChecksum,
    );
    if (
      expectedRecordCount != null &&
      parsed.records?.length !== expectedRecordCount
    ) {
      throw new Error(
        `Cloud snapshot ${version} failed record-count validation`,
      );
    }
    this.hydrate(parsed, false);
    this.baseSnapshotVersion = version;
  }

  private async initializeFromFile() {
    try {
      const raw = await fs.readFile(this.filePath, 'utf8');
      this.hydrate(JSON.parse(raw) as Partial<QualityStoreData>, true);
      await this.persist();
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        this.logger.warn(
          `Local quality data could not be read: ${String(error)}`,
        );
      }
      this.data = createSeedStore(true);
      await this.persist();
    }
  }

  private hydrate(
    persisted: Partial<QualityStoreData>,
    allowDemoDefaults: boolean,
  ) {
    const defaults = allowDemoDefaults
      ? createSeedStore()
      : this.createEmptyProductionStore();
    const persistedMappings = Array.isArray(persisted.productMappings)
      ? persisted.productMappings
      : [];
    const mappingKeys = new Set(
      persistedMappings.map(
        (mapping) => `${mapping.aliasType}\u0000${mapping.aliasValue}`,
      ),
    );
    const productMappings = [
      ...persistedMappings,
      ...defaults.productMappings.filter((mapping) => {
        const key = `${mapping.aliasType}\u0000${mapping.aliasValue}`;
        if (mappingKeys.has(key)) return false;
        mappingKeys.add(key);
        return true;
      }),
    ];
    this.data = {
      ...defaults,
      ...persisted,
      records: uniqueAfterSalesRecords(persisted.records ?? defaults.records),
      refurbishmentRecords:
        persisted.refurbishmentRecords ?? defaults.refurbishmentRecords,
      sales: persisted.sales ?? defaults.sales,
      issues: persisted.issues ?? defaults.issues,
      syncJobs: persisted.syncJobs ?? defaults.syncJobs,
      revisions: persisted.revisions ?? defaults.revisions,
      returnRateRecords:
        persisted.returnRateRecords ?? defaults.returnRateRecords,
      returnRateUploadRecords:
        persisted.returnRateUploadRecords ?? defaults.returnRateUploadRecords,
      sampleShipmentRecords:
        persisted.sampleShipmentRecords ?? defaults.sampleShipmentRecords,
      warehouseSales: persisted.warehouseSales ?? defaults.warehouseSales,
      warehouseSubModelSales:
        persisted.warehouseSubModelSales ?? defaults.warehouseSubModelSales,
      warehouseSalesSyncedAt:
        persisted.warehouseSalesSyncedAt ?? defaults.warehouseSalesSyncedAt,
      weeklyImprovementReports:
        persisted.weeklyImprovementReports ?? defaults.weeklyImprovementReports,
      salesBreakdown: persisted.salesBreakdown ?? defaults.salesBreakdown,
      productMappings: structuredClone(productMappings),
      issueMappings: structuredClone(
        persisted.issueMappings ?? defaults.issueMappings,
      ),
      storageMode:
        process.env.MIAODA_STANDALONE === '1'
          ? 'local-file'
          : this.db
            ? 'database'
            : (persisted.storageMode ?? defaults.storageMode),
      sources: [
        ...(persisted.sources ?? defaults.sources),
        ...defaults.sources.filter(
          (source) =>
            !(persisted.sources ?? []).some(
              (persistedSource) => persistedSource.id === source.id,
            ),
        ),
      ],
    };
    this.normalizeAfterSalesSources();
    this.normalizeSalesBreakdown();
  }

  private normalizeAfterSalesSources() {
    const obsolete = new Set(['cooler-summary-base', 'keyboard-summary-base']);
    this.data.sources = this.data.sources.filter((source) => !obsolete.has(source.id))
      .map((source) => isAfterSalesSourceId(source.id) ? {
        ...source,
        name: AFTER_SALES_SOURCE_NAMES[source.id],
        records: this.data.records.filter((row) => afterSalesSourceId(row) === source.id).length,
      } : source);
  }

  private normalizeSalesBreakdown() {
    Object.entries(this.data.sales).forEach(([week, productSales]) => {
      this.data.salesBreakdown[week] ??= {};
      Object.entries(productSales).forEach(([product, salesQuantity]) => {
        const breakdown = this.data.salesBreakdown[week][product];
        if (
          salesQuantity != null &&
          (!breakdown ||
            (breakdown.selfOperatedQuantity == null &&
              breakdown.popQuantity == null))
        ) {
          this.data.salesBreakdown[week][product] = {
            selfOperatedQuantity: salesQuantity,
            popQuantity: 0,
          };
          return;
        }
        if (breakdown) {
          const hasBreakdown =
            breakdown.selfOperatedQuantity != null ||
            breakdown.popQuantity != null;
          if (hasBreakdown) {
            this.data.sales[week][product] =
              (breakdown.selfOperatedQuantity ?? 0) +
              (breakdown.popQuantity ?? 0);
          }
        }
      });
    });
  }

  snapshot(): QualityStoreData {
    return structuredClone(this.data);
  }

  read(): Readonly<QualityStoreData> {
    if (this.initializationStatus !== 'ready') {
      throw new ServiceUnavailableException({
        error_code:
          this.initializationStatus === 'failed'
            ? 'quality_store_initialization_failed'
            : 'quality_store_initializing',
        error_message:
          this.initializationStatus === 'failed'
            ? '售后数据初始化失败，请稍后重试或联系管理员'
            : '售后数据正在初始化，请稍后重试',
      });
    }
    return this.data;
  }

  async mutate(mutator: (draft: QualityStoreData) => void | Promise<void>) {
    return this.enqueueMutation(mutator, true);
  }

  /** Copy only the collections the caller edits; commit after persistence succeeds. */
  async mutateMetadata(
    keys: readonly MetadataKey[],
    mutator: (draft: QualityStoreData) => void | Promise<void>,
  ): Promise<QualityStoreData> {
    await this.waitUntilReady();
    let result: QualityStoreData | undefined;
    const operation = this.mutationQueue.then(async () => {
      const draft = { ...this.data };
      for (const key of keys) Object.assign(draft, { [key]: structuredClone(this.data[key]) });
      // Sync callbacks may also update these small collections.
      draft.sources = structuredClone(this.data.sources);
      draft.syncJobs = structuredClone(this.data.syncJobs);
      await mutator(draft);
      if (this.db && process.env.MIAODA_STANDALONE !== '1') {
        const fields = Object.fromEntries(METADATA_KEYS.map((key) => [key, draft[key]]));
        const settingValue = {
          baseVersion: this.baseSnapshotVersion, fields,
          sources: draft.sources, syncJobs: draft.syncJobs,
          updatedAt: new Date().toISOString(),
        };
        await this.db.insert(systemSettings).values({
          settingKey: this.metadataKey, settingValue, updatedAt: new Date(),
        }).onConflictDoUpdate({
          target: systemSettings.settingKey, set: { settingValue, updatedAt: new Date() },
        });
      } else await this.persistFile(draft);
      this.data = draft;
      result = draft;
    });
    this.mutationQueue = operation.then(() => undefined, () => undefined);
    await operation;
    return result!;
  }


  private async loadImprovementHistory(): Promise<void> {
    if (!this.db || process.env.MIAODA_STANDALONE === '1') return;
    const rows = await this.db.select({ settingValue: systemSettings.settingValue })
      .from(systemSettings).where(eq(systemSettings.settingKey, 'quality_improvement_history')).limit(1);
    const value = rows[0]?.settingValue as { items?: ImprovementHistoryDto[] } | undefined;
    if (Array.isArray(value?.items)) this.data.improvementHistories = value.items;
  }

  async mutateImprovementHistories(
    mutator: (draft: QualityStoreData) => void | Promise<void>,
  ): Promise<void> {
    await this.waitUntilReady();
    let committed: QualityStoreData | undefined;
    const operation = this.mutationQueue.then(async () => {
      if (this.db && process.env.MIAODA_STANDALONE !== '1') {
        await this.db.transaction(async (tx) => {
          await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('quality_improvement_history'))`);
          const rows = await tx.select({ settingValue: systemSettings.settingValue })
            .from(systemSettings).where(eq(systemSettings.settingKey, 'quality_improvement_history')).limit(1);
          const saved = rows[0]?.settingValue as { items?: ImprovementHistoryDto[] } | undefined;
          const draft = { ...this.data,
            improvementHistories: structuredClone(saved?.items ?? this.data.improvementHistories ?? []) };
          await mutator(draft);
          const settingValue = { items: draft.improvementHistories };
          await tx.insert(systemSettings).values({
            settingKey: 'quality_improvement_history', settingValue, updatedAt: new Date(),
          }).onConflictDoUpdate({
            target: systemSettings.settingKey, set: { settingValue, updatedAt: new Date() },
          });
          committed = draft;
        });
      } else {
        const draft = { ...this.data, improvementHistories: structuredClone(this.data.improvementHistories ?? []) };
        await mutator(draft);
        await this.persistFile(draft);
        committed = draft;
      }
      if (committed) this.data = committed;
    });
    this.mutationQueue = operation.then(() => undefined, () => undefined);
    await operation;
  }

  private async loadMetadata(): Promise<void> {
    if (!this.db || process.env.MIAODA_STANDALONE === '1') return;
    const rows = await this.db.select({ settingValue: systemSettings.settingValue })
      .from(systemSettings).where(eq(systemSettings.settingKey, this.metadataKey)).limit(1);
    const value = rows[0]?.settingValue as {
      baseVersion?: string; fields?: Partial<QualityStoreData>;
      sources?: SourceConfigDto[]; syncJobs?: QualityStoreData['syncJobs']; updatedAt?: string;
    } | undefined;
    if (!value?.fields || value.baseVersion !== this.baseSnapshotVersion) return;
    for (const key of METADATA_KEYS) {
      if (Object.hasOwn(value.fields, key)) Object.assign(this.data, { [key]: value.fields[key] });
    }
    if (value.sources) this.data.sources = value.sources;
    if (value.syncJobs) this.data.syncJobs = value.syncJobs;
    this.metadataUpdatedAt = value.updatedAt ?? '';
  }

  private async loadSyncState(): Promise<void> {
    if (!this.db || process.env.MIAODA_STANDALONE === '1') return;
    const rows = await this.db.select({ settingValue: systemSettings.settingValue })
      .from(systemSettings).where(eq(systemSettings.settingKey, this.syncStateKey)).limit(1);
    const value = rows[0]?.settingValue as (Partial<QualityStoreData> & {
      updatedAt?: string; baseVersion?: string;
    }) | undefined;
    if (!value || value.baseVersion !== this.baseSnapshotVersion) return;
    if ((value.updatedAt ?? '') > this.metadataUpdatedAt) this.data.sources = this.data.sources.map((source) =>
      isAfterSalesSourceId(source.id) ? source
        : value.sources?.find((saved) => saved.id === source.id) ?? source);
    const jobs = new Map([...this.data.syncJobs, ...(value.syncJobs ?? [])].map((job) => [job.id, job]));
    this.data.syncJobs = [...jobs.values()].sort((left, right) =>
      (right.finishedAt ?? right.startedAt).localeCompare(left.finishedAt ?? left.startedAt)).slice(0, 10);
    for (const key of ['warehouseSales', 'warehouseSubModelSales', 'warehouseSalesSyncedAt'] as const) {
      if (Object.hasOwn(value, key)) Object.assign(this.data, { [key]: value[key] });
    }
  }

  async mutateIssueProgress(
    mutator: (draft: QualityStoreData) => void | Promise<void>,
  ): Promise<TopIssueDto[]> {
    await this.waitUntilReady();
    let result: TopIssueDto[] | undefined;
    const operation = this.mutationQueue.then(async () => {
      const draft: QualityStoreData = {
        ...this.data,
        issues: structuredClone(this.data.issues),
      };
      await mutator(draft);
      if (this.db && process.env.MIAODA_STANDALONE !== '1') {
        const previousById = new Map(
          this.data.issues.map((issue) => [issue.id, issue]),
        );
        const changed = draft.issues.filter(
          (issue) =>
            JSON.stringify(issue) !==
            JSON.stringify(previousById.get(issue.id)),
        );
        const overrides = [...this.issueProgressOverrides];
        for (const issue of changed) {
          const index = overrides.findIndex(
            (item) =>
              item.week === issue.week &&
              item.product === issue.product &&
              item.issue === issue.issue,
          );
          if (index >= 0) overrides[index] = issue;
          else overrides.push(issue);
        }
        await this.persistIssuesToDatabase(overrides);
        this.issueProgressOverrides = overrides;
      } else {
        this.data = draft;
        await this.persist();
      }
      this.data = draft;
      result = draft.issues;
    });
    this.mutationQueue = operation.then(
      () => undefined,
      () => undefined,
    );
    await operation;
    if (!result) throw new Error('改善进展提交完成但未生成最新记录');
    return result;
  }

  /** Report autosave must not clone and rewrite the large after-sales snapshot. */
  async mutateImprovementReports(
    mutator: (draft: QualityStoreData) => void | Promise<void>,
  ): Promise<QualityStoreData> {
    await this.waitUntilReady();
    let result: QualityStoreData | undefined;
    const operation = this.mutationQueue.then(async () => {
      const draft: QualityStoreData = { ...this.data,
        weeklyImprovementReports: structuredClone(this.data.weeklyImprovementReports),
        weeklyImprovementRuns: structuredClone(this.data.weeklyImprovementRuns ?? []) };
      await mutator(draft);
      if (this.db && process.env.MIAODA_STANDALONE !== '1') {
        const settingValue = { reports: draft.weeklyImprovementReports, runs: draft.weeklyImprovementRuns };
        await this.db.insert(systemSettings).values({ settingKey: 'quality_store_improvement_reports', settingValue, updatedAt: new Date() })
          .onConflictDoUpdate({ target: systemSettings.settingKey, set: { settingValue, updatedAt: new Date() } });
      } else {
        await this.persistFile(draft);
      }
      this.data = draft;
      result = draft;
    });
    this.mutationQueue = operation.then(() => undefined, () => undefined);
    await operation;
    if (!result) throw new Error('改善报告状态保存失败');
    return result;
  }

  private async loadImprovementReportState(): Promise<void> {
    if (!this.db) return;
    const rows = await this.db.select({ settingValue: systemSettings.settingValue }).from(systemSettings)
      .where(eq(systemSettings.settingKey, 'quality_store_improvement_reports')).limit(1);
    const value = rows[0]?.settingValue as { reports?: WeeklyImprovementReportDto[]; runs?: WeeklyImprovementRunDto[] } | undefined;
    if (Array.isArray(value?.reports)) this.data.weeklyImprovementReports = value.reports;
    if (Array.isArray(value?.runs)) this.data.weeklyImprovementRuns = value.runs;
  }

  async mutateTransient(
    mutator: (draft: QualityStoreData) => void | Promise<void>,
  ) {
    return this.enqueueMutation(
      mutator,
      !(this.db && process.env.MIAODA_STANDALONE !== '1'),
    );
  }

  async mutateSyncState(
    mutator: (draft: QualityStoreData) => void | Promise<void>,
  ): Promise<void> {
    await this.waitUntilReady();
    const operation = this.mutationQueue.then(async () => {
      // Sync status updates must not clone the large after-sales collection.
      // Copy only the small structures that a sync operation is allowed to edit.
      const draft: QualityStoreData = {
        ...this.data,
        sources: structuredClone(this.data.sources),
        syncJobs: structuredClone(this.data.syncJobs),
        warehouseSales: structuredClone(this.data.warehouseSales),
        warehouseSubModelSales: structuredClone(
          this.data.warehouseSubModelSales,
        ),
      };
      await mutator(draft);
      if (this.db && process.env.MIAODA_STANDALONE !== '1') {
        const settingValue = {
          sources: draft.sources, syncJobs: draft.syncJobs,
          warehouseSales: draft.warehouseSales,
          warehouseSubModelSales: draft.warehouseSubModelSales,
          warehouseSalesSyncedAt: draft.warehouseSalesSyncedAt,
          updatedAt: new Date().toISOString(),
          baseVersion: this.baseSnapshotVersion,
        };
        await this.db.insert(systemSettings).values({
          settingKey: this.syncStateKey, settingValue, updatedAt: new Date(),
        }).onConflictDoUpdate({
          target: systemSettings.settingKey, set: { settingValue, updatedAt: new Date() },
        });
      } else await this.persistFile(draft);
      this.data = draft;
    });
    this.mutationQueue = operation.then(
      () => undefined,
      () => undefined,
    );
    await operation;
  }

  async replaceAfterSalesRecords(
    records: AfterSalesRecordDto[],
    mutator: (draft: QualityStoreData) => void | Promise<void>,
    scope: AfterSalesReplacementScope,
  ): Promise<void> {
    await this.waitUntilReady();
    const operation = this.mutationQueue.then(async () => {
      // Replacing the largest collection must not structuredClone the old
      // ~77k rows first. Only the small collections touched by sync status
      // are copied; the new records array becomes the next snapshot directly.
      const incoming = uniqueAfterSalesRecords(records);
      const draft: QualityStoreData = {
        ...this.data,
        records: mergeAfterSalesSourceRecords(this.data.records, incoming, scope),
        sources: structuredClone(this.data.sources),
        syncJobs: structuredClone(this.data.syncJobs),
      };
      await mutator(draft);
      if (this.db && process.env.MIAODA_STANDALONE !== '1') {
        const previousScopes = this.afterSalesOverlay
          ? overlayScopes(this.afterSalesOverlay) : [];
        const previousScope = previousScopes.find((item) => item.sourceId === scope.sourceId);
        const combinedScope: AfterSalesReplacementScope = {
          sourceId: scope.sourceId,
          weeks: !scope.weeks || (previousScope && !previousScope.weeks)
            ? undefined
            : [...new Set([...(previousScope?.weeks ?? []), ...scope.weeks])].sort(),
        };
        const nextOverlay: AfterSalesOverlay = {
          scopes: [combinedScope],
          records: mergeAfterSalesSourceRecords(
            this.afterSalesOverlay?.records.filter((row) => afterSalesSourceId(row) === scope.sourceId) ?? [],
            incoming, scope,
          ),
          source: draft.sources.find((source) => source.id === scope.sourceId),
          syncJobs: draft.syncJobs.filter((job) => job.sourceId === scope.sourceId),
        };
        await this.persistAfterSalesOverlay(nextOverlay, this.sourceOverlayKey(scope.sourceId));
        this.afterSalesOverlay = {
          scopes: [...previousScopes.filter((item) => item.sourceId !== scope.sourceId), combinedScope],
          records: [
            ...(this.afterSalesOverlay?.records.filter((row) => afterSalesSourceId(row) !== scope.sourceId) ?? []),
            ...nextOverlay.records,
          ],
        };
      } else {
        this.data = draft;
        await this.persist();
      }
      this.data = draft;
    });
    this.mutationQueue = operation.then(
      () => undefined,
      () => undefined,
    );
    await operation;
  }

  async mutateAfterSalesSyncState(
    mutator: (draft: QualityStoreData) => void | Promise<void>,
  ): Promise<void> {
    await this.waitUntilReady();
    const operation = this.mutationQueue.then(async () => {
      const draft: QualityStoreData = {
        ...this.data,
        sources: structuredClone(this.data.sources),
        syncJobs: structuredClone(this.data.syncJobs),
      };
      await mutator(draft);
      if (this.db && process.env.MIAODA_STANDALONE !== '1') {
        for (const source of draft.sources.filter((item) => isAfterSalesSourceId(item.id))) {
          const before = this.data.sources.find((item) => item.id === source.id);
          const jobs = draft.syncJobs.filter((job) => job.sourceId === source.id);
          if (JSON.stringify(source) === JSON.stringify(before) &&
            JSON.stringify(jobs) === JSON.stringify(this.data.syncJobs.filter((job) => job.sourceId === source.id))) continue;
          const settingValue = { source, syncJobs: jobs, version: `${Date.now()}-${Math.random()}` };
          await this.db
          .insert(systemSettings)
          .values({
            settingKey: this.sourceStateKey(source.id),
            settingValue,
            updatedAt: new Date(),
          })
          .onConflictDoUpdate({
            target: systemSettings.settingKey,
            set: { settingValue, updatedAt: new Date() },
          });
          this.sourceStateVersions.set(source.id, settingValue.version);
        }
      } else {
        this.data = draft;
        await this.persist();
      }
      this.data = draft;
    });
    this.mutationQueue = operation.then(
      () => undefined,
      () => undefined,
    );
    await operation;
  }

  async replaceReturnRateRecords(
    returnRateRecords: ReturnRateRecordDto[],
    mutator: (draft: QualityStoreData) => void | Promise<void>,
  ): Promise<void> {
    await this.waitUntilReady();
    await this.mutateMetadata([], async (draft) => {
      draft.returnRateRecords = returnRateRecords;
      await mutator(draft);
    });
  }

  async replaceReturnRateUploadPeriod(
    week: string,
    periodDays: ReturnRatePeriodDays,
    records: ReturnRateUploadRecordDto[],
  ): Promise<number> {
    await this.waitUntilReady();
    let replacedRows = 0;
    await this.mutateMetadata([], (draft) => {
      const retainedRecords = draft.returnRateUploadRecords.filter(
        (row: ReturnRateUploadRecordDto) => {
          const shouldReplace =
            row.week === week && row.periodDays === periodDays;
          if (shouldReplace) replacedRows += 1;
          return !shouldReplace;
        },
      );
      draft.returnRateUploadRecords = [...retainedRecords, ...records];
    });
    return replacedRows;
  }

  async replaceRefurbishmentRecords(
    refurbishmentRecords: RefurbishmentRecordDto[],
    mutator: (draft: QualityStoreData) => void | Promise<void>,
  ): Promise<void> {
    await this.waitUntilReady();
    await this.mutateMetadata([], async (draft) => {
      draft.refurbishmentRecords = refurbishmentRecords;
      await mutator(draft);
    });
  }

  private async enqueueMutation(
    mutator: (draft: QualityStoreData) => void | Promise<void>,
    shouldPersist: boolean,
  ) {
    await this.waitUntilReady();
    let result: QualityStoreData | undefined;
    const operation = this.mutationQueue.then(async () => {
      const draft = this.snapshot();
      await mutator(draft);
      this.data = draft;
      if (shouldPersist) await this.persist();
      // Callers only inspect the fields they just edited. A second full clone
      // needlessly doubled retained data after a successful commit.
      result = draft;
    });
    this.mutationQueue = operation.then(
      () => undefined,
      () => undefined,
    );
    await operation;
    if (!result) {
      throw new Error('品质数据提交完成但未生成最新快照');
    }
    return result;
  }

  private async waitUntilReady() {
    await this.initializationPromise;
    if (this.initializationStatus !== 'ready') {
      throw new ServiceUnavailableException({
        error_code: 'quality_store_initialization_failed',
        error_message: '售后数据初始化失败，请联系管理员检查云端快照',
      });
    }
  }

  async saveWeeklySales(week: string, items: WeeklySalesStoreItem[]) {
    await this.waitUntilReady();
    if (this.db && process.env.MIAODA_STANDALONE !== '1') {
      const revisions: Record<string, number> = {};
      for (const item of items) {
        const note = JSON.stringify({
          selfOperatedQuantity: item.selfOperatedQuantity,
          selfOperatedBySubModel: item.selfOperatedBySubModel,
          popQuantity: item.popQuantity,
          popBySubModel: item.popBySubModel,
          note: item.note ?? null,
        });
        const [saved] = await this.db
          .insert(weeklySales)
          .values({
            id: `${week}:${item.productId}:__product__`,
            yearWeek: week,
            productId: item.productId,
            skuKey: '__product__',
            salesQuantity: item.salesQuantity,
            note,
            revision: 1,
            updatedAt: new Date(),
          })
          .onConflictDoUpdate({
            target: [
              weeklySales.yearWeek,
              weeklySales.productId,
              weeklySales.skuKey,
            ],
            set: {
              salesQuantity: item.salesQuantity,
              note,
              revision: sql`${weeklySales.revision} + 1`,
              updatedAt: new Date(),
            },
          })
          .returning({ revision: weeklySales.revision });
        revisions[item.productId] = saved?.revision ?? 1;
      }
      this.applyWeeklySalesItems(week, items, revisions);
      return;
    }

    await this.mutate((draft) => {
      this.applyWeeklySalesItems(week, items, undefined, draft);
    });
  }

  async replaceProductMappings(items: ProductMappingDto[]) {
    return this.mutate((draft) => {
      draft.productMappings = structuredClone(items);
    });
  }

  /**
   * Move historical product-keyed data when a mapping is intentionally
   * renamed.  Snapshot data and the normalized weekly-sales table must move
   * together; otherwise the next store restart would overlay the old key
   * back into memory.
   */
  async migrateProductId(fromProductId: string, toProductId: string) {
    if (!fromProductId || !toProductId || fromProductId === toProductId) return;
    if (this.db && process.env.MIAODA_STANDALONE !== '1') {
      const rows = await this.db
        .select()
        .from(weeklySales)
        .where(eq(weeklySales.productId, fromProductId));
      const targetRows = await this.db
        .select()
        .from(weeklySales)
        .where(eq(weeklySales.productId, toProductId));
      const targetByKey = new Map(
        targetRows.map((row) => [`${row.yearWeek}\u0000${row.skuKey}`, row]),
      );
      for (const row of rows) {
        const target = targetByKey.get(`${row.yearWeek}\u0000${row.skuKey}`);
        if (target) {
          const mergedSales =
            row.salesQuantity == null || target.salesQuantity == null
              ? (row.salesQuantity ?? target.salesQuantity)
              : row.salesQuantity + target.salesQuantity;
          await this.db
            .update(weeklySales)
            .set({
              salesQuantity: mergedSales,
              revision: sql`${weeklySales.revision} + 1`,
              updatedAt: new Date(),
            })
            .where(eq(weeklySales.id, target.id));
          await this.db.delete(weeklySales).where(eq(weeklySales.id, row.id));
          continue;
        }
        await this.db
          .update(weeklySales)
          .set({ productId: toProductId, updatedAt: new Date() })
          .where(eq(weeklySales.id, row.id));
      }
    }
    await this.mutate((draft) => {
      draft.records.forEach((row) => {
        if (row.product === fromProductId) row.product = toProductId;
      });
      draft.issues.forEach((issue) => {
        if (issue.product === fromProductId) issue.product = toProductId;
      });
      Object.values(draft.sales).forEach((productSales) => {
        const source = productSales[fromProductId];
        if (source === undefined) return;
        const target = productSales[toProductId];
        productSales[toProductId] =
          source == null || target == null
            ? (source ?? target)
            : source + target;
        delete productSales[fromProductId];
      });
      Object.values(draft.salesBreakdown).forEach((productSales) => {
        const source = productSales[fromProductId];
        if (!source) return;
        const target = productSales[toProductId];
        if (!target) {
          productSales[toProductId] = source;
        } else {
          productSales[toProductId] = {
            selfOperatedQuantity:
              source.selfOperatedQuantity == null ||
              target.selfOperatedQuantity == null
                ? (source.selfOperatedQuantity ?? target.selfOperatedQuantity)
                : source.selfOperatedQuantity + target.selfOperatedQuantity,
            selfOperatedBySubModel: Object.entries({
              ...(target.selfOperatedBySubModel ?? {}),
              ...(source.selfOperatedBySubModel ?? {}),
            }).reduce<Record<string, number>>(
              (result, [subModel, quantity]) => {
                result[subModel] =
                  (target.selfOperatedBySubModel?.[subModel] ?? 0) +
                  (source.selfOperatedBySubModel?.[subModel] ?? 0);
                return result;
              },
              {},
            ),
            popQuantity:
              source.popQuantity == null || target.popQuantity == null
                ? (source.popQuantity ?? target.popQuantity)
                : source.popQuantity + target.popQuantity,
            popBySubModel: Object.entries({
              ...(target.popBySubModel ?? {}),
              ...(source.popBySubModel ?? {}),
            }).reduce<Record<string, number>>((result, [subModel]) => {
              result[subModel] =
                (target.popBySubModel?.[subModel] ?? 0) +
                (source.popBySubModel?.[subModel] ?? 0);
              return result;
            }, {}),
          };
        }
        delete productSales[fromProductId];
      });
      Object.values(draft.revisions).forEach((productRevisions) => {
        const source = productRevisions[fromProductId];
        if (source === undefined) return;
        productRevisions[toProductId] = Math.max(
          source,
          productRevisions[toProductId] ?? 0,
        );
        delete productRevisions[fromProductId];
      });
    });
  }

  private async loadWeeklySalesOverlay() {
    if (!this.db) return;
    const rows = await this.db
      .select({
        yearWeek: weeklySales.yearWeek,
        productId: weeklySales.productId,
        salesQuantity: weeklySales.salesQuantity,
        note: weeklySales.note,
        revision: weeklySales.revision,
      })
      .from(weeklySales)
      .where(eq(weeklySales.skuKey, '__product__'));

    for (const row of rows) {
      let breakdown: {
        selfOperatedQuantity?: number | null;
        selfOperatedBySubModel?: Record<string, number>;
        popQuantity?: number | null;
        popBySubModel?: Record<string, number>;
      } = {};
      if (row.note) {
        try {
          breakdown = JSON.parse(row.note) as typeof breakdown;
        } catch (error) {
          this.logger.warn(
            `Weekly sales breakdown could not be parsed for ${row.yearWeek}/${row.productId}: ${String(error)}`,
          );
        }
      }
      const selfOperatedQuantity =
        breakdown.selfOperatedQuantity === undefined
          ? row.salesQuantity
          : breakdown.selfOperatedQuantity;
      const popQuantity =
        breakdown.popQuantity === undefined
          ? row.salesQuantity == null
            ? null
            : 0
          : breakdown.popQuantity;
      this.applyWeeklySalesItems(
        row.yearWeek,
        [
          {
            productId: row.productId,
            salesQuantity: row.salesQuantity,
            selfOperatedQuantity,
            selfOperatedBySubModel: breakdown.selfOperatedBySubModel,
            popQuantity,
            popBySubModel: breakdown.popBySubModel,
          },
        ],
        { [row.productId]: row.revision },
      );
    }
  }

  private applyWeeklySalesItems(
    week: string,
    items: WeeklySalesStoreItem[],
    revisions?: Record<string, number>,
    target: QualityStoreData = this.data,
  ) {
    target.sales[week] ??= {};
    target.revisions[week] ??= {};
    target.salesBreakdown[week] ??= {};
    for (const item of items) {
      target.sales[week][item.productId] = item.salesQuantity;
      target.salesBreakdown[week][item.productId] = {
        selfOperatedQuantity: item.selfOperatedQuantity,
        selfOperatedBySubModel: item.selfOperatedBySubModel,
        popQuantity: item.popQuantity,
        popBySubModel: item.popBySubModel,
      };
      target.revisions[week][item.productId] =
        revisions?.[item.productId] ??
        (target.revisions[week][item.productId] ?? 0) + 1;
    }
  }

  private async persist() {
    if (this.db && process.env.MIAODA_STANDALONE !== '1') {
      await this.persistToDatabase();
      return;
    }
    await this.persistFile(this.data);
  }

  private async persistFile(data: QualityStoreData) {
    await fs.mkdir(dirname(this.filePath), { recursive: true });
    const tempPath = `${this.filePath}.tmp`;
    await pipeline(Readable.from(jsonChunks(data)), createWriteStream(tempPath));
    await fs.rename(tempPath, this.filePath);
  }

  private async persistToDatabase() {
    const version = `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    const chunkKeyPrefix = this.versionChunkKeyPrefix(version);
    const { checksum, chunkCount } = await this.writeSnapshotChunks(
      { ...this.data, storageMode: 'database' }, version, chunkKeyPrefix,
    );

    const settingValue = {
      version,
      chunkCount,
      chunkKeyPrefix,
      encoding: 'gzip-base64' as const,
      checksum,
      recordCount: this.data.records.length,
      updatedAt: new Date().toISOString(),
    };
    await this.db!.insert(systemSettings)
      .values({
        settingKey: this.databasePointerKey,
        settingValue,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: systemSettings.settingKey,
        set: { settingValue, updatedAt: new Date() },
      });
    this.data.storageMode = 'database';
    this.baseSnapshotVersion = version;
  }

  private async writeSnapshotChunks(
    value: Record<string, unknown>, version: string, prefix: string,
  ) {
    return writeCompressedSnapshot(value, this.databaseChunkSize, async (chunk, index) => {
      // Total count lives in the pointer, published only after every chunk succeeds.
      const settingValue: SnapshotChunk = { version, index, chunk };
      await this.db!.insert(systemSettings).values({
        settingKey: `${prefix}${String(index).padStart(4, '0')}`,
        settingValue, updatedAt: new Date(),
      }).onConflictDoUpdate({
        target: systemSettings.settingKey, set: { settingValue, updatedAt: new Date() },
      });
    });
  }

  private async persistAfterSalesOverlay(
    overlay: AfterSalesOverlay,
    pointerKey = this.afterSalesOverlayPointerKey,
  ): Promise<void> {
    const version = `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    const prefix = `quality_store_after_sales_${version}_`;
    const { checksum, chunkCount } = await this.writeSnapshotChunks(
      {
        scopes: overlayScopes(overlay),
        records: overlay.records,
        source: overlay.source,
        syncJobs: overlay.syncJobs,
      }, version, prefix,
    );
    const settingValue = { version, chunkCount, prefix, checksum };
    await this.db!.insert(systemSettings)
      .values({
        settingKey: pointerKey,
        settingValue,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: systemSettings.settingKey,
        set: { settingValue, updatedAt: new Date() },
      });
    this.sourceOverlayVersions.set(pointerKey, version);
  }

  private async loadAfterSalesOverlay(pointerKey = this.afterSalesOverlayPointerKey): Promise<void> {
    if (!this.db) return;
    const pointerRows = await this.db
      .select({ settingValue: systemSettings.settingValue })
      .from(systemSettings)
      .where(eq(systemSettings.settingKey, pointerKey))
      .limit(1);
    const pointer = pointerRows[0]?.settingValue as
      | {
          version?: string;
          chunkCount?: number;
          prefix?: string;
          checksum?: string;
        }
      | undefined;
    if (!pointer?.version || !pointer.prefix || !pointer.chunkCount) return;
    if (this.sourceOverlayVersions.get(pointerKey) === pointer.version) return;
    const rows = await this.db
      .select({
        settingKey: systemSettings.settingKey,
        settingValue: systemSettings.settingValue,
      })
      .from(systemSettings)
      .where(like(systemSettings.settingKey, `${pointer.prefix}%`));
    const chunks = rows
      .filter((row) => row.settingKey.startsWith(pointer.prefix!))
      .map((row) => row.settingValue as SnapshotChunk)
      .sort((left, right) => Number(left.index) - Number(right.index));
    if (
      chunks.length !== pointer.chunkCount ||
      chunks.some(
        (chunk, index) =>
          chunk.version !== pointer.version ||
          chunk.index !== index + 1 ||
          (chunk.count != null && chunk.count !== pointer.chunkCount) ||
          typeof chunk.chunk !== 'string',
      )
    )
      throw new Error('售后同步增量数据不完整');
    const overlay = await readSnapshot<AfterSalesOverlay>(
      chunks.map((chunk) => chunk.chunk!), true, pointer.checksum,
    );
    if ((!overlay.latestWeek && !Array.isArray(overlay.scopes)) || !Array.isArray(overlay.records)) {
      throw new Error('售后同步增量数据格式错误');
    }
    const scopes = overlayScopes(overlay);
    const previousScopes = this.afterSalesOverlay ? overlayScopes(this.afterSalesOverlay) : [];
    this.afterSalesOverlay = {
      scopes: [...previousScopes.filter((previous) => !scopes.some((scope) => scope.sourceId === previous.sourceId)), ...scopes],
      records: [
        ...(this.afterSalesOverlay?.records.filter((row) => !scopes.some((scope) => inAfterSalesScope(row, scope))) ?? []),
        ...overlay.records,
      ],
    };
    const incomingIds = new Map(scopes.map((scope) => [scope.sourceId, new Set(
      overlay.records.filter((row) => afterSalesSourceId(row) === scope.sourceId)
        .map((row) => row.id),
    )]));
    this.data.records = uniqueAfterSalesRecords([
      ...this.data.records.filter(
        (row) => !scopes.some((scope) => inAfterSalesScope(row, scope)) &&
          !incomingIds.get(afterSalesSourceId(row)!)?.has(row.id),
      ),
      ...overlay.records,
    ]);
    if (overlay.source) this.mergeSourceState(overlay.source, overlay.syncJobs ?? []);
    this.sourceOverlayVersions.set(pointerKey, pointer.version);
  }

  private sourceOverlayKey(sourceId: string) {
    return `quality_store_after_sales_source_${sourceId}`;
  }

  private sourceStateKey(sourceId: string) {
    return `quality_store_after_sales_state_${sourceId}`;
  }

  private mergeSourceState(source: SourceConfigDto, jobs: QualityStoreData['syncJobs']) {
    this.data.sources = this.data.sources.map((current) =>
      current.id === source.id && (source.lastAttemptAt ?? '') >= (current.lastAttemptAt ?? '')
        ? source : current);
    const merged = new Map([...this.data.syncJobs, ...jobs].map((job) => [job.id, job]));
    this.data.syncJobs = [...merged.values()].sort((left, right) =>
      right.startedAt.localeCompare(left.startedAt)).slice(0, 30);
  }

  private async loadIndependentAfterSalesSources() {
    if (!this.db || process.env.MIAODA_STANDALONE === '1') return;
    for (const sourceId of AFTER_SALES_SOURCE_IDS) {
      await this.loadAfterSalesOverlay(this.sourceOverlayKey(sourceId));
      const rows = await this.db.select({ settingValue: systemSettings.settingValue })
        .from(systemSettings).where(eq(systemSettings.settingKey, this.sourceStateKey(sourceId))).limit(1);
      const value = rows[0]?.settingValue as {
        version?: string; source?: SourceConfigDto; syncJobs?: QualityStoreData['syncJobs'];
      } | undefined;
      if (!value?.version || this.sourceStateVersions.get(sourceId) === value.version) continue;
      if (value.source) this.mergeSourceState(value.source, value.syncJobs ?? []);
      this.sourceStateVersions.set(sourceId, value.version);
    }
    this.normalizeAfterSalesSources();
  }

  /** Read the latest per-source pointers so warm cloud instances agree. */
  async refreshAfterSalesSources(): Promise<void> {
    await this.waitUntilReady();
    if (!this.db || process.env.MIAODA_STANDALONE === '1') return;
    if (this.refreshPromise) return this.refreshPromise;
    const operation = this.mutationQueue.then(async () => {
      await this.loadIndependentAfterSalesSources();
      await this.loadImprovementHistory();
    });
    this.mutationQueue = operation.then(() => undefined, () => undefined);
    this.refreshPromise = operation;
    try { await operation; } finally { this.refreshPromise = undefined; }
  }

  private async loadAfterSalesSyncState(): Promise<void> {
    if (!this.db) return;
    const rows = await this.db
      .select({ settingValue: systemSettings.settingValue })
      .from(systemSettings)
      .where(eq(systemSettings.settingKey, this.afterSalesSyncStateKey))
      .limit(1);
    const value = rows[0]?.settingValue as
      | { source?: SourceConfigDto; sources?: SourceConfigDto[]; syncJobs?: QualityStoreData['syncJobs'] }
      | undefined;
    const savedSources = value?.sources ?? (value?.source ? [value.source] : []);
    if (savedSources.length) {
      this.data.sources = this.data.sources.map((source) =>
        savedSources.find((saved) => saved.id === source.id) ?? source,
      );
    }
    this.normalizeAfterSalesSources();
    if (Array.isArray(value?.syncJobs)) {
      const jobs = new Map([...this.data.syncJobs, ...value.syncJobs].map((job) => [job.id, job]));
      this.data.syncJobs = [...jobs.values()].sort((left, right) =>
        (right.finishedAt ?? right.startedAt).localeCompare(left.finishedAt ?? left.startedAt)).slice(0, 10);
    }
  }

  private async loadIssueProgressOverlay(): Promise<void> {
    if (!this.db) return;
    const rows = await this.db
      .select({ settingValue: systemSettings.settingValue })
      .from(systemSettings)
      .where(
        eq(systemSettings.settingKey, this.issueProgressDatabaseSettingKey),
      )
      .limit(1);
    const value = rows[0]?.settingValue as
      | { issues?: TopIssueDto[] }
      | TopIssueDto[]
      | undefined;
    const issues = Array.isArray(value) ? value : value?.issues;
    if (!Array.isArray(issues)) return;
    this.issueProgressOverrides = structuredClone(issues);
    const currentByKey = new Map(
      this.data.issues.map((issue) => [
        `${issue.week}\u0000${issue.product}\u0000${issue.issue}`,
        issue,
      ]),
    );
    for (const issue of issues) {
      const key = `${issue.week}\u0000${issue.product}\u0000${issue.issue}`;
      const current = currentByKey.get(key);
      if (current) {
        Object.assign(current, {
          status: issue.status,
          nature: issue.nature,
          summary: issue.summary,
          improvementSn: issue.improvementSn,
          note: issue.note,
        });
      } else if (issue.id.startsWith('local-')) {
        const added = structuredClone(issue);
        this.data.issues.push(added);
        currentByKey.set(key, added);
      }
    }
  }

  private async persistIssuesToDatabase(issues: TopIssueDto[]): Promise<void> {
    const settingValue = {
      issues,
      updatedAt: new Date().toISOString(),
    };
    await this.db!.insert(systemSettings)
      .values({
        settingKey: this.issueProgressDatabaseSettingKey,
        settingValue,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: systemSettings.settingKey,
        set: { settingValue, updatedAt: new Date() },
      });
  }

  private legacySlotChunkKeyPrefix(slot: 'a' | 'b') {
    return `quality_store_slot_${slot}_`;
  }

  private versionChunkKeyPrefix(version: string) {
    return `quality_store_version_${version}_`;
  }

  private createEmptyProductionStore(): QualityStoreData {
    const sources: SourceConfigDto[] = sourceSeeds.map(
      (source) => ({
        ...source,
        records: 0,
        lastSync: '尚未完成云端同步',
        status: '异常',
      }),
    );
    return {
      records: [],
      refurbishmentRecords: [],
      returnRateRecords: [],
      returnRateUploadRecords: [],
      sampleShipmentRecords: [],
      warehouseSales: { 抖音: {}, 天猫: {} },
      warehouseSubModelSales: { 抖音: {}, 天猫: {} },
      warehouseSalesSyncedAt: null,
      weeklyImprovementReports: [],
      productMappings: structuredClone(productMappingsSeed),
      issueMappings: [],
      sales: {},
      issues: [],
      sources,
      syncJobs: [],
      storageMode: 'database',
      revisions: {},
      salesBreakdown: {},
    };
  }
}
