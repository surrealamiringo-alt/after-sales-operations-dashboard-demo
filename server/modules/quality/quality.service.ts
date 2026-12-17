import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { randomUUID } from 'crypto';
import * as XLSX from 'xlsx';
import type {
  AfterSalesRecordDto,
  AfterSalesPageDto,
  MonthlyDashboardDto,
  ProductMappingDto,
  ProductMappingListDto,
  ProductMappingPatchRequest,
  ProductMappingSaveRequest,
  ProductMappingUpsertRequest,
  ProductMappingVariantType,
  ProductIssueProgressRequest,
  PostImprovementReturnsDto,
  ProductAnalysisDto,
  QualityFilterOptionsDto,
  QualityBootstrapDto,
  RefurbComparisonDto,
  RefurbComparisonScope,
  RefurbIssueMappingDto,
  RefurbIssueMappingUpsertRequest,
  ReturnHierarchyAnalysisDto,
  ReturnHierarchyCategoryDto,
  ReturnHierarchyNodeDto,
  ReturnHierarchyReasonDto,
  ReturnRateDimension,
  ReturnRateImportRequest,
  ReturnRateImportResultDto,
  ReturnRatePeriodDays,
  ReturnRateSnapshotDto,
  ReturnRateSnapshotRowDto,
  ReturnRateTrendDto,
  ReturnRateUploadRecordDto,
  SalesSourceDto,
  SampleShipmentFilterOptionsDto,
  SampleShipmentPageDto,
  SampleShipmentRecordDto,
  SnRiskAnalysisDto,
  SnRiskLevel,
  SyncJobDto,
  TopIssueTrendDto,
  TopIssueDto,
  WeeklyImprovementBackfillResultDto,
  WeeklyImprovementReportDto,
  WeeklyDashboardDto,
  WeeklySalesDto,
  WeeklySalesPreviewItem,
  WeeklySalesSaveRequest,
  CreateCatalogProductRequest,
  TicketEfficiencyDashboardDto,
  TicketEfficiencyPublishRequest,
  TicketEfficiencyPublishResult,
} from '@shared/api.interface';
import {
  DEFAULT_PRODUCT_MAPPINGS,
  RETURN_RATE_CUTOVER_WEEK,
  RETURN_RATE_DEFAULT_THRESHOLD,
} from '@shared/api.interface';
import {
  PRODUCT_SUBMODEL_RULES,
  canonicalSubModel,
  isExcludedMarketplaceSku,
  catalogSubModelRules,
  configuredSubModelRules,
  indexProductSubModels,
  findCatalogSubModelByKeyword,
  type ProductSubModelRule,
  displayProductName,
  findJdSubModelRule,
  normalizeJdSku,
  normalizeProductFamily,
  normalizeProductVariant,
  subModelRule,
} from '@shared/product-submodels';
import { matchImprovement } from '@shared/improvement-history';
import { QualityStore, type QualityStoreData } from './quality.store';
import { FeishuCliAdapter } from './feishu-cli.adapter';
import { CloudSourceAdapter } from './cloud-source.adapter';
import {
  classifyIssueScope,
  comparableIssueLabel,
  normalizeComparisonIssues,
  normalizeRefurbIssue,
  REFURB_MAPPING_EXAMPLES,
} from './refurb-comparison';
import {
  WarehouseSalesAdapter,
  type WarehousePlatform,
  type WarehouseSalesResult,
} from './warehouse-sales.adapter';
import { buildTicketEfficiencyDashboard } from './ticket-efficiency';
import { isTrackedAfterSales, isTrackedProductWeek, monthlyAllocatedSales, weeksIntersectingMonth, weekMonthWeight } from '@shared/quality-scope';
import { exceedsReturnRateThreshold } from '@shared/return-rate-policy';
import { sourceHealth } from './source-health';
import { sourceSyncException } from './source-sync-error';
import { buildReturnRateSeries } from './return-rate-series';
import {
  AFTER_SALES_SOURCE_IDS,
  afterSalesSourceId,
  isAfterSalesSourceId,
} from '@shared/after-sales-sources';

const WEEK_PATTERN = /^\d{4}-W\d{2}$/;
const HIGH_FREQUENCY_THRESHOLD = 0.015;
const COLLABORATION_VARIANT_PATTERN =
  /EVA|龙珠|明末|明日|影之刃|终末地|绝区零|绫波零/i;
const PRODUCT_MAPPING_ALIAS_TYPES = ['model', 'subModel', 'sku'] as const;
const PRODUCT_MAPPING_VARIANT_TYPES = [
  '标准版',
  '颜色款',
  '其他标准款',
  '联名款',
] as const;
const DEFAULT_RETURN_RATE_PRODUCTS = [
  '八爪鱼6',
  '八爪鱼6Pro',
  '八爪鱼5',
  '黑武士5PRO',
  '冰原狼4',
  '沙漠狐',
  '黑武士5S',
  'F5SPro',
  'FS68',
  'B9',
  'B9X',
  'BS3',
  'BS3 Pro',
];
const HIDDEN_RETURN_RATE_PRODUCTS = new Set(['L1', 'L2', 'LU1', 'LU2']);
const PRIORITY_PRODUCT_IDS = new Map([
  ['GPA6', 0],
  ['GPA6PRO', 1],
]);
const SALES_PLATFORMS = ['京东', '抖音', '天猫', '全部平台'] as const;
type SalesPlatform = (typeof SALES_PLATFORMS)[number];
const RETURN_HIERARCHY_PLATFORMS = ['京东', '抖音', '天猫'] as const;
const WEEKLY_IMPROVEMENT_REPORT_HISTORY_LIMIT = 52;
const RETURN_RATE_PERIODS: ReturnRatePeriodDays[] = [7, 30];
const RETURN_RATE_DIMENSIONS: ReturnRateDimension[] = ['spu', 'sku'];

function normalizeLegacyReturnRateProduct(value: string) {
  return normalizeProductFamily(value) === 'F5SP' ? 'F5SPro' : value;
}

type ScopedSales = {
  values: WeeklySalesDto;
  source: SalesSourceDto;
};

function safeRate(numerator: number, denominator: number | null | undefined) {
  return denominator == null || denominator <= 0
    ? null
    : numerator / denominator;
}

function normalizeMappingValue(value: string) {
  return value
    .normalize('NFKC')
    .trim()
    .replace(/\s+/gu, '')
    .toLocaleUpperCase();
}

function mappingAliasValues(value: string) {
  return value
    .split(/[;；]/u)
    .map((item) => normalizeMappingValue(item))
    .filter(Boolean);
}

/** Only a product token at the start of a JD title may select a model mapping.
 * Compatibility text later in an accessory title must not map that accessory
 * into the controller SPU aggregate. */
function normalizeReturnRateProductTitle(value: string) {
  return normalizeMappingValue(value)
    .replace(/^示例/u, '')
    .replace(/^(?:【[^】]*】|\[[^\]]*\]|\([^)]*\))+?/u, '');
}

function modelMappingMatchesTitle(mapping: ProductMappingDto, productName: string) {
  const title = normalizeReturnRateProductTitle(productName);
  if (!title) return false;
  return mappingAliasValues(mapping.aliasValue).some((alias) =>
    title.startsWith(alias),
  );
}

function findProductMappingForRecord(
  row: Pick<AfterSalesRecordDto, 'sku'> &
    Partial<Pick<AfterSalesRecordDto, 'productModel'>>,
  mappings: ProductMappingDto[],
) {
  const model = row.productModel ?? '';
  const modelProduct = normalizeProductFamily(model);
  const candidates: Array<{
    aliasType: ProductMappingDto['aliasType'];
    value: string;
  }> = [
    { aliasType: 'model', value: model },
    ...(modelProduct === 'F5S' || modelProduct === 'F5SP'
      ? [{ aliasType: 'model' as const, value: modelProduct }]
      : []),
    { aliasType: 'subModel', value: row.sku ?? '' },
    { aliasType: 'sku', value: row.sku ?? '' },
  ];
  return candidates.reduce<ProductMappingDto | undefined>(
    (match, candidate) =>
      match ??
      mappings.find(
        (item) =>
          item.aliasType === candidate.aliasType &&
          mappingAliasValues(item.aliasValue).includes(
            normalizeMappingValue(candidate.value),
          ),
      ),
    undefined,
  );
}

function findSpecificVariantMappingForRecord(
  row: Pick<AfterSalesRecordDto, 'sku'>,
  mappings: ProductMappingDto[],
) {
  const normalizedSku = normalizeMappingValue(row.sku ?? '');
  if (!normalizedSku) return undefined;
  return mappings.find(
    (item) =>
      (item.aliasType === 'sku' || item.aliasType === 'subModel') &&
      mappingAliasValues(item.aliasValue).includes(normalizedSku),
  );
}

export function isStandardAfterSalesRecord(
  row: Pick<AfterSalesRecordDto, 'sku'> &
    Partial<Pick<AfterSalesRecordDto, 'productModel'>>,
  mappings: ProductMappingDto[] = DEFAULT_PRODUCT_MAPPINGS,
) {
  // A concrete SKU/sub-model label is more specific than the product-model
  // mapping and therefore owns the variant classification when configured.
  const specificMapping = findSpecificVariantMappingForRecord(row, mappings);
  if (specificMapping) {
    return specificMapping.enabled && specificMapping.isStandardVariant;
  }

  // Preserve the legacy safety net for yet-unconfigured collaboration
  // variants. This prevents a broad standard product-model mapping from
  // accidentally counting EVA/龙珠/明末/明日 rows as standard editions.
  if (COLLABORATION_VARIANT_PATTERN.test(row.sku ?? '')) return false;

  const modelMapping = mappings.find(
    (item) =>
      item.aliasType === 'model' &&
      mappingAliasValues(item.aliasValue).includes(
        normalizeMappingValue(row.productModel ?? ''),
      ),
  );
  if (modelMapping) {
    return modelMapping.enabled && modelMapping.isStandardVariant;
  }
  return true;
}

function isReturnOrExchange(row: Pick<AfterSalesRecordDto, 'afterSalesType'>) {
  return row.afterSalesType === '退货' || row.afterSalesType === '换货';
}

function recordSubModel(
  row: Pick<AfterSalesRecordDto, 'product' | 'sku'>,
  configured: ProductSubModelRule[],
) {
  const sku = canonicalSubModel(row.product, row.sku, configured);
  if (sku) return sku;
  const variants = configured.filter((rule) => rule.productId === row.product);
  return variants.length === 1 ? variants[0].subModel : '';
}

function isQualityReturnExchange(
  row: Pick<AfterSalesRecordDto, 'afterSalesType' | 'returnCategory' | 'sku'> &
    Partial<Pick<AfterSalesRecordDto, 'productModel'>>,
  mappings: ProductMappingDto[],
) {
  return (
    isReturnOrExchange(row) &&
    row.returnCategory === '质量' &&
    isStandardAfterSalesRecord(row, mappings)
  );
}

function isIssueReturnExchange(
  row: Pick<AfterSalesRecordDto, 'afterSalesType' | 'returnCategory' | 'sku'> &
    Partial<Pick<AfterSalesRecordDto, 'productModel'>>,
  mappings: ProductMappingDto[],
) {
  return (
    isReturnOrExchange(row) &&
    (row.returnCategory === '质量' || row.returnCategory === '软件') &&
    isStandardAfterSalesRecord(row, mappings)
  );
}

function previousWeek(week: string) {
  const [yearText, weekText] = week.split('-W');
  const year = Number(yearText);
  const weekNumber = Number(weekText);
  return weekNumber > 1
    ? `${year}-W${String(weekNumber - 1).padStart(2, '0')}`
    : `${year - 1}-W52`;
}

export function isoWeekForDate(date: Date) {
  const utcDate = new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()),
  );
  const day = utcDate.getUTCDay() || 7;
  utcDate.setUTCDate(utcDate.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(utcDate.getUTCFullYear(), 0, 1));
  const weekNumber = Math.ceil(
    ((utcDate.getTime() - yearStart.getTime()) / 86400000 + 1) / 7,
  );
  return `${utcDate.getUTCFullYear()}-W${String(weekNumber).padStart(2, '0')}`;
}

export function latestCompletedIsoWeek(now = new Date()) {
  const shanghaiDate = new Date(now.getTime() + 8 * 60 * 60 * 1000);
  shanghaiDate.setUTCDate(shanghaiDate.getUTCDate() - 7);
  return isoWeekForDate(shanghaiDate);
}

function previousPeriod(weeks: string[]) {
  const sortedWeeks = [...new Set(weeks)].sort();
  const result: string[] = [];
  let cursor = previousWeek(sortedWeeks[0]);
  for (let index = 0; index < sortedWeeks.length; index += 1) {
    result.unshift(cursor);
    cursor = previousWeek(cursor);
  }
  return result;
}

function shiftMonth(month: string, offset: number) {
  const [year, monthNumber] = month.split('-').map(Number);
  const date = new Date(Date.UTC(year, monthNumber - 1 + offset, 1));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
}


function groupRows(rows: Array<{ actualIssue: string }>, limit = 10) {
  const counts = rows.reduce<Record<string, number>>((result, row) => {
    const name = row.actualIssue || '未分类';
    result[name] = (result[name] ?? 0) + 1;
    return result;
  }, {});
  return Object.entries(counts)
    .map(([name, value]) => ({ name, value }))
    .sort((left, right) => right.value - left.value)
    .slice(0, limit);
}

export function parseSnProductionBatch(sn: string) {
  const normalizedSn = String(sn ?? '')
    .replace(/\s+/g, '')
    .toUpperCase();
  if (normalizedSn.length < 8) return null;
  const year = normalizedSn.slice(4, 6);
  const week = normalizedSn.slice(6, 8);
  if (!/^\d{2}$/.test(year) || !/^\d{2}$/.test(week)) return null;
  const weekNumber = Number(week);
  if (weekNumber < 1 || weekNumber > 53) return null;
  return {
    normalizedSn,
    prefix: normalizedSn.slice(0, 4),
    productionBatch: `20${year}-W${week}`,
  };
}

export type ImprovementSnThreshold = {
  cutoffWeek: string;
  serialNumber?: number;
};

export function parseSnSerialNumber(sn: string): number | null {
  const normalizedSn = String(sn ?? '').replace(/\s+/g, '').toUpperCase();
  if (normalizedSn.length <= 8) return null;
  const serialText = normalizedSn.slice(8);
  if (!/^\d+$/.test(serialText)) return null;
  return Number(serialText);
}

export function parseImprovementSnThreshold(value: string): ImprovementSnThreshold | null {
  const trimmed = value.trim();
  const parsedSn = parseSnProductionBatch(trimmed);
  if (parsedSn && trimmed.replace(/\s+/g, '').length > 8) {
    const serialNumber = parseSnSerialNumber(trimmed);
    if (serialNumber === null) return null;
    return { cutoffWeek: parsedSn.productionBatch, serialNumber };
  }
  const cutoffWeek = parseImprovementWeek(trimmed);
  return cutoffWeek ? { cutoffWeek } : null;
}

export function parseImprovementWeek(value: string): string | null {
  const trimmed = value.trim();
  const match = /^(?:20)?(\d{2})(\d{2})$/.exec(trimmed);
  if (!match) return null;
  const year = 2000 + Number(match[1]);
  const week = Number(match[2]);
  if (week < 1 || week > 53) return null;
  return `${year}-W${match[2]}`;
}

function snRiskLevel(
  count: number,
  concentration: number,
  records: number,
  batchShare: number,
): SnRiskLevel {
  if (count >= 5 && concentration >= 0.2) {
    return '高危';
  }
  if (
    (count >= 3 && concentration >= 0.1) ||
    (records >= 10 && batchShare >= 0.15)
  ) {
    return '关注';
  }
  return '观察';
}

const SN_RISK_RANK: Record<SnRiskLevel, number> = {
  高危: 3,
  关注: 2,
  观察: 1,
};

@Injectable()
export class QualityService {
  private readonly logger = new Logger(QualityService.name);
  private readonly inFlightSourceSyncs = new Map<string, Promise<SyncJobDto>>();
  private sourceSyncQueue: Promise<void> = Promise.resolve();
  private filterCache?: {
    records: WeakRef<QualityStoreData['records']>; mappings: WeakRef<QualityStoreData['productMappings']>;
    value: QualityFilterOptionsDto;
  };

  constructor(
    private readonly store: QualityStore,
    private readonly feishu: FeishuCliAdapter,
    @Optional()
    private readonly cloud?: CloudSourceAdapter,
    @Optional()
    private readonly warehouseSales?: WarehouseSalesAdapter,
  ) {}

  private salesPlatform(platform?: string): SalesPlatform {
    const selected = platform || '全部平台';
    if (!SALES_PLATFORMS.includes(selected as SalesPlatform)) {
      throw new BadRequestException(`不支持的平台：${selected}`);
    }
    return selected as SalesPlatform;
  }

  private salesStatus(
    values: WeeklySalesDto,
    weeks: string[],
    products: string[],
  ) {
    const cells = weeks.flatMap((week) =>
      products.filter((product) => isTrackedProductWeek(product, week)).map((product) => values[week]?.[product]),
    );
    const available = cells.filter((value) => value != null).length;
    if (available === cells.length && cells.length > 0)
      return 'available' as const;
    if (available > 0) return 'partial' as const;
    return 'unavailable' as const;
  }

  private async resolveSales(
    data: QualityStoreData,
    weeks: string[],
    products: string[],
    platform?: string,
    subModel?: string,
  ): Promise<ScopedSales> {
    const configured = configuredSubModelRules(data.productMappings);
    const subModels = indexProductSubModels(catalogSubModelRules(data.productMappings));
    const selectedPlatform = this.salesPlatform(platform);
    const jdValues: WeeklySalesDto = Object.fromEntries(
      weeks.map((week) => [
        week,
        Object.fromEntries(
          products.map((product) => {
            if (!subModel) {
              const breakdown = data.salesBreakdown?.[week]?.[product];
              return [
                product,
                breakdown?.selfOperatedQuantity ??
                  data.sales[week]?.[product] ??
                  null,
              ];
            }
            const canonical = canonicalSubModel(product, subModel, configured);
            if (!(subModels[product] ?? []).includes(canonical)) {
              return [product, 0];
            }
            const breakdown = data.salesBreakdown?.[week]?.[product];
            const selfValues = breakdown?.selfOperatedBySubModel;
            const selfValue =
              selfValues &&
              Object.prototype.hasOwnProperty.call(selfValues, canonical)
                ? (selfValues[canonical] ?? 0)
                : breakdown?.selfOperatedQuantity === 0
                  ? 0
                  : null;
            return [product, selfValue];
          }),
        ),
      ]),
    );
    if (selectedPlatform === '京东') {
      const status = this.salesStatus(jdValues, weeks, products);
      return {
        values: jdValues,
        source: {
          platform: selectedPlatform,
          source: '京东自营销量维护',
          status,
          message:
            status === 'available'
              ? subModel
                ? `分子与分母均按京东子型号“${subModel}”使用自营销量，POP 不参与统计`
                : '分子按京东售后记录筛选，分母为同期京东自营销量（自营即全部销量）'
              : '同期京东自营销量未完整登记，未使用其他平台销量替代',
        },
      };
    }

    const warehousePlatforms: WarehousePlatform[] =
      selectedPlatform === '全部平台' ? ['抖音', '天猫'] : [selectedPlatform];
    const storedWarehouseSubModelSales = data.warehouseSubModelSales ?? {
      抖音: {},
      天猫: {},
    };
    const missingSubModel = Boolean(subModel) && warehousePlatforms.some((targetPlatform) =>
      weeks.some((week) => products.some((product) => {
        const canonical = canonicalSubModel(product, subModel, configured);
        if (!(subModels[product] ?? []).includes(canonical)) return false;
        return !Object.prototype.hasOwnProperty.call(storedWarehouseSubModelSales[targetPlatform][week]?.[product] ?? {}, canonical);
      })));
    const storedWarehouseResult: WarehouseSalesResult | null =
      data.warehouseSalesSyncedAt && data.revisions?.warehouseCaliber?.physicalOutbound === 1
        ? {
            available: true,
            values: data.warehouseSales,
            subModelValues: storedWarehouseSubModelSales,
            subModelAvailable: Object.values(storedWarehouseSubModelSales).some(
              (values) => Object.keys(values).length > 0,
            ),
            reason: 'available',
            recordCount:
              data.sources.find((source) => source.id === 'warehouse-sales')
                ?.records ?? 0,
          }
        : null;
    const queriedWarehouseResult =
      (!missingSubModel ? storedWarehouseResult : null) ??
      (this.warehouseSales
        ? await this.warehouseSales.getWeeklySales(
            weeks,
            warehousePlatforms,
            products,
            ...(configured.length ? [configured] as const : []),
          )
        : storedWarehouseResult);
    const warehouseResult = queriedWarehouseResult?.available ? queriedWarehouseResult : storedWarehouseResult;
    if (!warehouseResult?.available) {
      const values: WeeklySalesDto = Object.fromEntries(
        weeks.map((week) => [
          week,
          Object.fromEntries(products.map((product) => [product, null])),
        ]),
      );
      return {
        values,
        source: {
          platform: selectedPlatform,
          source:
            selectedPlatform === '全部平台'
              ? '京东自营销量维护 + 模拟出库数据'
              : '模拟出库数据',
          status: 'unavailable',
          message: '模拟出库数据 当前不可用，退换率已留空，未使用京东销量替代',
        },
      };
    }

    const warehouseSubModelCell = (
      targetPlatform: WarehousePlatform,
      week: string,
      product: string,
    ) => {
      if (!subModel || !warehouseResult.subModelAvailable) return null;
      const canonical = canonicalSubModel(product, subModel, configured);
      if (!(subModels[product] ?? []).includes(canonical)) return 0;
      const values =
        warehouseResult.subModelValues[targetPlatform][week]?.[product];
      return values && Object.prototype.hasOwnProperty.call(values, canonical)
        ? (values[canonical] ?? 0)
        : null;
    };

    const values: WeeklySalesDto = Object.fromEntries(
      weeks.map((week) => [
        week,
        Object.fromEntries(
          products.map((product) => {
            if (selectedPlatform !== '全部平台') {
              if (subModel) {
                return [
                  product,
                  warehouseSubModelCell(selectedPlatform, week, product),
                ];
              }
              const platformValues =
                warehouseResult.values[selectedPlatform][week];
              return [
                product,
                platformValues && product in platformValues
                  ? (platformValues[product] ?? 0)
                  : null,
              ];
            }
            const jd = jdValues[week]?.[product];
            if (jd == null) return [product, null];
            if (subModel) {
              const douyin = warehouseSubModelCell('抖音', week, product);
              const tmall = warehouseSubModelCell('天猫', week, product);
              return [
                product,
                douyin == null || tmall == null ? null : jd + douyin + tmall,
              ];
            }
            const douyinValues = warehouseResult.values.抖音[week];
            const tmallValues = warehouseResult.values.天猫[week];
            if (
              !douyinValues ||
              !(product in douyinValues) ||
              !tmallValues ||
              !(product in tmallValues)
            ) {
              return [product, null];
            }
            const douyin = douyinValues[product] ?? 0;
            const tmall = tmallValues[product] ?? 0;
            return [product, jd + douyin + tmall];
          }),
        ),
      ]),
    );
    const status = this.salesStatus(values, weeks, products);
    return {
      values,
      source: {
        platform: selectedPlatform,
        source:
          selectedPlatform === '全部平台'
            ? '京东自营销量维护 + 模拟出库数据'
            : '模拟出库数据',
        status,
        message:
          status === 'available'
            ? subModel
              ? selectedPlatform === '全部平台'
                ? `分子与分母均按子型号“${subModel}”汇总京东自营、抖音和天猫，POP 不参与统计`
                : `分子与分母均按${selectedPlatform}子型号“${subModel}”统计`
              : selectedPlatform === '全部平台'
                ? '分母为京东自营销量与每周一更新（或手动同步）的猫/抖销量快照之和，POP 不参与统计'
                : `分子按${selectedPlatform}售后记录筛选，分母为每周一更新（或手动同步）的 模拟出库数据 同平台销量快照`
            : '部分同期销量缺失，退换率已留空且未跨平台替代',
      },
    };
  }

  private async resolveHierarchySales(
    data: QualityStoreData,
    weeks: string[],
    products: string[],
    platforms: string[],
  ): Promise<{
    values: WeeklySalesDto;
    source: ReturnHierarchyAnalysisDto['salesSource'];
  }> {
    const selectedPlatforms = RETURN_HIERARCHY_PLATFORMS.filter((platform) =>
      platforms.includes(platform),
    );
    if (!selectedPlatforms.length) {
      throw new BadRequestException('请至少选择一个平台');
    }

    const isAllPlatforms =
      selectedPlatforms.length === RETURN_HIERARCHY_PLATFORMS.length;
    if (isAllPlatforms) {
      const scoped = await this.resolveSales(data, weeks, products, '全部平台');
      return {
        values: scoped.values,
        source: {
          label: '京东 + 抖音 + 天猫',
          status: scoped.source.status,
          message: scoped.source.message,
        },
      };
    }

    const scopedPlatforms = await Promise.all(
      selectedPlatforms.map((platform) =>
        this.resolveSales(data, weeks, products, platform),
      ),
    );
    const values: WeeklySalesDto = Object.fromEntries(
      weeks.map((week) => [
        week,
        Object.fromEntries(
          products.map((product) => {
            const cells = scopedPlatforms.map(
              (scoped) => scoped.values[week]?.[product],
            );
            return [
              product,
              cells.some((value) => value == null)
                ? null
                : cells.reduce<number>((sum, value) => sum + Number(value), 0),
            ];
          }),
        ),
      ]),
    );
    const status = this.salesStatus(values, weeks, products);
    return {
      values,
      source: {
        label: selectedPlatforms.join(' + '),
        status,
        message:
          status === 'available'
            ? `分子和分母均按${selectedPlatforms.join('、')}同期数据汇总`
            : `所选平台同期销量不完整，问题退率留空且不跨平台替代`,
      },
    };
  }

  private sumSales(
    values: WeeklySalesDto,
    weeks: string[],
    products: string[],
  ): number | null {
    const cells = weeks.flatMap((week) =>
      products.filter((product) => isTrackedProductWeek(product, week))
        .map((product) => values[week]?.[product]),
    );
    if (!cells.length || cells.some((value) => value == null || !Number.isFinite(value) || value < 0)) return null;
    return cells.reduce<number>((sum, value) => sum + Number(value), 0);
  }


  private configuredProductIds(
    data = this.store.read(),
    includeDisabled = false,
  ): string[] {
    const rows = data.productMappings.filter(
      (mapping) => includeDisabled || mapping.enabled,
    );
    const ordered = new Map<string, { order: number; name: string }>();
    rows.forEach((mapping) => {
      const current = ordered.get(mapping.productId);
      if (
        !current ||
        mapping.displayOrder < current.order ||
        (mapping.displayOrder === current.order &&
          mapping.productName.localeCompare(current.name, 'zh-CN') < 0)
      ) {
        ordered.set(mapping.productId, {
          order: mapping.displayOrder,
          name: mapping.productName,
        });
      }
    });
    return Array.from(ordered.entries())
      .sort(
        (left, right) =>
          (PRIORITY_PRODUCT_IDS.get(left[0]) ?? Number.MAX_SAFE_INTEGER) -
            (PRIORITY_PRODUCT_IDS.get(right[0]) ?? Number.MAX_SAFE_INTEGER) ||
          left[1].order - right[1].order ||
          left[1].name.localeCompare(right[1].name, 'zh-CN') ||
          left[0].localeCompare(right[0], 'zh-CN'),
      )
      .map(([productId]) => productId);
  }

  private selectedProductIds(products?: string[], data = this.store.read()) {
    const configured = this.configuredProductIds(data);
    if (!products?.length) return configured;
    const selected = products.filter((product) => configured.includes(product));
    return selected.length ? selected : configured;
  }

  private resolveMappedProductId(
    productModel: string,
    sku: string,
    currentProduct: string,
    mappings: ProductMappingDto[],
  ) {
    const mapping = findProductMappingForRecord(
      { productModel, sku },
      mappings,
    );
    if (mapping) {
      return mapping.enabled
        ? mapping.productId
        : `__UNMAPPED__:${normalizeMappingValue(mapping.aliasValue)}`;
    }
    const directProduct = mappings.find(
      (item) =>
        item.enabled && item.productId === currentProduct.trim().toUpperCase(),
    );
    return (
      directProduct?.productId ??
      `__UNMAPPED__:${normalizeMappingValue(productModel || sku || currentProduct)}`
    );
  }

  private remapStoredData(draft: ReturnType<QualityStore['snapshot']>) {
    draft.records.forEach((row) => {
      row.product = this.resolveMappedProductId(
        row.productModel,
        row.sku,
        row.product,
        draft.productMappings,
      );
    });
    draft.issues.forEach((issue) => {
      issue.product = this.resolveMappedProductId(
        issue.product,
        '',
        issue.product,
        draft.productMappings,
      );
    });
  }

  async createCatalogProduct(payload: CreateCatalogProductRequest): Promise<ProductMappingListDto> {
    const productId = typeof payload?.productId === 'string'
      ? payload.productId.normalize('NFKC').trim().toUpperCase()
      : '';
    const productName = typeof payload?.productName === 'string' ? payload.productName.trim() : '';
    if (!/^[A-Z0-9][A-Z0-9-]{0,39}$/u.test(productId) || !productName || productName.length > 80) {
      throw new BadRequestException('请输入有效的产品 ID 和展示名称');
    }
    const textList = (values: unknown): string[] => {
      if (!Array.isArray(values) || values.length > 100 ||
        values.some((value) => typeof value !== 'string' || value.length > 100 || /[;；\r\n]/u.test(value))) {
        throw new BadRequestException('每个映射值最多 100 字符，请逐项填写');
      }
      return [...new Map((values as string[]).map((value) => [normalizeMappingValue(value), value.trim()])).values()].filter(Boolean);
    };
    if (!Array.isArray(payload.variants) || !payload.variants.length || payload.variants.length > 30) {
      throw new BadRequestException('请添加 1 至 30 个子型号');
    }
    const aliases = textList([productId, productName, ...textList(payload.aliases)]);
    await this.store.mutate((draft) => {
      if (draft.productMappings.some((row) => row.productId === productId) ||
        PRODUCT_SUBMODEL_RULES.some((rule) => rule.productId === productId)) {
        throw new BadRequestException(`产品 ${productId} 已存在，请在映射管理维护`);
      }
      const displayOrder = Math.max(-1, ...draft.productMappings.map((row) => row.displayOrder)) + 1;
      const make = (
        aliasType: ProductMappingDto['aliasType'], aliasValue: string,
        variantType: ProductMappingDto['variantType'],
        subModel?: string, identifierKind?: ProductMappingDto['identifierKind'],
      ): ProductMappingDto => ({
        ...this.normalizeProductMapping({ productId, productName, aliasType, aliasValue, variantType, displayOrder }),
        subModel, identifierKind,
      });
      const added = aliases.map((alias) => make('model', alias, '标准版'));
      for (const variant of payload.variants) {
        const [subModel] = textList([variant?.subModel]);
        if (!subModel || (variant.variantType !== '标准款' && variant.variantType !== '联名款')) {
          throw new BadRequestException('请填写有效的子型号和版本类型');
        }
        const type = variant.variantType === '联名款' ? '联名款' : '标准版';
        added.push(make('subModel', subModel, type, subModel));
        for (const code of textList(variant.jdSkus)) {
          const sku = normalizeJdSku(code);
          if (!/^\d{1,20}$/u.test(sku)) throw new BadRequestException(`京东 SKU 格式有误：${code}`);
          added.push(make('sku', sku, type, subModel));
        }
        for (const code of textList(variant.materialCodes)) {
          added.push(make('subModel', normalizeMappingValue(code), type, subModel, 'warehouse'));
        }
        for (const code of textList(variant.barcodes)) {
          if (!/^69\d{11}$/u.test(code)) throw new BadRequestException(`69 码格式有误：${code}`);
          added.push(make('sku', code, type, subModel, 'barcode'));
        }
      }
      const used = new Set(draft.productMappings.flatMap((row) => mappingAliasValues(row.aliasValue)));
      for (const rule of catalogSubModelRules(draft.productMappings)) {
        [rule.productId, rule.subModel, ...rule.jdSelfOperatedSkus, ...rule.jdPopSkus,
          ...rule.warehouseItemCodes, ...(rule.barcodes ?? []), ...(rule.aliases ?? [])]
          .forEach((value) => used.add(normalizeMappingValue(value)));
      }
      for (const row of added) {
        if (used.has(normalizeMappingValue(row.aliasValue))) {
          throw new BadRequestException(`映射值已存在：${row.aliasValue}`);
        }
      }
      const next = [...draft.productMappings, ...added];
      this.assertProductMappingSet(next);
      draft.productMappings = next;
      // Keep source model and SKU for the existing drill-down and audit views.
      for (const row of draft.records) {
        const match = findProductMappingForRecord(row, next);
        if (match?.productId === productId) row.product = productId;
      }
    });
    return this.getProductMappings();
  }

  private normalizeProductMapping(
    payload: ProductMappingUpsertRequest,
    mappingId?: string,
    defaultDisplayOrder = 0,
  ): ProductMappingDto {
    const productId = payload.productId
      .normalize('NFKC')
      .trim()
      .replace(/[\s_]+/gu, '-')
      .replace(/-+/gu, '-')
      .toUpperCase();
    const productName = payload.productName.trim();
    const aliasValue = payload.aliasValue.trim();
    if (!productId || !productName || !aliasValue) {
      throw new BadRequestException('产品ID、产品名称和映射值不能为空');
    }
    if (!PRODUCT_MAPPING_ALIAS_TYPES.includes(payload.aliasType)) {
      throw new BadRequestException('映射类型必须是商品型号、商品子型号或SKU');
    }
    if (!PRODUCT_MAPPING_VARIANT_TYPES.includes(payload.variantType)) {
      throw new BadRequestException('版本标签不合法');
    }
    const standardVariant = payload.variantType !== '联名款';
    if (
      payload.isStandardVariant != null &&
      payload.isStandardVariant !== standardVariant
    ) {
      throw new BadRequestException('标准款标记与版本标签不一致');
    }
    if (payload.note != null && payload.note.trim().length > 2000) {
      throw new BadRequestException('备注不能超过2000个字符');
    }
    if (
      payload.displayOrder != null &&
      (!Number.isInteger(payload.displayOrder) || payload.displayOrder < 0)
    ) {
      throw new BadRequestException('显示顺序必须是大于等于0的整数');
    }
    return {
      id: mappingId ?? `mapping-${randomUUID()}`,
      productId,
      productName,
      aliasType: payload.aliasType,
      aliasValue,
      variantType: payload.variantType,
      isStandardVariant: standardVariant,
      enabled: payload.enabled ?? true,
      displayOrder: payload.displayOrder ?? defaultDisplayOrder,
      note: payload.note?.trim() ?? '',
    };
  }

  private assertProductMappingSet(mappings: ProductMappingDto[]) {
    if (!mappings.length) {
      throw new BadRequestException('至少需要保留一条产品映射');
    }
    if (!mappings.some((mapping) => mapping.enabled)) {
      throw new BadRequestException('至少需要启用一条产品映射');
    }
    const ids = new Set<string>();
    const aliases = new Map<string, ProductMappingDto>();
    const productNames = new Map<string, string>();
    mappings.forEach((mapping) => {
      if (ids.has(mapping.id)) {
        throw new BadRequestException(`映射ID重复：${mapping.id}`);
      }
      ids.add(mapping.id);
      mappingAliasValues(mapping.aliasValue).forEach((aliasValue) => {
        const aliasKey = `${mapping.aliasType}\u0000${aliasValue}`;
        const conflict = aliases.get(aliasKey);
        if (conflict) {
          throw new BadRequestException(
            `映射值冲突：${mapping.aliasType} / ${aliasValue} 同时属于“${conflict.productName}”和“${mapping.productName}”`,
          );
        }
        aliases.set(aliasKey, mapping);
      });
      const knownName = productNames.get(mapping.productId);
      if (knownName && knownName !== mapping.productName) {
        throw new BadRequestException(
          `产品ID ${mapping.productId} 同时绑定了“${knownName}”和“${mapping.productName}”`,
        );
      }
      productNames.set(mapping.productId, mapping.productName);
    });
  }

  private validateProductMapping(
    payload: ProductMappingUpsertRequest,
    current: ProductMappingDto[] = this.store.read().productMappings,
    mappingId?: string,
  ): ProductMappingDto {
    const defaultDisplayOrder =
      Math.max(-1, ...current.map((mapping) => mapping.displayOrder)) + 1;
    const mapping = this.normalizeProductMapping(
      payload,
      mappingId,
      defaultDisplayOrder,
    );
    this.assertProductMappingSet([
      ...current.filter((item) => item.id !== mappingId),
      mapping,
    ]);
    return mapping;
  }

  getProductMappings(): ProductMappingListDto {
    const mappings = [...this.store.read().productMappings].filter((mapping) =>
      !isExcludedMarketplaceSku(mapping.aliasValue) && !/POP/iu.test(mapping.note ?? '')).sort(
      (left, right) =>
        (PRIORITY_PRODUCT_IDS.get(left.productId) ?? Number.MAX_SAFE_INTEGER) -
          (PRIORITY_PRODUCT_IDS.get(right.productId) ??
            Number.MAX_SAFE_INTEGER) ||
        left.displayOrder - right.displayOrder ||
        left.productName.localeCompare(right.productName, 'zh-CN') ||
        left.aliasType.localeCompare(right.aliasType, 'zh-CN') ||
        left.aliasValue.localeCompare(right.aliasValue, 'zh-CN'),
    );
    return {
      items: mappings,
      products: this.configuredProductIds(),
    };
  }

  async createProductMapping(
    payload: ProductMappingUpsertRequest,
  ): Promise<ProductMappingDto> {
    if (isExcludedMarketplaceSku(payload.aliasValue) || /POP/iu.test(payload.note ?? '')) throw new BadRequestException('本看板不接收POP映射');
    const mapping = this.validateProductMapping(payload);
    const result = await this.store.mutate((draft) => {
      draft.productMappings.push(mapping);
      this.remapStoredData(draft);
    });
    const saved = result.productMappings.find((item) => item.id === mapping.id);
    if (!saved) throw new NotFoundException('产品映射保存失败');
    return saved;
  }

  async saveProductMappings(
    payload: ProductMappingSaveRequest,
  ): Promise<ProductMappingListDto> {
    if (!payload?.items || !Array.isArray(payload.items)) {
      throw new BadRequestException('items 必须是数组');
    }
    const current = this.store.read().productMappings;
    const existingById = new Map(current.map((mapping) => [mapping.id, mapping]));
    const mappings = payload.items.filter((item) => !isExcludedMarketplaceSku(item.aliasValue) && !/POP/iu.test(item.note ?? '')).map((item, index) => {
      const id = item.id?.trim();
      return {
        subModel: id ? existingById.get(id)?.subModel : undefined,
        identifierKind: id ? existingById.get(id)?.identifierKind : undefined,
        ...this.normalizeProductMapping(item, id, index + 1),
      };
    });
    this.assertProductMappingSet(mappings);

    const nextById = new Map(mappings.map((mapping) => [mapping.id, mapping]));
    const oldProductIds = Array.from(
      new Set(current.map((mapping) => mapping.productId)),
    );
    for (const oldProductId of oldProductIds) {
      const oldRows = current.filter(
        (mapping) => mapping.productId === oldProductId,
      );
      const renamedIds = new Set(
        oldRows
          .map((mapping) => nextById.get(mapping.id)?.productId)
          .filter((value): value is string => Boolean(value)),
      );
      const stillExists = mappings.some(
        (mapping) => mapping.productId === oldProductId,
      );
      if (!stillExists && renamedIds.size === 1) {
        const [newProductId] = Array.from(renamedIds);
        if (newProductId && newProductId !== oldProductId) {
          await this.store.migrateProductId(oldProductId, newProductId);
        }
      }
    }
    await this.store.mutate((draft) => {
      const catalogProducts = new Set(draft.productMappings
        .filter((mapping) => mapping.subModel)
        .map((mapping) => mapping.productId));
      const newCatalogMappings = draft.productMappings.filter(
        (mapping) => !nextById.has(mapping.id) &&
          (catalogProducts.has(mapping.productId) || !existingById.has(mapping.id)),
      );
      this.assertProductMappingSet([...mappings, ...newCatalogMappings]);
      draft.productMappings = structuredClone([...mappings, ...newCatalogMappings]);
      this.remapStoredData(draft);
    });
    return this.getProductMappings();
  }

  async updateProductMapping(
    mappingId: string,
    patch: ProductMappingPatchRequest,
  ): Promise<ProductMappingDto> {
    const existing = this.store
      .read()
      .productMappings.find((mapping) => mapping.id === mappingId);
    if (!existing) throw new NotFoundException('未找到该产品映射');
    const merged: ProductMappingUpsertRequest = {
      productId: patch.productId ?? existing.productId,
      productName: patch.productName ?? existing.productName,
      aliasType: patch.aliasType ?? existing.aliasType,
      aliasValue: patch.aliasValue ?? existing.aliasValue,
      variantType: patch.variantType ?? existing.variantType,
      isStandardVariant: patch.isStandardVariant ?? existing.isStandardVariant,
      enabled: patch.enabled ?? existing.enabled,
      displayOrder: patch.displayOrder ?? existing.displayOrder,
      note: patch.note ?? existing.note,
    };
    const mapping = {
      ...this.validateProductMapping(merged, this.store.read().productMappings, mappingId),
      subModel: existing.subModel,
      identifierKind: existing.identifierKind,
    };
    const oldProductId = existing.productId;
    const remainingOldProductMappings = this.store
      .read()
      .productMappings.some(
        (item) => item.id !== mappingId && item.productId === oldProductId,
      );
    if (oldProductId !== mapping.productId && !remainingOldProductMappings) {
      await this.store.migrateProductId(oldProductId, mapping.productId);
    }
    const result = await this.store.mutate((draft) => {
      const index = draft.productMappings.findIndex(
        (item) => item.id === mappingId,
      );
      if (index < 0) throw new NotFoundException('未找到该产品映射');
      draft.productMappings[index] = mapping;
      this.remapStoredData(draft);
    });
    const saved = result.productMappings.find((item) => item.id === mappingId);
    if (!saved) throw new NotFoundException('产品映射保存失败');
    return saved;
  }

  async deleteProductMapping(
    mappingId: string,
  ): Promise<ProductMappingListDto> {
    const existing = this.store
      .read()
      .productMappings.find((mapping) => mapping.id === mappingId);
    if (!existing) throw new NotFoundException('未找到该产品映射');
    const sameProductCount = this.store
      .read()
      .productMappings.filter(
        (mapping) => mapping.productId === existing.productId,
      ).length;
    if (sameProductCount <= 1) {
      throw new BadRequestException(
        '产品至少需要保留一条型号或SKU映射；如暂不关注请停用该映射',
      );
    }
    await this.store.mutate((draft) => {
      draft.productMappings = draft.productMappings.filter(
        (mapping) => mapping.id !== mappingId,
      );
      this.remapStoredData(draft);
    });
    return this.getProductMappings();
  }

  getBootstrap(): QualityBootstrapDto {
    const {
      records: _records,
      sampleShipmentRecords: _sampleShipmentRecords,
      warehouseSales: _warehouseSales,
      warehouseSalesSyncedAt: _warehouseSalesSyncedAt,
      weeklyImprovementReports: _weeklyImprovementReports,
      revisions: _revisions,
      ...result
    } = this.store.read();
    return { ...result, productMappings: this.getProductMappings().items, sources: sourceHealth(this.store.read()) };
  }

  async refreshAfterSalesSources(): Promise<void> {
    await this.store.refreshAfterSalesSources();
  }

  getWeeklyImprovementReports(): WeeklyImprovementReportDto[] {
    return [...this.store.read().weeklyImprovementReports].sort((left, right) =>
      right.reportingWeek.localeCompare(left.reportingWeek),
    );
  }

  getWeeklyImprovementRuns() {
    return this.store.read().weeklyImprovementRuns ?? [];
  }

  private buildWeeklyImprovementReport(
    data: Readonly<QualityStoreData>,
    reportingWeek: string,
    generatedAt = new Date().toISOString(),
  ): WeeklyImprovementReportDto {
    const productOrder = new Map(
      this.configuredProductIds(data).map((product, index) => [product, index]),
    );
    const reportIssues = data.issues
      .filter(
        (issue) =>
          issue.week === reportingWeek && Boolean(issue.summary.trim()),
      )
      .sort(
        (left, right) =>
          (productOrder.get(left.product) ?? Number.MAX_SAFE_INTEGER) -
            (productOrder.get(right.product) ?? Number.MAX_SAFE_INTEGER) ||
          right.returns - left.returns ||
          left.issue.localeCompare(right.issue, 'zh-CN'),
      );
    const products = Array.from(
      reportIssues.reduce((groups, issue) => {
        const items = groups.get(issue.product) ?? [];
        items.push({
          id: issue.id,
          week: issue.week,
          issue: issue.issue,
          returns: issue.returns,
          status: issue.status,
          nature: issue.nature,
          summary: issue.summary.trim(),
          improvementSn: issue.improvementSn.trim(),
          note: issue.note.trim(),
        });
        groups.set(issue.product, items);
        return groups;
      }, new Map<string, WeeklyImprovementReportDto['products'][number]['issues']>()),
    ).map(([product, issues]) => ({ product, issues }));
    return {
      id: `weekly-improvement-${reportingWeek}`,
      reportingWeek,
      generatedAt,
      issueCount: reportIssues.length,
      products,
    };
  }

  private mergeWeeklyImprovementReports(
    current: WeeklyImprovementReportDto[],
    generated: WeeklyImprovementReportDto[],
  ) {
    const generatedWeeks = new Set(
      generated.map((report) => report.reportingWeek),
    );
    return [
      ...generated,
      ...current.filter((report) => !generatedWeeks.has(report.reportingWeek)),
    ]
      .sort((left, right) =>
        right.reportingWeek.localeCompare(left.reportingWeek),
      )
      .slice(0, WEEKLY_IMPROVEMENT_REPORT_HISTORY_LIMIT);
  }

  async generateWeeklyImprovementReport(
    requestedWeek?: string,
  ): Promise<WeeklyImprovementReportDto> {
    const reportingWeek = requestedWeek?.trim() || latestCompletedIsoWeek();
    this.assertWeek(reportingWeek);
    const result = await this.store.mutateImprovementReports((draft) => {
      const report = this.buildWeeklyImprovementReport(draft, reportingWeek);
      const existing = draft.weeklyImprovementReports.find((item) => item.reportingWeek === reportingWeek);
      if (!existing || JSON.stringify(existing.products) !== JSON.stringify(report.products)) {
        draft.weeklyImprovementReports = this.mergeWeeklyImprovementReports(draft.weeklyImprovementReports, [report]);
      }
      draft.weeklyImprovementRuns = [{ reportingWeek, status: 'succeeded' as const, attemptedAt: new Date().toISOString(), finishedAt: new Date().toISOString() },
        ...(draft.weeklyImprovementRuns ?? []).filter((run) => run.reportingWeek !== reportingWeek)].slice(0, 52);
    });
    const saved = result.weeklyImprovementReports.find(
      (report) => report.reportingWeek === reportingWeek,
    );
    if (!saved) throw new NotFoundException('改善周报生成失败');
    return saved;
  }

  /** Existing weekly sync jobs call this; repeated attempts keep the same week key. */
  async ensureWeeklyImprovementReport(week = latestCompletedIsoWeek()): Promise<void> {
    if (week > latestCompletedIsoWeek()) return;
    const hasInput = this.store.read().issues.some((issue) => issue.week === week && issue.summary.trim());
    const attemptedAt = new Date().toISOString();
    const recordRun = async (status: 'running' | 'succeeded' | 'failed' | 'no-input', error?: string) => {
      await this.store.mutateImprovementReports((draft) => {
        draft.weeklyImprovementRuns = [{ reportingWeek: week, status, attemptedAt,
          finishedAt: status === 'running' ? undefined : new Date().toISOString(), error },
          ...(draft.weeklyImprovementRuns ?? []).filter((run) => run.reportingWeek !== week)].slice(0, 52);
      });
    };
    if (!hasInput) { await recordRun('no-input'); return; }
    await recordRun('running');
    try {
      await this.generateWeeklyImprovementReport(week);
      await recordRun('succeeded');
    } catch (error) {
      await recordRun('failed', '报告生成失败，请手动重新生成；原有报告已保留');
      throw error;
    }
  }

  async backfillWeeklyImprovementReports(
    beforeWeek = latestCompletedIsoWeek(),
  ): Promise<WeeklyImprovementBackfillResultDto> {
    this.assertWeek(beforeWeek);
    let generatedCount = 0;
    const result = await this.store.mutateImprovementReports((draft) => {
      const reportingWeeks = Array.from(
        new Set(
          draft.issues
            .filter(
              (issue) =>
                issue.week < beforeWeek && Boolean(issue.summary.trim()),
            )
            .map((issue) => issue.week),
        ),
      ).sort();
      const generatedAt = new Date().toISOString();
      const generated = reportingWeeks.map((week) =>
        this.buildWeeklyImprovementReport(draft, week, generatedAt),
      );
      generatedCount = generated.length;
      draft.weeklyImprovementReports = this.mergeWeeklyImprovementReports(
        draft.weeklyImprovementReports,
        generated,
      );
    });
    return {
      generatedCount,
      reports: [...result.weeklyImprovementReports].sort((left, right) =>
        right.reportingWeek.localeCompare(left.reportingWeek),
      ),
    };
  }

  getAnalyticsRecords(weeks?: string[]) {
    const data = this.store.read();
    const configured = configuredSubModelRules(data.productMappings);
    const selectedWeeks = weeks?.length
      ? weeks
      : Array.from(new Set(data.records.map((row) => row.week)))
          .sort()
          .slice(-5);
    const selectedWeekSet = new Set(selectedWeeks);
    const configuredProducts = new Set(this.configuredProductIds(data));
    return data.records.filter(
      (row) =>
        selectedWeekSet.has(row.week) && configuredProducts.has(row.product),
    ).map((row) => configured.some((rule) => rule.productId === row.product)
      ? { ...row, sku: recordSubModel(row, configured) }
      : row);
  }

  async getReturnHierarchyAnalysis(params: {
    weeks: string[];
    products?: string[];
    platforms?: string[];
    afterSalesTypes?: string[];
  }): Promise<ReturnHierarchyAnalysisDto> {
    const weeks = Array.from(new Set(params.weeks.filter(Boolean))).sort();
    if (!weeks.length) {
      throw new BadRequestException('请至少选择一个周次');
    }
    weeks.forEach((week) => this.assertWeek(week));

    const data = this.store.read();
    const products = this.selectedProductIds(params.products, data);
    const platforms = Array.from(
      new Set(
        (params.platforms?.length
          ? params.platforms
          : [...RETURN_HIERARCHY_PLATFORMS]
        ).filter((platform) =>
          RETURN_HIERARCHY_PLATFORMS.includes(
            platform as (typeof RETURN_HIERARCHY_PLATFORMS)[number],
          ),
        ),
      ),
    );
    if (!platforms.length) {
      throw new BadRequestException('请至少选择一个平台');
    }
    const afterSalesTypes = Array.from(
      new Set(
        (params.afterSalesTypes?.length
          ? params.afterSalesTypes
          : ['退货']
        ).filter(Boolean),
      ),
    );
    if (!afterSalesTypes.length) {
      throw new BadRequestException('请至少选择一个售后类型');
    }

    const rows = data.records.filter(
      (row) =>
        weeks.includes(row.week) && isTrackedAfterSales(row) &&
        products.includes(row.product) &&
        platforms.includes(row.platform) &&
        afterSalesTypes.includes(row.afterSalesType),
    );
    const scopedSales = await this.resolveHierarchySales(
      data,
      weeks,
      products,
      platforms,
    );
    const sales = this.sumSales(scopedSales.values, weeks, products);
    const buckets = new Map<string, Map<string, Map<string, number>>>();

    rows.forEach((row) => {
      const category = row.returnCategory || '未分类';
      const reason = row.returnReason || '未填写退货原因';
      const actualIssue = row.actualIssue || '未填写实际备注';
      const reasonBuckets = buckets.get(category) ?? new Map();
      const issueBuckets = reasonBuckets.get(reason) ?? new Map();
      issueBuckets.set(actualIssue, (issueBuckets.get(actualIssue) ?? 0) + 1);
      reasonBuckets.set(reason, issueBuckets);
      buckets.set(category, reasonBuckets);
    });

    const sortNodes = <T extends ReturnHierarchyNodeDto>(items: T[]): T[] =>
      items.sort(
        (left, right) =>
          right.count - left.count ||
          left.name.localeCompare(right.name, 'zh-CN'),
      );
    const createNode = (
      name: string,
      count: number,
      parentCount: number,
    ): ReturnHierarchyNodeDto => ({
      name,
      count,
      share: safeRate(count, parentCount) ?? 0,
      issueRate: safeRate(count, sales),
    });
    const categories: ReturnHierarchyCategoryDto[] = sortNodes(
      Array.from(buckets.entries()).map(([categoryName, reasonBuckets]) => {
        const reasonEntries = Array.from(reasonBuckets.entries());
        const categoryCount = reasonEntries.reduce(
          (sum, [, issueBuckets]) =>
            sum +
            Array.from(issueBuckets.values()).reduce(
              (issueSum, count) => issueSum + count,
              0,
            ),
          0,
        );
        const reasons: ReturnHierarchyReasonDto[] = sortNodes(
          reasonEntries.map(([reasonName, issueBuckets]) => {
            const issueEntries = Array.from(issueBuckets.entries());
            const reasonCount = issueEntries.reduce(
              (sum, [, count]) => sum + count,
              0,
            );
            return {
              ...createNode(reasonName, reasonCount, categoryCount),
              actualIssues: sortNodes(
                issueEntries.map(([issueName, count]) =>
                  createNode(issueName, count, reasonCount),
                ),
              ),
            };
          }),
        );
        return {
          ...createNode(categoryName, categoryCount, rows.length),
          reasons,
        };
      }),
    );

    return {
      scope: { weeks, products, platforms, afterSalesTypes },
      salesSource: scopedSales.source,
      summary: {
        recordCount: rows.length,
        sales,
        issueRate: safeRate(rows.length, sales),
        productCount: products.length,
        weekCount: weeks.length,
      },
      categories,
    };
  }

  async getTopIssueTrend(
    weeks?: string[],
    month?: string,
    products?: string[],
    platform?: string,
    limit?: number,
    sku?: string,
  ): Promise<TopIssueTrendDto> {
    const data = this.store.read();
    const configured = configuredSubModelRules(data.productMappings);
    const selectedProducts = this.selectedProductIds(products, data);
    const allWeeks = Array.from(
      new Set(data.records.map((row) => row.week)),
    ).sort();
    const requestedWeeks = Array.from(
      new Set(weeks?.filter((week) => WEEK_PATTERN.test(week)) ?? []),
    ).sort();
    const selectedProductSet = new Set(selectedProducts);
    const requestedWeekSet = new Set(requestedWeeks);
    const includeIssueRow = (row: AfterSalesRecordDto) =>
      isReturnOrExchange(row) &&
      (row.returnCategory === '质量' || row.returnCategory === '软件') &&
      isTrackedAfterSales(row);
    const anchorRows = data.records.filter(
      (row) =>
        (month
          ? (row.date?.slice(0, 7) || row.month) === month
          : requestedWeeks.length
            ? requestedWeekSet.has(row.week)
            : row.week === allWeeks.at(-1)) &&
        selectedProductSet.has(row.product) &&
        (!sku || recordSubModel(row, configured) === canonicalSubModel(row.product, sku, configured)) &&
        (!platform || platform === '全部平台' || row.platform === platform) &&
        includeIssueRow(row) &&
        Boolean(row.actualIssue),
    );
    const anchorWeeks = Array.from(
      new Set(anchorRows.map((row) => row.week)),
    ).sort();
    const endWeek =
      anchorWeeks.at(-1) ?? requestedWeeks.at(-1) ?? allWeeks.at(-1);
    const trendWeeks = month ? weeksIntersectingMonth(month) : requestedWeeks.length
      ? requestedWeeks
      : endWeek
        ? allWeeks.filter((week) => week <= endWeek).slice(-8)
        : [];
    const trendWeekSet = new Set(trendWeeks);
    const trendRows = data.records.filter(
      (row) =>
        trendWeekSet.has(row.week) && (!month || (row.date?.slice(0, 7) || row.month) === month) &&
        selectedProductSet.has(row.product) &&
        (!sku || recordSubModel(row, configured) === canonicalSubModel(row.product, sku, configured)) &&
        (!platform || platform === '全部平台' || row.platform === platform) &&
        includeIssueRow(row) &&
        Boolean(row.actualIssue),
    );
    const trendCountMap = trendRows.reduce<Map<string, number>>(
      (result, row) => {
        const key = `${row.product}\u0000${row.actualIssue}\u0000${row.week}`;
        result.set(key, (result.get(key) ?? 0) + 1);
        return result;
      },
      new Map(),
    );
    const issueCountsByProduct = anchorRows.reduce<
      Map<string, Map<string, number>>
    >((result, row) => {
      const issueCounts = result.get(row.product) ?? new Map<string, number>();
      issueCounts.set(
        row.actualIssue,
        (issueCounts.get(row.actualIssue) ?? 0) + 1,
      );
      result.set(row.product, issueCounts);
      return result;
    }, new Map());
    const safeLimit = Number.isFinite(limit)
      ? Math.max(1, Math.floor(limit as number))
      : undefined;
    const scopedSales = await this.resolveSales(
      data,
      trendWeeks,
      selectedProducts,
      platform,
      sku,
    );

    return {
      anchorWeeks,
      trendWeeks,
      salesSource: scopedSales.source,
      products: selectedProducts.map((product) => {
        const topIssues = Array.from(
          issueCountsByProduct.get(product)?.entries() ?? [],
        ).sort(
          (left, right) =>
            right[1] - left[1] || left[0].localeCompare(right[0], 'zh-CN'),
        );
        const visibleIssues = safeLimit
          ? topIssues.slice(0, safeLimit)
          : topIssues;
        return {
          product,
          items: visibleIssues.map(([issue, total]) => ({
            issue,
            total,
            values: trendWeeks.map((week) => {
              const count =
                trendCountMap.get(`${product}\u0000${issue}\u0000${week}`) ?? 0;
              const rawSales = isTrackedProductWeek(product, week) ? scopedSales.values[week]?.[product] ?? null : null;
              const sales = rawSales == null ? null : rawSales * (month ? weekMonthWeight(week, month, product) : 1);
              return {
                week,
                count,
                sales,
                rate: safeRate(count, sales),
              };
            }),
          })),
        };
      }),
    };
  }

  getReturnRateTrend(products?: string[]): ReturnRateTrendDto {
    const records = this.store
      .read()
      .returnRateRecords.filter((row) => row.week < RETURN_RATE_CUTOVER_WEEK && isTrackedProductWeek(normalizeProductFamily(row.spu), row.week))
      .map((row) => ({ ...row, spu: normalizeLegacyReturnRateProduct(row.spu) }));
    const availableProducts = Array.from(new Set(records.map((row) => row.spu)))
      .filter((product) => !HIDDEN_RETURN_RATE_PRODUCTS.has(product))
      .sort((left, right) => {
        const leftPriority = DEFAULT_RETURN_RATE_PRODUCTS.indexOf(left);
        const rightPriority = DEFAULT_RETURN_RATE_PRODUCTS.indexOf(right);
        const normalizedLeft =
          leftPriority < 0 ? Number.MAX_SAFE_INTEGER : leftPriority;
        const normalizedRight =
          rightPriority < 0 ? Number.MAX_SAFE_INTEGER : rightPriority;
        return (
          normalizedLeft - normalizedRight || left.localeCompare(right, 'zh-CN')
        );
      });
    const requestedProducts = products
      ?.map(normalizeLegacyReturnRateProduct)
      .filter((product) => availableProducts.includes(product));
    const defaultProducts = DEFAULT_RETURN_RATE_PRODUCTS.filter((product) =>
      availableProducts.includes(product),
    );
    const selectedProducts = requestedProducts?.length
      ? requestedProducts
      : defaultProducts.length
        ? defaultProducts
        : availableProducts.slice(0, 5);
    const selectedRows = records.filter((row) =>
      selectedProducts.includes(row.spu),
    );
    const standardRows = selectedRows.filter(
      (row) => row.variantType === '标准版',
    );
    const availableWeeks = Array.from(
      new Set(standardRows.map((row) => row.week)),
    ).sort();
    const includedVariants = Array.from(
      new Set(standardRows.map((row) => row.sku).filter(Boolean)),
    ).sort((left, right) => left.localeCompare(right, 'zh-CN'));
    const excludedVariants = Array.from(
      new Set(
        selectedRows
          .filter((row) => row.variantType !== '标准版')
          .map((row) => row.sku)
          .filter(Boolean),
      ),
    ).sort((left, right) => left.localeCompare(right, 'zh-CN'));

    return {
      availableProducts,
      availableWeeks,
      selectedProducts,
      includedVariants,
      excludedVariants,
      series: selectedProducts.map((product) => {
        const points = availableWeeks.map((week) => {
          const rows = standardRows.filter(
            (row) => row.spu === product && row.week === week,
          );
          const rates = rows
            .map((row) => row.returnRate)
            .filter(Number.isFinite);
          const thresholds = rows
            .map((row) => row.threshold)
            .filter((value): value is number => value != null);
          const skus = Array.from(
            new Set(rows.map((row) => row.sku).filter(Boolean)),
          ).sort((left, right) => left.localeCompare(right, 'zh-CN'));
          const excludedSkus = Array.from(
            new Set(
              selectedRows
                .filter(
                  (row) =>
                    row.spu === product &&
                    row.week === week &&
                    row.variantType !== '标准版',
                )
                .map((row) => row.sku)
                .filter(Boolean),
            ),
          ).sort((left, right) => left.localeCompare(right, 'zh-CN'));
          return {
            week,
            rate: rates.length
              ? rates.reduce((sum, value) => sum + value, 0) / rates.length
              : null,
            threshold: thresholds.length
              ? thresholds.reduce((sum, value) => sum + value, 0) /
                thresholds.length
              : null,
            skuCount: skus.length,
            skus,
            excludedSkus,
          };
        });
        const populatedPoints = points.filter(
          (point): point is typeof point & { rate: number } =>
            point.rate != null,
        );
        const latest = populatedPoints.at(-1);
        const threshold =
          [...points].reverse().find((point) => point.threshold != null)
            ?.threshold ?? null;
        return {
          product,
          latestRate: latest?.rate ?? null,
          threshold,
          overThresholdWeeks: points.filter(
            (point) =>
              point.rate != null &&
              point.threshold != null &&
              point.rate > point.threshold,
          ).length,
          points,
        };
      }),
    };
  }

  private resolveReturnRateImportRule(
    skuCode: string,
    productName: string,
    mappings: ProductMappingDto[],
  ) {
    const exactRule = findJdSubModelRule(skuCode, configuredSubModelRules(mappings));
    const configuredMapping = exactRule ? undefined : mappings.find(
      (mapping) =>
        mapping.enabled &&
        mapping.aliasType === 'sku' &&
        mappingAliasValues(mapping.aliasValue).includes(
          normalizeMappingValue(skuCode),
        ),
    );
    const titleProduct = normalizeProductFamily(
      normalizeReturnRateProductTitle(productName),
    );
    const skuProduct = exactRule?.productId ?? configuredMapping?.productId;
    if (
      (titleProduct === 'F5S' && skuProduct === 'F5SP') ||
      (titleProduct === 'F5SP' && skuProduct === 'F5S')
    ) {
      return undefined;
    }
    if (exactRule) return exactRule;
    const normalizedProduct = normalizeProductVariant(productName);
    const modelMapping = mappings
      .filter(
        (mapping) =>
          mapping.enabled &&
          mapping.aliasType === 'model' &&
          modelMappingMatchesTitle(mapping, productName),
      )
      .sort(
        (left, right) =>
          normalizeMappingValue(right.aliasValue).length -
          normalizeMappingValue(left.aliasValue).length,
      )[0];
    const productId =
      configuredMapping?.productId ||
      modelMapping?.productId ||
      normalizedProduct.productId;
    if (!productId) return undefined;

    const catalogRules = catalogSubModelRules(mappings);
    const keywordRule = findCatalogSubModelByKeyword(
      catalogRules,
      productId,
      productName,
      configuredMapping?.aliasValue ?? '',
    );
    if (keywordRule) return keywordRule;

    const variantRules = catalogRules.filter(
      (rule) =>
        rule.productId === productId &&
        (!configuredMapping ||
          (rule.variantType === '联名款') === (configuredMapping.variantType === '联名款')),
    );
    return variantRules.length === 1 ? variantRules[0] : undefined;
  }

  async importReturnRatePeriod(
    payload: ReturnRateImportRequest,
  ): Promise<ReturnRateImportResultDto> {
    this.assertWeek(payload.week);
    if (payload.week < RETURN_RATE_CUTOVER_WEEK) {
      throw new BadRequestException(
        `${RETURN_RATE_CUTOVER_WEEK}起才允许上传新的SKU/SPU品退率`,
      );
    }
    if (!RETURN_RATE_PERIODS.includes(payload.periodDays)) {
      throw new BadRequestException('统计周期只支持7天或30天');
    }
    if (!payload.rows.length) {
      throw new BadRequestException('上传文件中没有可用的品退率记录');
    }
    if (payload.rows.length > 5000) {
      throw new BadRequestException('单次最多上传5000条品退率记录');
    }

    const data = this.store.read();
    const importedAt = new Date().toISOString();
    const fileName = payload.fileName.trim().slice(0, 180) || '未命名文件';
    const unmappedSkuCodes = new Set<string>();
    const recordsBySku = new Map<string, ReturnRateUploadRecordDto>();

    payload.rows.forEach((row) => {
      const skuCode = normalizeJdSku(row.skuCode);
      const spuCode = normalizeJdSku(row.spuCode);
      const returnRate = Number(row.returnRate);
      if (
        !skuCode ||
        !Number.isFinite(returnRate) ||
        returnRate < 0 ||
        returnRate > 1
      ) {
        return;
      }
      const rule = this.resolveReturnRateImportRule(
        skuCode,
        row.productName,
        data.productMappings,
      );
      if (!rule) {
        unmappedSkuCodes.add(skuCode);
        return;
      }
      const returnOrdersValue = Number(row.returnOrders);
      const returnOrders =
        row.returnOrders == null || !Number.isFinite(returnOrdersValue)
          ? null
          : Math.max(0, Math.round(returnOrdersValue));
      recordsBySku.set(skuCode, {
        id: randomUUID(),
        week: payload.week,
        periodDays: payload.periodDays,
        skuCode,
        spuCode,
        product: rule.productId,
        subModel: rule.subModel,
        variantType: rule.variantType === '联名款' ? '联名款' : '标准版',
        productName: row.productName.trim(),
        returnRate,
        returnOrders,
        topReason: row.topReason.trim(),
        industryLevel: row.industryLevel.trim(),
        fileName,
        importedAt,
      });
    });

    const records = Array.from(recordsBySku.values());
    if (!records.length) {
      throw new BadRequestException(
        '没有SKU匹配到当前看板映射，请先补充映射后重试',
      );
    }
    const replacedRows = await this.store.replaceReturnRateUploadPeriod(
      payload.week,
      payload.periodDays,
      records,
    );
    return {
      week: payload.week,
      periodDays: payload.periodDays,
      fileName,
      totalRows: payload.rows.length,
      importedRows: records.length,
      replacedRows,
      unmappedSkuCodes: Array.from(unmappedSkuCodes).sort(),
      importedAt,
    };
  }

  getReturnRateSnapshot(query: {
    week?: string;
    periodDays?: number;
    dimension?: string;
    product?: string;
    subModel?: string;
  }): ReturnRateSnapshotDto {
    const data = this.store.read();
    const periodDays = Number(query.periodDays ?? 30) as ReturnRatePeriodDays;
    if (!RETURN_RATE_PERIODS.includes(periodDays)) {
      throw new BadRequestException('统计周期只支持7天或30天');
    }
    const dimension = (query.dimension ?? 'spu') as ReturnRateDimension;
    if (!RETURN_RATE_DIMENSIONS.includes(dimension)) {
      throw new BadRequestException('统计维度只支持SPU或SKU');
    }
    const availableWeeks = Array.from(
      new Set([
        RETURN_RATE_CUTOVER_WEEK,
        ...data.returnRateUploadRecords.map(
          (row: ReturnRateUploadRecordDto) => row.week,
        ),
      ]),
    ).sort();
    const selectedWeek = query.week ?? availableWeeks.at(-1)!;
    this.assertWeek(selectedWeek);
    if (selectedWeek < RETURN_RATE_CUTOVER_WEEK) {
      throw new BadRequestException('42周及以前请使用历史品退率视图');
    }
    const configuredProducts = this.configuredProductIds(data).filter(
      (product) => !HIDDEN_RETURN_RATE_PRODUCTS.has(product),
    );
    const selectedProduct =
      query.product && query.product !== '全部产品'
        ? query.product
        : '全部产品';
    const selectedSubModel =
      query.subModel && query.subModel !== '全部子型号'
        ? query.subModel
        : '全部子型号';
    const periodRows = data.returnRateUploadRecords.filter(
      (row: ReturnRateUploadRecordDto) =>
        row.week === selectedWeek && row.periodDays === periodDays,
    );
    const scopedRows = periodRows.filter(
      (row: ReturnRateUploadRecordDto) =>
        configuredProducts.includes(row.product) &&
        (selectedProduct === '全部产品' || row.product === selectedProduct) &&
        (selectedSubModel === '全部子型号' ||
          row.subModel === selectedSubModel),
    );
    const catalogSubModels = indexProductSubModels(catalogSubModelRules(data.productMappings));
    const subModelsByProduct = Object.fromEntries(
      configuredProducts.map((product) => [
        product,
        [...(catalogSubModels[product] ?? [])],
      ]),
    );

    const rows: ReturnRateSnapshotRowDto[] = scopedRows
      .filter((row) => isTrackedProductWeek(row.product, row.week))
      .map((row) => ({ key: 'sku:' + row.skuCode, label: row.subModel || row.productName || row.skuCode,
        product: row.product, subModel: row.subModel, skuCode: row.skuCode, spuCode: row.spuCode,
        returnRate: row.returnRate, threshold: RETURN_RATE_DEFAULT_THRESHOLD, skuCount: 1,
        returnOrders: row.returnOrders, topReason: row.topReason, industryLevel: row.industryLevel,
        sourceSkuCodes: [row.skuCode] }));
    rows.sort(
      (left, right) =>
        right.returnRate - left.returnRate ||
        left.label.localeCompare(right.label, 'zh-CN'),
    );

    const importGroups = new Map<
      string,
      ReturnRateSnapshotDto['imports'][number]
    >();
    data.returnRateUploadRecords.forEach((row: ReturnRateUploadRecordDto) => {
      const key = `${row.week}\u0000${row.periodDays}`;
      const current = importGroups.get(key);
      if (!current || row.importedAt > current.importedAt) {
        importGroups.set(key, {
          week: row.week,
          periodDays: row.periodDays,
          fileName: row.fileName,
          importedAt: row.importedAt,
          records: current?.records ?? 1,
        });
        return;
      }
      current.records += 1;
    });
    const imports = Array.from(importGroups.values()).sort(
      (left, right) =>
        left.week.localeCompare(right.week) ||
        left.periodDays - right.periodDays,
    );

    const series = buildReturnRateSeries(data.returnRateUploadRecords, data.returnRateRecords, {
      week: selectedWeek, period: periodDays, dimension, product: selectedProduct,
      subModel: selectedSubModel, products: configuredProducts,
    });
    return {
      cutoverWeek: RETURN_RATE_CUTOVER_WEEK,
      filters: {
        availableWeeks,
        availableProducts: configuredProducts,
        subModelsByProduct,
        selectedWeek,
        selectedPeriodDays: periodDays,
        selectedDimension: dimension,
        selectedProduct,
        selectedSubModel,
      },
      imports,
      totals: {
        rows: rows.length,
        products: new Set(rows.map((row) => row.product)).size,
        spus: new Set(rows.map((row) => row.product)).size,
        skus: new Set(rows.map((row) => row.skuCode)).size,
        overThreshold: rows.filter((row) => exceedsReturnRateThreshold(row.returnRate, row.threshold))
          .length,
      },
      rows,
      series,
    };
  }

  getSnRiskAnalysis(
    weeks?: string[],
    products?: string[],
    returnCategories?: string[],
  ): SnRiskAnalysisDto {
    const data = this.store.read();
    const availableWeeks = Array.from(
      new Set(data.records.map((row) => row.week)),
    ).sort();
    const selectedWeeks = weeks?.length
      ? [...new Set(weeks.filter((week) => WEEK_PATTERN.test(week)))].sort()
      : availableWeeks;
    const selectedProducts = this.selectedProductIds(products, data);
    const selectedCategories = returnCategories?.length
      ? returnCategories.filter(
          (category) => category === '质量' || category === '软件',
        )
      : ['质量', '软件'];
    const scopedRows = data.records.filter(
      (row) =>
        selectedWeeks.includes(row.week) && isTrackedAfterSales(row) &&
        selectedProducts.includes(row.product) &&
        (row.afterSalesType === '退货' || row.afterSalesType === '换货') &&
        selectedCategories.includes(row.returnCategory) &&
        Boolean(row.actualIssue) &&
        Boolean(row.sn),
    );
    const parsedRows = scopedRows
      .map((row) => ({ row, parsed: parseSnProductionBatch(row.sn) }))
      .filter(
        (
          item,
        ): item is {
          row: AfterSalesRecordDto;
          parsed: NonNullable<ReturnType<typeof parseSnProductionBatch>>;
        } => item.parsed != null,
      );
    const productIssueTotals = parsedRows.reduce<Map<string, number>>(
      (result, { row }) => {
        const key = `${row.product}\u0000${row.returnCategory}\u0000${row.actualIssue}`;
        result.set(key, (result.get(key) ?? 0) + 1);
        return result;
      },
      new Map(),
    );

    const productResults = selectedProducts
      .map((product) => {
        const productRows = parsedRows.filter(
          ({ row }) => row.product === product,
        );
        const batchMap = productRows.reduce<
          Map<
            string,
            {
              prefixes: Set<string>;
              sns: Set<string>;
              records: number;
              issues: Map<
                string,
                {
                  issue: string;
                  category: string;
                  count: number;
                  sns: Set<string>;
                  representativeSns: Set<string>;
                }
              >;
            }
          >
        >((result, { row, parsed }) => {
          const batch = result.get(parsed.productionBatch) ?? {
            prefixes: new Set<string>(),
            sns: new Set<string>(),
            records: 0,
            issues: new Map(),
          };
          batch.prefixes.add(parsed.prefix);
          batch.sns.add(parsed.normalizedSn);
          batch.records += 1;
          const issueKey = `${row.returnCategory}\u0000${row.actualIssue}`;
          const issue = batch.issues.get(issueKey) ?? {
            issue: row.actualIssue,
            category: row.returnCategory,
            count: 0,
            sns: new Set<string>(),
            representativeSns: new Set<string>(),
          };
          issue.count += 1;
          issue.sns.add(parsed.normalizedSn);
          if (issue.representativeSns.size < 3) {
            issue.representativeSns.add(parsed.normalizedSn);
          }
          batch.issues.set(issueKey, issue);
          result.set(parsed.productionBatch, batch);
          return result;
        }, new Map());
        const batches = Array.from(batchMap.entries()).map(
          ([productionBatch, batch]) => {
            const batchShare = safeRate(batch.records, productRows.length) ?? 0;
            const issues = Array.from(batch.issues.values())
              .map((issue) => {
                const total =
                  productIssueTotals.get(
                    `${product}\u0000${issue.category}\u0000${issue.issue}`,
                  ) ?? 0;
                return {
                  issue: issue.issue,
                  category: issue.category,
                  count: issue.count,
                  uniqueSns: issue.sns.size,
                  concentration: safeRate(issue.count, total) ?? 0,
                  shareOfBatch: safeRate(issue.count, batch.records) ?? 0,
                  representativeSns: Array.from(issue.representativeSns),
                };
              })
              .sort(
                (left, right) =>
                  right.count - left.count ||
                  right.concentration - left.concentration ||
                  left.issue.localeCompare(right.issue, 'zh-CN'),
              );
            const topIssue = issues[0];
            const riskIssue = [...issues].sort(
              (left, right) =>
                SN_RISK_RANK[
                  snRiskLevel(
                    right.count,
                    right.concentration,
                    batch.records,
                    batchShare,
                  )
                ] -
                  SN_RISK_RANK[
                    snRiskLevel(
                      left.count,
                      left.concentration,
                      batch.records,
                      batchShare,
                    )
                  ] ||
                right.concentration - left.concentration ||
                right.count - left.count,
            )[0];
            const riskLevel = snRiskLevel(
              riskIssue?.count ?? 0,
              riskIssue?.concentration ?? 0,
              batch.records,
              batchShare,
            );
            return {
              productionBatch,
              snPrefixes: Array.from(batch.prefixes).sort(),
              records: batch.records,
              uniqueSns: batch.sns.size,
              batchShare,
              riskLevel,
              topIssueConcentration: topIssue?.concentration ?? 0,
              primaryIssue: topIssue
                ? {
                    issue: topIssue.issue,
                    count: topIssue.count,
                    concentration: topIssue.concentration,
                  }
                : null,
              issues,
            };
          },
        );
        batches.sort(
          (left, right) =>
            SN_RISK_RANK[right.riskLevel] - SN_RISK_RANK[left.riskLevel] ||
            right.productionBatch.localeCompare(left.productionBatch),
        );
        return {
          product,
          records: productRows.length,
          uniqueSns: new Set(
            productRows.map(({ parsed }) => parsed.normalizedSn),
          ).size,
          productionBatches: batches.length,
          highRiskGroups: batches.filter((batch) => batch.riskLevel === '高危')
            .length,
          batches,
        };
      })
      .filter((product) => product.records > 0);
    const allBatches = productResults.flatMap((product) => product.batches);

    return {
      selectedWeeks,
      availableWeeks,
      selectedProducts,
      scope: {
        returnCategories: selectedCategories,
        afterSalesTypes: ['退货', '换货'],
        batchRule: 'SN 第5-6位为生产年份，第7-8位为生产周',
        concentrationRule:
          '该问题在此生产批次的条数 ÷ 当前筛选范围内该产品该问题总条数；越高说明该问题越集中发生在此批次。例如共14条，其中9条来自本批次，集中率为64.29%',
      },
      totals: {
        products: productResults.length,
        productionBatches: allBatches.length,
        records: parsedRows.length,
        uniqueSns: new Set(parsedRows.map(({ parsed }) => parsed.normalizedSn))
          .size,
        highRiskGroups: allBatches.filter((batch) => batch.riskLevel === '高危')
          .length,
        unparsedSns: scopedRows.length - parsedRows.length,
      },
      products: productResults,
    };
  }

  getAfterSalesRecords(query: {
    page?: string;
    pageSize?: string;
    week?: string;
    weeks?: string;
    product?: string;
    products?: string;
    productModel?: string;
    sku?: string;
    afterSalesType?: string;
    afterSalesTypes?: string;
    platform?: string;
    platforms?: string;
    returnCategory?: string;
    returnCategories?: string;
    returnReason?: string;
    actualIssue?: string;
    productionBatch?: string;
    keyword?: string;
    dateFrom?: string;
    dateTo?: string;
    sortBy?: string;
    sortOrder?: 'asc' | 'desc';
    standardOnly?: string;
    trackingOnly?: string;
  }): AfterSalesPageDto {
    const page = Math.max(1, Number(query.page) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(query.pageSize) || 20));
    const rows = this.filterAfterSalesRecords(query);
    const total = rows.length;
    const start = (page - 1) * pageSize;
    return {
      items: rows.slice(start, start + pageSize).map((row) => ({
        ...row, improvement: matchImprovement(row, this.store.read().improvementHistories ?? [],
          this.store.read().productMappings),
      })),
      page,
      pageSize,
      total,
      totalPages: Math.max(1, Math.ceil(total / pageSize)),
      stats: {
        returns: rows.filter((row) => row.afterSalesType === '退货').length,
        qualityReturnExchanges: rows.filter(
          (row) => isReturnOrExchange(row) && row.returnCategory === '质量',
        ).length,
      },
    };
  }

  getPostImprovementIssueOptions(product: string): string[] {
    if (!product || !this.configuredProductIds(this.store.read()).includes(product)) {
      throw new BadRequestException('请选择有效产品');
    }
    return [...new Set(this.store.read().records
      .filter((row) => row.product === product && row.afterSalesType === '退货')
      .map((row) => row.actualIssue.trim())
      .filter(Boolean))].sort((left, right) => left.localeCompare(right, 'zh-CN'));
  }

  getPostImprovementReturns(query: {
    product: string;
    issue: string;
    improvementWeek: string;
    page?: string;
    pageSize?: string;
  }): PostImprovementReturnsDto {
    const product = query.product?.trim();
    const issue = query.issue?.trim();
    const threshold = parseImprovementSnThreshold(query.improvementWeek ?? '');
    if (!product || !this.configuredProductIds(this.store.read()).includes(product)) {
      throw new BadRequestException('请选择有效产品');
    }
    if (!issue) throw new BadRequestException('请选择问题');
    if (!threshold) throw new BadRequestException('改善 SN 格式无效，请输入如 2645 或完整 SN');

    const data = this.store.read();
    const matchingReturns = data.records.filter((row) =>
      row.product === product &&
      row.afterSalesType === '退货' &&
      row.actualIssue.trim() === issue,
    );
    const latestWeek = data.records.map((row) => row.week).filter(Boolean).sort().at(-1) ?? null;
    const afterBatch: AfterSalesRecordDto[] = [];
    let earlierBatchReturns = 0;
    let unknownBatchReturns = 0;
    for (const row of matchingReturns) {
      const parsed = parseSnProductionBatch(row.sn);
      if (!parsed) {
        unknownBatchReturns += 1;
        continue;
      }
      const isLaterBatch = parsed.productionBatch > threshold.cutoffWeek;
      const isLaterSerial = threshold.serialNumber !== undefined &&
        parsed.productionBatch === threshold.cutoffWeek &&
        (parseSnSerialNumber(row.sn) ?? -1) > threshold.serialNumber;
      if (isLaterBatch || isLaterSerial) afterBatch.push(row);
      else earlierBatchReturns += 1;
    }
    afterBatch.sort((left, right) => right.date.localeCompare(left.date) || right.id.localeCompare(left.id));
    const weeklyCountMap = new Map<string, number>();
    for (const row of afterBatch) {
      weeklyCountMap.set(row.week, (weeklyCountMap.get(row.week) ?? 0) + 1);
    }
    const weeklyCounts = [...weeklyCountMap]
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([week, count]) => ({ week, count }));
    const page = Math.max(1, Number(query.page) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(query.pageSize) || 20));
    return {
      product,
      issue,
      cutoffWeek: threshold.cutoffWeek,
      latestWeek,
      totalReturns: matchingReturns.length,
      afterBatchReturns: afterBatch.length,
      earlierBatchReturns,
      unknownBatchReturns,
      weeklyCounts,
      items: afterBatch.slice((page - 1) * pageSize, page * pageSize),
      page,
      pageSize,
      totalPages: Math.max(1, Math.ceil(afterBatch.length / pageSize)),
    };
  }

  getFilterOptions(): QualityFilterOptionsDto {
    const data = this.store.read();
    if (this.filterCache?.records.deref() === data.records && this.filterCache.mappings.deref() === data.productMappings) {
      return this.filterCache.value;
    }
    const configuredRules = configuredSubModelRules(data.productMappings);
    const values = {
      weeks: new Set<string>(),
      productModels: new Set<string>(),
      skus: new Set<string>(),
      subModelsByProduct: new Map<string, Set<string>>(),
      afterSalesTypes: new Set<string>(),
      platforms: new Set<string>(),
      returnCategories: new Set<string>(),
      returnReasons: new Set<string>(),
    };
    let minDate = '';
    let maxDate = '';
    data.records.forEach((row) => {
      if (row.week) values.weeks.add(row.week);
      if (row.productModel) values.productModels.add(row.productModel);
      if (row.sku) {
        const canonical = recordSubModel(row, configuredRules);
        values.skus.add(canonical);
        const subModels =
          values.subModelsByProduct.get(row.product) ?? new Set<string>();
        subModels.add(canonical);
        values.subModelsByProduct.set(row.product, subModels);
      }
      if (row.afterSalesType) values.afterSalesTypes.add(row.afterSalesType);
      if (row.platform) values.platforms.add(row.platform);
      if (row.returnCategory) values.returnCategories.add(row.returnCategory);
      if (row.returnReason) values.returnReasons.add(row.returnReason);
      if (row.date && (!minDate || row.date < minDate)) minDate = row.date;
      if (row.date && (!maxDate || row.date > maxDate)) maxDate = row.date;
    });
    Object.entries(indexProductSubModels(catalogSubModelRules(data.productMappings))).forEach(([product, configured]) => {
      const subModels =
        values.subModelsByProduct.get(product) ?? new Set<string>();
      configured.forEach((subModel) => {
        subModels.add(subModel);
        values.skus.add(subModel);
      });
      values.subModelsByProduct.set(product, subModels);
    });
    const sorted = (items: Set<string>) =>
      Array.from(items).sort((left, right) =>
        left.localeCompare(right, 'zh-CN'),
      );
    const result = {
      weeks: sorted(values.weeks).reverse(),
      products: this.configuredProductIds(data),
      productModels: sorted(values.productModels),
      skus: sorted(values.skus),
      subModelsByProduct: Object.fromEntries(
        Array.from(values.subModelsByProduct, ([product, subModels]) => [
          product,
          sorted(subModels),
        ]),
      ),
      afterSalesTypes: sorted(values.afterSalesTypes),
      platforms: sorted(values.platforms),
      returnCategories: sorted(values.returnCategories),
      returnReasons: sorted(values.returnReasons),
      dateRange: {
        min: minDate,
        max: maxDate,
      },
    };
    this.filterCache = { records: new WeakRef(data.records), mappings: new WeakRef(data.productMappings), value: result };
    return result;
  }

  getSampleShipmentRecords(query: {
    page?: string;
    pageSize?: string;
    product?: string;
    issueType?: string;
    sender?: string;
    recipient?: string;
    keyword?: string;
    dateFrom?: string;
    dateTo?: string;
    sortBy?: string;
    sortOrder?: 'asc' | 'desc';
  }): SampleShipmentPageDto {
    const page = Math.max(1, Number(query.page) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(query.pageSize) || 20));
    const rows = this.filterSampleShipmentRecords(query);
    const total = rows.length;
    const start = (page - 1) * pageSize;
    return {
      items: rows.slice(start, start + pageSize),
      page,
      pageSize,
      total,
      totalPages: Math.max(1, Math.ceil(total / pageSize)),
      stats: {
        totalQuantity: rows.reduce((sum, row) => sum + row.quantity, 0),
        withAnalysis: rows.filter((row) => row.analysisProgress.trim()).length,
        withAttachment: rows.filter((row) => row.attachments.length > 0).length,
      },
    };
  }

  getSampleShipmentFilterOptions(): SampleShipmentFilterOptionsDto {
    const rows = this.store.read().sampleShipmentRecords;
    const unique = (values: string[]) =>
      Array.from(new Set(values.filter(Boolean))).sort((left, right) =>
        left.localeCompare(right, 'zh-CN'),
      );
    const dates = rows
      .map((row) => row.updatedAt.slice(0, 10))
      .filter(Boolean)
      .sort();
    return {
      products: unique(rows.map((row) => row.product)),
      issueTypes: unique(rows.map((row) => row.issueType)),
      senders: unique(rows.map((row) => row.sender)),
      recipients: unique(rows.map((row) => row.recipient)),
      dateRange: {
        min: dates[0] ?? '',
        max: dates.at(-1) ?? '',
      },
    };
  }

  async getSampleShipmentRecordLink(recordId: string) {
    const exists = this.store
      .read()
      .sampleShipmentRecords.some((row) => row.id === recordId);
    if (!exists) throw new NotFoundException('未找到该样机寄送记录');
    const url = await this.feishu.getSampleShipmentRecordLink(recordId);
    if (!url) throw new NotFoundException('未能生成飞书原表记录链接');
    return { url };
  }

  async downloadSampleShipmentAttachment(recordId: string, fileToken: string) {
    const record = this.store
      .read()
      .sampleShipmentRecords.find((row) => row.id === recordId);
    if (!record) throw new NotFoundException('未找到该样机寄送记录');
    const attachment = record.attachments.find(
      (item) => item.fileToken === fileToken,
    );
    if (!attachment) {
      throw new NotFoundException('该附件不属于当前样机寄送记录');
    }
    return this.feishu.downloadSampleShipmentAttachment(recordId, fileToken);
  }

  exportAfterSalesRecords(query: {
    week?: string;
    product?: string;
    productModel?: string;
    sku?: string;
    afterSalesType?: string;
    afterSalesTypes?: string;
    platform?: string;
    platforms?: string;
    returnCategory?: string;
    returnCategories?: string;
    returnReason?: string;
    keyword?: string;
    dateFrom?: string;
    dateTo?: string;
  }) {
    const rows = this.filterAfterSalesRecords(query);
    const headers = [
      '周别',
      '入仓日期',
      '售后类型',
      '产品',
      '商品型号',
      '订单号',
      'SN码',
      '平台',
      '产品线',
      '退货类型',
      '退货原因',
      '实际备注',
      'SKU',
      '客户退因',
      '数据来源',
    ];
    const values = rows.map((row) => [
      row.week,
      row.date,
      row.afterSalesType,
      row.product,
      row.productModel,
      row.orderNo,
      row.sn,
      row.platform,
      row.productLine,
      row.returnCategory,
      row.returnReason,
      row.actualIssue,
      row.sku,
      row.customerReason,
      row.source,
    ]);
    const worksheet = XLSX.utils.aoa_to_sheet([headers, ...values]);
    for (let rowNumber = 2; rowNumber <= values.length + 1; rowNumber += 1) {
      for (const column of ['F', 'G', 'M']) {
        const cell = worksheet[`${column}${rowNumber}`];
        if (cell) {
          cell.t = 's';
          cell.z = '@';
        }
      }
    }
    worksheet['!cols'] = [
      { wch: 12 },
      { wch: 12 },
      { wch: 10 },
      { wch: 14 },
      { wch: 18 },
      { wch: 22 },
      { wch: 20 },
      { wch: 10 },
      { wch: 12 },
      { wch: 12 },
      { wch: 18 },
      { wch: 24 },
      { wch: 16 },
      { wch: 48 },
      { wch: 14 },
    ];
    worksheet['!autofilter'] = { ref: `A1:O${values.length + 1}` };
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, '售后明细');
    return {
      buffer: XLSX.write(workbook, {
        type: 'buffer',
        bookType: 'xlsx',
      }) as Buffer,
      count: rows.length,
    };
  }

  async getMonthlyDashboard(month: string, products?: string[], platform?: string, sku?: string): Promise<MonthlyDashboardDto> {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new BadRequestException('月份格式应为 YYYY-MM');
    const data = this.store.read();
    const configured = configuredSubModelRules(data.productMappings);
    const selectedProducts = this.selectedProductIds(products, data).filter((product) =>
      !sku || catalogSubModelRules(data.productMappings).some((rule) => rule.productId === product &&
        rule.subModel === canonicalSubModel(product, sku, configured)));
    const previousMonthValue = shiftMonth(month, -1);
    const trendMonths = Array.from({ length: 6 }, (_, index) => shiftMonth(month, index - 5));
    const salesWeeks = [...new Set(trendMonths.flatMap(weeksIntersectingMonth))];
    const scopedSales = await this.resolveSales(data, salesWeeks, selectedProducts, platform, sku);
    const activeProducts = selectedProducts.filter((product) => weeksIntersectingMonth(month).some((week) => weekMonthWeight(week, month, product) > 0));
    const filterRows = (targetMonth: string) => data.records.filter((row) =>
      (row.date?.slice(0, 7) || row.month) === targetMonth && selectedProducts.includes(row.product) && isTrackedAfterSales(row) &&
      (!sku || recordSubModel(row, configured) === canonicalSubModel(row.product, sku, configured)) &&
      (!platform || platform === '全部平台' || row.platform === platform));
    const summarize = (targetMonth: string) => {
      const rows = filterRows(targetMonth);
      const qualityReturnExchanges = rows.filter((row) => isReturnOrExchange(row) && row.returnCategory === '质量').length;
      const sales = monthlyAllocatedSales(scopedSales.values, targetMonth, selectedProducts);
      return { qualityReturnExchanges, sales, qualityReturnExchangeRate: safeRate(qualityReturnExchanges, sales) };
    };
    const currentRows = filterRows(month);
    return {
      month, previousMonth: previousMonthValue, selectedSku: sku ?? '', activeProducts,
      trackingNote: selectedProducts.includes('K5') ? 'K5自2026-W38（9月14日）起停追；仅统计此前入仓记录和有效周销量，历史仍可查询。' : '',
      salesSource: { ...scopedSales.source, message: '销量按周销量与当月重叠天数/7分摊估算；缺失或异常分母的比率留空。' },
      availableMonths: [...new Set(data.records.map((row) => row.date?.slice(0, 7) || row.month))].sort().reverse(),
      totals: summarize(month), previous: summarize(previousMonthValue),
      trend: trendMonths.map((targetMonth) => ({ month: targetMonth, ...summarize(targetMonth) })),
      products: activeProducts.map((product) => {
        const rows = currentRows.filter((row) => row.product === product && isReturnOrExchange(row));
        const counts = new Map<string, number>();
        rows.forEach((row) => counts.set(row.returnCategory || '未分类', (counts.get(row.returnCategory || '未分类') ?? 0) + 1));
        return { product, qualityReturnExchanges: rows.filter((row) => row.returnCategory === '质量').length,
          distribution: [...counts].map(([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value) };
      }),
      qualityIssues: groupRows(currentRows.filter((row) => isReturnOrExchange(row) && row.returnCategory === '质量')),
      softwareIssues: groupRows(currentRows.filter((row) => isReturnOrExchange(row) && row.returnCategory === '软件')),
    };
  }

  async getProductAnalysis(
    product: string,
    week: string,
    requestedWeeks?: string[],
    month?: string,
    platform?: string,
  ): Promise<ProductAnalysisDto> {
    this.assertWeek(week);
    const data = this.store.read();
    if (!this.configuredProductIds(data).includes(product)) {
      throw new BadRequestException(`不支持的产品：${product}`);
    }
    if (month && !/^\d{4}-\d{2}$/.test(month)) {
      throw new BadRequestException('月份格式应为 YYYY-MM');
    }

    const allWeeks = Array.from(
      new Set(data.records.map((row) => row.week)),
    ).sort();
    const legacyMode = !month && !requestedWeeks?.length;
    const availableWeeks = month
      ? weeksIntersectingMonth(month)
      : requestedWeeks?.length
        ? [...new Set(requestedWeeks)].sort()
        : allWeeks.filter((item) => item <= week).slice(-8);
    availableWeeks.forEach((targetWeek) => this.assertWeek(targetWeek));

    const anchorWeek = availableWeeks.at(-1) ?? week;
    const previous = previousWeek(anchorWeek);
    const previousMonthValue = month ? shiftMonth(month, -1) : undefined;
    const previousWeeks = month
      ? weeksIntersectingMonth(previousMonthValue!)
      : legacyMode
        ? [previous]
        : previousPeriod(availableWeeks);
    const salesWeeks = [...new Set([...availableWeeks, ...previousWeeks])];
    const scopedSales = await this.resolveSales(
      data,
      salesWeeks,
      [product],
      platform,
    );

    const filterRows = (targetWeeks: string[], targetMonth?: string) =>
      data.records.filter(
        (row) =>
          row.product === product && isTrackedAfterSales(row) &&
          (!platform || platform === '全部平台' || row.platform === platform) &&
          (targetMonth
            ? (row.date?.slice(0, 7) || row.month) === targetMonth
            : targetWeeks.includes(row.week)),
      );
    const calculateSales = (targetWeeks: string[], targetMonth?: string) => {
      return targetMonth ? monthlyAllocatedSales(scopedSales.values, targetMonth, [product])
        : this.sumSales(scopedSales.values, targetWeeks.filter((value) => isTrackedProductWeek(product, value)), [product]);
    };
    const summarize = (targetWeeks: string[], targetMonth?: string) => {
      const rows = filterRows(targetWeeks, targetMonth);
      const returnRows = rows.filter((row) => row.afterSalesType === '退货');
      const qualityReturnExchanges = rows.filter((row) =>
        isReturnOrExchange(row) && row.returnCategory === '质量',
      ).length;
      const softwareReturnExchanges = rows.filter(
        (row) =>
          isReturnOrExchange(row) &&
          row.returnCategory === '软件',
      ).length;
      const issueReturnExchanges =
        qualityReturnExchanges + softwareReturnExchanges;
      const sales = calculateSales(targetWeeks, targetMonth);
      return {
        feedbacks: rows.length,
        returns: returnRows.length,
        qualityReturnExchanges,
        softwareReturnExchanges,
        issueReturnExchanges,
        sales,
        qualityReturnExchangeRate: safeRate(qualityReturnExchanges, sales),
        issueReturnExchangeRate: safeRate(issueReturnExchanges, sales),
      };
    };

    const currentRows = filterRows(availableWeeks, month);
    const relevantIssues = data.issues.filter(
      (issue) =>
        issue.product === product && availableWeeks.includes(issue.week),
    );
    const problemRows = currentRows.filter(
      (row) =>
        isReturnOrExchange(row) && (row.returnCategory === '质量' || row.returnCategory === '软件') &&
        Boolean(row.actualIssue),
    );
    const issueTotals = problemRows.reduce<Record<string, number>>(
      (result, row) => {
        result[row.actualIssue] = (result[row.actualIssue] ?? 0) + 1;
        return result;
      },
      {},
    );
    const issueNames = Object.keys(issueTotals).sort(
      (left, right) =>
        issueTotals[right] - issueTotals[left] ||
        left.localeCompare(right, 'zh-CN'),
    );
    const defaultIssueNames = issueNames.slice(0, 8);
    const currentReturnExchangeRows = currentRows.filter(isReturnOrExchange);
    const returnDistribution = Object.entries(
      currentReturnExchangeRows.reduce<Record<string, number>>(
        (result, row) => {
          const name = row.returnCategory || '未分类';
          result[name] = (result[name] ?? 0) + 1;
          return result;
        },
        {},
      ),
    )
      .map(([name, value]) => ({ name, value }))
      .sort((left, right) => right.value - left.value);

    return {
      product,
      week: anchorWeek,
      previousWeek: previous,
      salesSource: scopedSales.source,
      scope: {
        mode: month ? 'month' : 'week',
        weeks: availableWeeks,
        month: month ?? null,
        platform: platform && platform !== '全部平台' ? platform : null,
      },
      totals: summarize(availableWeeks, month),
      previous: summarize(previousWeeks, previousMonthValue),
      issueNames,
      defaultIssueNames,
      problemTrend: availableWeeks.map((targetWeek) => {
        const values: Record<string, string | number> = { week: targetWeek };
        for (const issueName of issueNames) {
          values[issueName] = problemRows.filter(
            (row) => row.week === targetWeek && row.actualIssue === issueName,
          ).length;
        }
        return values as ProductAnalysisDto['problemTrend'][number];
      }),
      salesByWeek: Object.fromEntries(
        availableWeeks.map((targetWeek) => [
          targetWeek,
          scopedSales.values[targetWeek]?.[product] == null ? null : Number(scopedSales.values[targetWeek][product]) * (month ? weekMonthWeight(targetWeek, month, product) : 1),
        ]),
      ),
      returnDistribution,
      returnTrend: availableWeeks.map((targetWeek) => {
        const rows = currentReturnExchangeRows.filter(
          (row) => row.week === targetWeek,
        );
        const quality = rows.filter(
          (row) =>
            row.returnCategory === '质量',
        ).length;
        const software = rows.filter(
          (row) =>
            row.returnCategory === '软件',
        ).length;
        return {
          week: targetWeek,
          quality,
          software,
          other: rows.length - quality - software,
        };
      }),
      issues: relevantIssues.sort(
        (left, right) => right.returns - left.returns,
      ),
    };
  }

  async getWeeklySales(week: string) {
    this.assertWeek(week);
    const data = this.store.read();
    const products = this.configuredProductIds(data);
    const warehouseResult = await this.loadWarehouseSalesPreview(
      data,
      week,
      products,
    );
    return this.buildSalesPreview(week, data, warehouseResult).map((item) => ({
      ...item,
      status: item.salesQuantity == null ? 'missing' : 'saved',
    }));
  }

  async saveWeeklySales(week: string, payload: WeeklySalesSaveRequest) {
    this.assertWeek(week);
    if (!payload?.items || !Array.isArray(payload.items)) {
      throw new BadRequestException('items 必须是数组');
    }
    const configuredProducts = this.configuredProductIds();
    const mappings = this.store.read().productMappings;
    const configured = configuredSubModelRules(mappings);
    const subModels = indexProductSubModels(catalogSubModelRules(mappings));
    for (const item of payload.items) {
      if ((item.popQuantity ?? 0) !== 0 || Object.values(item.popBySubModel ?? {}).some((value) => value !== 0)) {
        throw new BadRequestException('本看板不接收POP销量');
      }
      if (!configuredProducts.includes(item.productId)) {
        throw new BadRequestException(`不支持的产品：${item.productId}`);
      }
      if (
        item.salesQuantity != null &&
        (!Number.isInteger(item.salesQuantity) || item.salesQuantity < 0)
      ) {
        throw new BadRequestException(
          `${item.productId} 销量必须为非负整数或空值`,
        );
      }
      for (const [label, value] of [
        ['京东自营销量', item.selfOperatedQuantity],
        ['京东 POP 销量', item.popQuantity],
      ] as const) {
        if (value != null && (!Number.isInteger(value) || value < 0)) {
          throw new BadRequestException(
            `${item.productId} ${label}必须为非负整数或空值`,
          );
        }
      }
      for (const [channelLabel, channelTotal, subModelValues] of [
        ['京东自营', item.selfOperatedQuantity, item.selfOperatedBySubModel],
        ['京东 POP', item.popQuantity, item.popBySubModel],
      ] as const) {
        if (!subModelValues) continue;
        for (const [subModel, quantity] of Object.entries(subModelValues)) {
          const canonical = canonicalSubModel(item.productId, subModel, configured);
          if (
            !(subModels[item.productId] ?? []).includes(canonical)
          ) {
            throw new BadRequestException(
              `${item.productId} 不支持子型号：${subModel}`,
            );
          }
          if (!Number.isInteger(quantity) || quantity < 0) {
            throw new BadRequestException(
              `${item.productId}/${subModel} ${channelLabel}销量必须为非负整数`,
            );
          }
        }
        const subModelTotal = Object.values(subModelValues).reduce(
          (sum, quantity) => sum + quantity,
          0,
        );
        if (subModelTotal !== channelTotal) {
          throw new BadRequestException(
            `${item.productId} 子型号销量之和必须等于${channelLabel}销量`,
          );
        }
      }
      const hasSourceBreakdown =
        item.selfOperatedQuantity !== undefined ||
        item.popQuantity !== undefined;
      const calculatedSales = hasSourceBreakdown
        ? (item.selfOperatedQuantity ?? null)
        : item.salesQuantity;
      if (item.salesQuantity !== calculatedSales) {
        throw new BadRequestException(
          `${item.productId} 本周销量必须等于京东自营销量，POP 不参与统计`,
        );
      }
    }

    await this.store.saveWeeklySales(
      week,
      payload.items.map((item) => {
        const hasSourceBreakdown =
          item.selfOperatedQuantity !== undefined ||
          item.popQuantity !== undefined;
        const selfOperatedQuantity = hasSourceBreakdown
          ? (item.selfOperatedQuantity ?? null)
          : item.salesQuantity;
        return {
          productId: item.productId,
          selfOperatedQuantity,
          selfOperatedBySubModel: item.selfOperatedBySubModel
            ? Object.fromEntries(
                Object.entries(item.selfOperatedBySubModel).map(
                  ([subModel, quantity]) => [
                    canonicalSubModel(item.productId, subModel, configured),
                    quantity,
                  ],
                ),
              )
            : undefined,
          popQuantity: null,
          popBySubModel: undefined,
          salesQuantity: selfOperatedQuantity,
          note: item.note,
        };
      }),
    );
    return this.getWeeklySales(week);
  }

  async updateIssue(issueId: string, patch: Partial<TopIssueDto>) {
    const issues = await this.store.mutateIssueProgress((draft) => {
      const index = draft.issues.findIndex((issue) => issue.id === issueId);
      if (index < 0) throw new NotFoundException('未找到该问题记录');
      const current = draft.issues[index];
      draft.issues[index] = {
        ...current,
        status: patch.status ?? current.status,
        nature: patch.nature ?? current.nature,
        summary: patch.summary ?? current.summary,
        improvementSn: patch.improvementSn ?? current.improvementSn,
        note: patch.note ?? current.note,
      };
    });
    const updated = issues.find((issue) => issue.id === issueId);
    if (updated) await this.ensureWeeklyImprovementReport(updated.week);
    return updated;
  }

  async saveIssueProgress(payload: ProductIssueProgressRequest) {
    this.assertWeek(payload.week);
    const data = this.store.read();
    if (!this.configuredProductIds(data).includes(payload.product)) {
      throw new BadRequestException(`不支持的产品：${payload.product}`);
    }
    if (!payload.issue?.trim()) {
      throw new BadRequestException('问题名称不能为空');
    }
    const issueName = payload.issue.trim();
    const issues = await this.store.mutateIssueProgress((draft) => {
      const existing = draft.issues.find(
        (item) =>
          item.week === payload.week &&
          item.product === payload.product &&
          item.issue === issueName,
      );
      if (existing) {
        existing.summary = payload.summary.trim();
        return;
      }
      const returns = draft.records.filter(
        (row) =>
          row.week === payload.week &&
          row.product === payload.product &&
          isIssueReturnExchange(row, draft.productMappings) &&
          row.actualIssue === issueName,
      ).length;
      draft.issues.push({
        id: `local-${randomUUID()}`,
        week: payload.week,
        product: payload.product,
        issue: issueName,
        returns,
        status: '分析中',
        nature: '本周TOP',
        summary: payload.summary.trim(),
        improvementSn: '',
        note: '',
      });
    });
    await this.ensureWeeklyImprovementReport(payload.week);
    return issues.find(
      (item) =>
        item.week === payload.week &&
        item.product === payload.product &&
        item.issue === issueName,
    );
  }

  async getWeeklyDashboard(
    weekSelection: string | string[],
    products?: string[],
    platform?: string,
    returnCategory?: string,
    sku?: string,
  ): Promise<WeeklyDashboardDto> {
    const weeks = [
      ...new Set(
        Array.isArray(weekSelection) ? weekSelection : [weekSelection],
      ),
    ]
      .filter(Boolean)
      .sort();
    if (!weeks.length) throw new BadRequestException('请至少选择一个周次');
    weeks.forEach((week) => this.assertWeek(week));
    const data = this.store.read();
    const selectedProducts = this.selectedProductIds(products, data);
    const configured = configuredSubModelRules(data.productMappings);
    const currentRows = data.records.filter(
      (row) =>
        weeks.includes(row.week) && isTrackedAfterSales(row) &&
        selectedProducts.includes(row.product) &&
        (!sku || recordSubModel(row, configured) === canonicalSubModel(row.product, sku, configured)) &&
        (!platform || platform === '全部平台' || row.platform === platform) &&
        (!returnCategory ||
          returnCategory === '全部问题类型' ||
          row.returnCategory === returnCategory),
    );
    const previousWeeks = previousPeriod(weeks);
    const scopedSales = await this.resolveSales(
      data,
      [...new Set([...weeks, ...previousWeeks])],
      selectedProducts,
      platform,
      sku,
    );
    const selectedSalesPlatform = this.salesPlatform(platform);
    const previousRows = data.records.filter(
      (row) =>
        previousWeeks.includes(row.week) && isTrackedAfterSales(row) &&
        selectedProducts.includes(row.product) &&
        (!sku || recordSubModel(row, configured) === canonicalSubModel(row.product, sku, configured)) &&
        (!platform || platform === '全部平台' || row.platform === platform) &&
        (!returnCategory ||
          returnCategory === '全部问题类型' ||
          row.returnCategory === returnCategory),
    );

    const summarize = (rows: typeof currentRows, targetWeeks: string[]) => {
      const qualityReturnExchanges = rows.filter(
        (row) => isReturnOrExchange(row) && row.returnCategory === '质量',
      ).length;
      // Newly configured products can be visible before their first sales
      // entry exists. They should not make a legacy aggregate blank until
      // the product has actual records or a sales row to account for.
      const salesProducts = selectedProducts.filter(
        (product) =>
          targetWeeks.some((targetWeek) =>
            Object.prototype.hasOwnProperty.call(
              data.sales[targetWeek] ?? {},
              product,
            ),
          ) ||
          targetWeeks.some(
            (targetWeek) =>
              Number(scopedSales.values[targetWeek]?.[product] ?? 0) > 0,
          ) ||
          rows.some((row) => row.product === product),
      );
      const sales = salesProducts.length
        ? this.sumSales(scopedSales.values, targetWeeks, salesProducts)
        : null;
      return {
        feedbacks: rows.length,
        softwareReturnExchanges: rows.filter((row) => isReturnOrExchange(row) && row.returnCategory === '软件').length,
        returns: rows.filter((row) => row.afterSalesType === '退货').length,
        exchanges: rows.filter((row) => row.afterSalesType === '换货').length,
        qualityReturnExchanges,
        sales,
        qualityReturnExchangeRate: safeRate(qualityReturnExchanges, sales),
      };
    };

    return {
      week: weeks.at(-1) as string,
      weeks,
      previousWeeks,
      salesSource: scopedSales.source,
      totals: summarize(currentRows, weeks),
      previous: summarize(previousRows, previousWeeks),
      products: selectedProducts.filter((productId) => weeks.some((value) => isTrackedProductWeek(productId, value))).map((productId) => {
        const qualityReturnExchanges = currentRows.filter(
          (row) =>
            row.product === productId &&
            isReturnOrExchange(row) &&
            row.returnCategory === '质量',
        ).length;
        const salesQuantity = this.sumSales(scopedSales.values, weeks, [
          productId,
        ]);
        const selfOperatedValues = weeks.filter((value) => isTrackedProductWeek(productId, value)).map((targetWeek) => {
          const breakdown = data.salesBreakdown[targetWeek]?.[productId];
          if (!sku) return breakdown?.selfOperatedQuantity;
          const canonical = canonicalSubModel(productId, sku);
          return breakdown?.selfOperatedBySubModel &&
            Object.prototype.hasOwnProperty.call(
              breakdown.selfOperatedBySubModel,
              canonical,
            )
            ? breakdown.selfOperatedBySubModel[canonical]
            : null;
        });
        const selfOperatedQuantity =
          selectedSalesPlatform !== '京东' ||
          selfOperatedValues.some((value) => value == null)
            ? null
            : selfOperatedValues.reduce<number>(
                (sum, value) => sum + Number(value),
                0,
              );
        const popQuantity = null;
        const qualityReturnExchangeRate = safeRate(
          qualityReturnExchanges,
          salesQuantity,
        );
        return {
          productId,
          salesQuantity,
          selfOperatedQuantity,
          popQuantity,
          qualityReturnExchanges,
          qualityReturnExchangeRate,
          highFrequency:
            qualityReturnExchangeRate != null &&
            qualityReturnExchangeRate > HIGH_FREQUENCY_THRESHOLD,
          revision:
            selectedSalesPlatform === '京东'
              ? Math.max(
                  ...weeks.map(
                    (targetWeek) =>
                      data.revisions[targetWeek]?.[productId] ?? 0,
                  ),
                )
              : 0,
        };
      }),
      distributions: selectedProducts.map((product) => {
        const rows = currentRows.filter(
          (row) => row.product === product && isReturnOrExchange(row),
        );
        const items = Object.entries(
          rows.reduce<Record<string, number>>((result, row) => {
            const name = row.returnCategory || '未分类';
            result[name] = (result[name] ?? 0) + 1;
            return result;
          }, {}),
        )
          .map(([name, value]) => ({ name, value }))
          .sort((left, right) => right.value - left.value);
        return {
          product,
          total: rows.length,
          items,
        };
      }),
      qualityIssues: groupRows(
        currentRows.filter(
          (row) => isReturnOrExchange(row) && row.returnCategory === '质量',
        ),
      ),
      softwareIssues: groupRows(
        currentRows.filter(
          (row) => isReturnOrExchange(row) && row.returnCategory === '软件',
        ),
      ),
    };
  }

  async getRefurbComparison(filters: {
    weeks?: string[];
    products?: string[];
    sku?: string;
    category?: string;
  }): Promise<RefurbComparisonDto> {
    let data = this.store.read();
    if (
      data.refurbishmentRecords.length === 0 &&
      this.cloud?.isSheetConfigured()
    ) {
      await this.syncSource('refurb-sheet');
      data = this.store.read();
    }
    const issueMappings = data.issueMappings ?? [];
    const refurbishmentRecords = data.refurbishmentRecords.map((row) => {
      const normalized = normalizeProductVariant(
        row.productModel || row.product,
      );
      const product = normalized.matched ? normalized.productId : row.product;
      return {
        ...row,
        product,
        sku: canonicalSubModel(product, row.sku || row.productModel),
      };
    });
    const afterSalesRecords = data.records.map((row) => ({
      ...row,
      sku: canonicalSubModel(row.product, row.sku || row.productModel),
    }));
    const refurbishmentWeeks = Array.from(
      new Set(refurbishmentRecords.map((row) => row.week)),
    )
      .filter(Boolean)
      .sort();
    const afterSalesWeeks = Array.from(
      new Set(afterSalesRecords.map((row) => row.week)),
    )
      .filter(Boolean)
      .sort();
    const availableWeeks = Array.from(
      new Set([...refurbishmentWeeks, ...afterSalesWeeks]),
    ).sort();
    const availableProducts = Array.from(
      new Set([
        ...refurbishmentRecords.map((row) => row.product),
        ...afterSalesRecords.map((row) => row.product),
      ]),
    )
      .filter((product) => product && !product.startsWith('__UNMAPPED__:'))
      .sort();
    const availableCategories = Array.from(
      new Set(refurbishmentRecords.map((row) => row.category).filter(Boolean)),
    ).sort();
    // This dashboard is intentionally a single-week snapshot. Refurbishment
    // input and defect denominators vary by week and must never be merged.
    const selectedWeeks = filters.weeks?.length
      ? filters.weeks.slice(-1)
      : availableWeeks.slice(-1);
    const selectedProducts = filters.products?.length
      ? filters.products
      : availableProducts;
    const selectedSku = filters.sku?.trim() ?? '';
    const selectedCategory = filters.category || '全部类别';
    const weekSet = new Set(selectedWeeks);
    const productSet = new Set(selectedProducts);
    const subModelSets = new Map<string, Set<string>>();
    const isProblemReturnExchange = (row: AfterSalesRecordDto) =>
      isReturnOrExchange(row) &&
      (row.returnCategory === '质量' || row.returnCategory === '软件');
    const includeSubModel = (product: string, sku: string) => {
      if (!product || !sku) return;
      const values = subModelSets.get(product) ?? new Set<string>();
      values.add(sku);
      subModelSets.set(product, values);
    };
    refurbishmentRecords
      .filter((row) => weekSet.has(row.week))
      .forEach((row) => includeSubModel(row.product, row.sku));
    afterSalesRecords
      .filter((row) => weekSet.has(row.week) && isProblemReturnExchange(row))
      .forEach((row) => includeSubModel(row.product, row.sku));
    const subModelsByProduct = Object.fromEntries(
      Array.from(subModelSets, ([product, values]) => {
        const configured = catalogSubModelRules(data.productMappings)
          .filter((rule) => rule.productId === product).map((rule) => rule.subModel);
        return [
          product,
          Array.from(values).sort((left, right) => {
            const leftIndex = configured.indexOf(left);
            const rightIndex = configured.indexOf(right);
            if (leftIndex >= 0 || rightIndex >= 0) {
              if (leftIndex < 0) return 1;
              if (rightIndex < 0) return -1;
              return leftIndex - rightIndex;
            }
            return left.localeCompare(right, 'zh-CN');
          }),
        ];
      }),
    );
    const refurbRows = refurbishmentRecords.filter(
      (row) =>
        weekSet.has(row.week) &&
        productSet.has(row.product) &&
        (!selectedSku || row.sku === selectedSku) &&
        (selectedCategory === '全部类别' || row.category === selectedCategory),
    );
    const afterSalesRows = afterSalesRecords.filter(
      (row) =>
        weekSet.has(row.week) &&
        productSet.has(row.product) &&
        (!selectedSku || row.sku === selectedSku) &&
        isProblemReturnExchange(row),
    );
    const availableAfterSalesIssues = Array.from(
      new Set(
        afterSalesRecords
          .filter(
            (row) =>
              productSet.has(row.product) && isProblemReturnExchange(row),
          )
          .map(
            (row) =>
              normalizeRefurbIssue(
                row.actualIssue || row.returnReason || '未分类',
              ).canonical,
          ),
      ),
    ).sort((left, right) => left.localeCompare(right, 'zh-CN'));
    type Aggregate = {
      week: string;
      product: string;
      sku: string;
      variantType: '标准款' | '联名款' | '未识别';
      issue: string;
      categories: Set<string>;
      refurbishmentQuantity: number;
      refurbishmentDefectRateFallback: number;
      refurbishmentDefectRateFallbackCount: number;
      refurbishmentDefectShareFallback: number;
      refurbishmentDefectShareFallbackCount: number;
      afterSalesCases: number;
      rawDescriptions: Set<string>;
      refurbishmentDescriptions: Set<string>;
      issueMappingMethod: 'automatic' | 'manual' | 'unmatched' | null;
    };
    const aggregates = new Map<string, Aggregate>();
    const comparisonSku = (sku: string) => (selectedSku ? sku : '');
    const comparisonKey = (week: string, product: string, sku: string) =>
      `${week}\u0000${product}\u0000${comparisonSku(sku)}`;
    const ensure = (
      week: string,
      product: string,
      sku: string,
      issue: string,
    ) => {
      const groupedSku = comparisonSku(sku);
      const key = `${comparisonKey(week, product, sku)}\u0000${issue}`;
      const current = aggregates.get(key) ?? {
        week,
        product,
        sku: groupedSku,
        variantType: subModelRule(product, groupedSku)?.variantType ?? '未识别',
        issue,
        categories: new Set<string>(),
        refurbishmentQuantity: 0,
        refurbishmentDefectRateFallback: 0,
        refurbishmentDefectRateFallbackCount: 0,
        refurbishmentDefectShareFallback: 0,
        refurbishmentDefectShareFallbackCount: 0,
        afterSalesCases: 0,
        rawDescriptions: new Set<string>(),
        refurbishmentDescriptions: new Set<string>(),
        issueMappingMethod: null,
      };
      aggregates.set(key, current);
      return current;
    };
    refurbRows.forEach((row) => {
      const normalizedIssues = normalizeComparisonIssues(
        row.issue,
        row.product,
        issueMappings,
      );
      normalizedIssues.forEach((normalized) => {
        const aggregate = ensure(
          row.week,
          row.product,
          row.sku,
          normalized.canonical,
        );
        aggregate.refurbishmentQuantity += row.quantity;
        if (row.defectRate != null) {
          aggregate.refurbishmentDefectRateFallback += row.defectRate;
          aggregate.refurbishmentDefectRateFallbackCount += 1;
        }
        if (row.defectShare != null) {
          aggregate.refurbishmentDefectShareFallback += row.defectShare;
          aggregate.refurbishmentDefectShareFallbackCount += 1;
        }
        aggregate.categories.add(row.category);
        aggregate.rawDescriptions.add(row.issue);
        aggregate.refurbishmentDescriptions.add(row.issue);
        if ('manual' in normalized && normalized.manual) {
          aggregate.issueMappingMethod = 'manual';
        } else if (
          normalized.mapped &&
          aggregate.issueMappingMethod !== 'manual'
        ) {
          aggregate.issueMappingMethod = 'automatic';
        } else if (aggregate.issueMappingMethod == null) {
          aggregate.issueMappingMethod = 'unmatched';
        }
      });
    });
    afterSalesRows.forEach((row) => {
      const rawIssue = row.actualIssue || row.returnReason || '未分类';
      const normalized = normalizeRefurbIssue(rawIssue);
      const aggregate = ensure(
        row.week,
        row.product,
        row.sku,
        normalized.canonical,
      );
      aggregate.afterSalesCases += 1;
      aggregate.rawDescriptions.add(rawIssue);
    });
    const refurbishmentQuantity = refurbRows.reduce(
      (sum, row) => sum + row.quantity,
      0,
    );
    const afterSalesCases = afterSalesRows.length;
    const refurbByWeekProduct = new Map<string, number>();
    const afterSalesByWeekProduct = new Map<string, number>();
    const refurbDenominators = new Map<
      string,
      {
        batchKeys: Set<string>;
        totalInput: number;
        totalDefects: number;
      }
    >();
    refurbRows.forEach((row) => {
      const key = comparisonKey(row.week, row.product, row.sku);
      refurbByWeekProduct.set(
        key,
        (refurbByWeekProduct.get(key) ?? 0) + row.quantity,
      );
      const denominator = refurbDenominators.get(key) ?? {
        batchKeys: new Set<string>(),
        totalInput: 0,
        totalDefects: 0,
      };
      const batchKey = [
        row.sku,
        row.date,
        String(row.totalInput),
        String(row.totalDefects),
      ].join('\u0000');
      if (!denominator.batchKeys.has(batchKey)) {
        denominator.batchKeys.add(batchKey);
        denominator.totalInput += row.totalInput;
        denominator.totalDefects += row.totalDefects;
      }
      refurbDenominators.set(key, denominator);
    });
    afterSalesRows.forEach((row) => {
      const key = comparisonKey(row.week, row.product, row.sku);
      afterSalesByWeekProduct.set(
        key,
        (afterSalesByWeekProduct.get(key) ?? 0) + 1,
      );
    });
    const salesByVariant = new Map<string, number | null>();
    const variantPairs = new Map<string, { product: string; sku: string }>();
    aggregates.forEach((aggregate) => {
      const key = comparisonKey(
        aggregate.week,
        aggregate.product,
        aggregate.sku,
      );
      variantPairs.set(key, {
        product: aggregate.product,
        sku: aggregate.sku,
      });
    });
    await Promise.all(
      Array.from(variantPairs.entries()).map(async ([key, variant]) => {
        if (selectedSku && !subModelRule(variant.product, variant.sku)) {
          salesByVariant.set(key, null);
          return;
        }
        const scopedSales = await this.resolveSales(
          data,
          selectedWeeks,
          [variant.product],
          '全部平台',
          selectedSku || undefined,
        );
        salesByVariant.set(
          key,
          this.sumSales(scopedSales.values, selectedWeeks, [variant.product]),
        );
      }),
    );
    const issues = Array.from(aggregates.entries())
      .map(([key, aggregate]) => {
        const variantKey = comparisonKey(
          aggregate.week,
          aggregate.product,
          aggregate.sku,
        );
        const denominator = refurbDenominators.get(variantKey);
        const refurbishmentDefectRate =
          safeRate(
            aggregate.refurbishmentQuantity,
            denominator?.totalDefects,
          ) ??
          (aggregate.refurbishmentDefectRateFallbackCount > 0
            ? aggregate.refurbishmentDefectRateFallback
            : null);
        const refurbishmentDefectShare =
          safeRate(aggregate.refurbishmentQuantity, denominator?.totalInput) ??
          (aggregate.refurbishmentDefectShareFallbackCount > 0
            ? aggregate.refurbishmentDefectShareFallback
            : null);
        const afterSalesSales = salesByVariant.get(variantKey) ?? null;
        return {
          key,
          week: aggregate.week,
          product: aggregate.product,
          sku: aggregate.sku,
          variantType: aggregate.variantType,
          issue: aggregate.issue,
          categories: Array.from(aggregate.categories),
          scope: classifyIssueScope(
            aggregate.refurbishmentQuantity > 0,
            aggregate.afterSalesCases > 0,
          ),
          refurbishmentQuantity: aggregate.refurbishmentQuantity,
          refurbishmentDefectRate,
          refurbishmentDefectShare,
          refurbishmentTotalInput: denominator?.totalInput || null,
          refurbishmentTotalDefects: denominator?.totalDefects || null,
          afterSalesCases: aggregate.afterSalesCases,
          afterSalesSales,
          afterSalesRate: safeRate(aggregate.afterSalesCases, afterSalesSales),
          refurbishmentShare:
            safeRate(
              aggregate.refurbishmentQuantity,
              refurbByWeekProduct.get(variantKey),
            ) ?? 0,
          afterSalesShare:
            safeRate(
              aggregate.afterSalesCases,
              afterSalesByWeekProduct.get(variantKey),
            ) ?? 0,
          rawDescriptions: Array.from(aggregate.rawDescriptions).slice(0, 8),
          refurbishmentDescriptions: Array.from(
            aggregate.refurbishmentDescriptions,
          ).slice(0, 8),
          issueMappingMethod: aggregate.issueMappingMethod,
        };
      })
      .sort((left, right) => {
        const leftRate = left.refurbishmentDefectRate ?? -1;
        const rightRate = right.refurbishmentDefectRate ?? -1;
        return (
          right.week.localeCompare(left.week) ||
          left.product.localeCompare(right.product, 'zh-CN') ||
          rightRate - leftRate ||
          right.refurbishmentQuantity - left.refurbishmentQuantity ||
          (right.afterSalesRate ?? -1) - (left.afterSalesRate ?? -1) ||
          left.sku.localeCompare(right.sku, 'zh-CN') ||
          left.issue.localeCompare(right.issue, 'zh-CN')
        );
      });
    const scopes: RefurbComparisonScope[] = [
      'refurb-only',
      'shared',
      'after-sales-only',
    ];
    const composition = Object.fromEntries(
      scopes.map((scope) => {
        const count = issues.filter((issue) => issue.scope === scope).length;
        return [
          scope,
          { count, share: issues.length ? count / issues.length : 0 },
        ];
      }),
    ) as RefurbComparisonDto['composition'];
    const products = selectedProducts
      .map((product) => {
        const productIssues = issues.filter(
          (issue) => issue.product === product,
        );
        return {
          product,
          totalIssueTypes: productIssues.length,
          refurbishmentQuantity: productIssues.reduce(
            (sum, issue) => sum + issue.refurbishmentQuantity,
            0,
          ),
          afterSalesCases: productIssues.reduce(
            (sum, issue) => sum + issue.afterSalesCases,
            0,
          ),
          composition: Object.fromEntries(
            scopes.map((scope) => {
              const count = productIssues.filter(
                (issue) => issue.scope === scope,
              ).length;
              return [
                scope,
                {
                  count,
                  share: productIssues.length
                    ? count / productIssues.length
                    : 0,
                },
              ];
            }),
          ) as RefurbComparisonDto['composition'],
        };
      })
      .filter((product) => product.totalIssueTypes > 0);
    const distinctDescriptions = new Set(
      [
        ...refurbRows.map((row) => row.issue),
        ...afterSalesRows.map((row) => row.actualIssue || row.returnReason),
      ].filter(Boolean),
    );
    const unmappedIssueCount = Array.from(distinctDescriptions).filter(
      (description) =>
        !normalizeRefurbIssue(description).mapped &&
        !issueMappings.some(
          (mapping) =>
            mapping.enabled &&
            comparableIssueLabel(mapping.sourceLabel) ===
              comparableIssueLabel(description),
        ),
    ).length;
    const sharedRefurbQuantity = issues
      .filter((issue) => issue.scope === 'shared')
      .reduce((sum, issue) => sum + issue.refurbishmentQuantity, 0);
    const sharedAfterSalesCases = issues
      .filter((issue) => issue.scope === 'shared')
      .reduce((sum, issue) => sum + issue.afterSalesCases, 0);
    return {
      filters: {
        availableWeeks,
        availableProducts,
        availableCategories,
        subModelsByProduct,
        selectedWeeks,
        selectedProducts,
        selectedSku,
        selectedCategory,
        availableAfterSalesIssues,
      },
      totals: {
        refurbishmentQuantity,
        afterSalesCases,
        issueTypeUnion: issues.length,
        sharedCoverage: composition.shared.share,
        normalizedCoverage: distinctDescriptions.size
          ? (distinctDescriptions.size - unmappedIssueCount) /
            distinctDescriptions.size
          : 0,
        unmappedIssueCount,
      },
      composition,
      volumeShares: {
        refurbishment: {
          only:
            safeRate(
              refurbishmentQuantity - sharedRefurbQuantity,
              refurbishmentQuantity,
            ) ?? 0,
          shared: safeRate(sharedRefurbQuantity, refurbishmentQuantity) ?? 0,
        },
        afterSales: {
          only:
            safeRate(
              afterSalesCases - sharedAfterSalesCases,
              afterSalesCases,
            ) ?? 0,
          shared: safeRate(sharedAfterSalesCases, afterSalesCases) ?? 0,
        },
      },
      issues,
      products,
      mappingExamples: REFURB_MAPPING_EXAMPLES,
      issueMappings,
    };
  }

  async saveRefurbIssueMapping(
    payload: RefurbIssueMappingUpsertRequest,
  ): Promise<RefurbIssueMappingDto> {
    const product = payload.product?.trim();
    const sourceLabel = payload.sourceLabel?.trim();
    const targetLabels = Array.from(
      new Set(
        [...(payload.targetLabels ?? []), payload.targetLabel ?? '']
          .map((label) => label.trim())
          .filter(Boolean)
          .map((label) => normalizeRefurbIssue(label).canonical),
      ),
    );
    if (!product || !sourceLabel || !targetLabels.length) {
      throw new BadRequestException('产品、翻新问题和售后标签不能为空');
    }
    const currentMappings = this.store
      .read()
      .issueMappings.filter(
        (mapping) =>
          mapping.product === product &&
          comparableIssueLabel(mapping.sourceLabel) ===
            comparableIssueLabel(sourceLabel),
      );
    const saved = targetLabels.map(
      (targetLabel, index): RefurbIssueMappingDto => ({
        id: currentMappings[index]?.id ?? randomUUID(),
        product,
        sourceLabel,
        targetLabel,
        enabled: true,
        note: payload.note?.trim() ?? '翻新售后对照页人工匹配',
      }),
    );
    const replacedIds = new Set(currentMappings.map((mapping) => mapping.id));
    await this.store.mutateMetadata(['issueMappings'], (draft) => {
      draft.issueMappings = [
        ...draft.issueMappings.filter(
          (mapping) => !replacedIds.has(mapping.id),
        ),
        ...saved,
      ];
    });
    return saved[0];
  }

  async syncSource(sourceId: string): Promise<SyncJobDto> {
    const existing = this.inFlightSourceSyncs.get(sourceId);
    if (existing) return existing;
    // Manual clicks and scheduled runs share one queue for this instance.
    // A failed source releases the queue so later sources can still commit.
    const operation = this.sourceSyncQueue.then(async () => {
      const startedAt = Date.now();
      this.logSyncMemory(sourceId, 'started');
      try { return await this.executeSourceSync(sourceId); }
      finally { this.logSyncMemory(sourceId, 'finished', Date.now() - startedAt); }
    });
    this.sourceSyncQueue = operation.then(() => undefined, () => undefined);
    this.inFlightSourceSyncs.set(sourceId, operation);
    try {
      return await operation;
    } finally {
      if (this.inFlightSourceSyncs.get(sourceId) === operation) {
        this.inFlightSourceSyncs.delete(sourceId);
      }
    }
  }

  private logSyncMemory(sourceId: string, stage: string, durationMs?: number) {
    const { rss, heapUsed, heapTotal, external, arrayBuffers } = process.memoryUsage();
    this.logger.log(JSON.stringify({ event: 'source_sync_memory', sourceId, stage,
      durationMs, rss, heapUsed, heapTotal, external, arrayBuffers }));
  }

  private async executeSourceSync(sourceId: string): Promise<SyncJobDto> {
    await this.refreshAfterSalesSources();
    const source = this.store
      .read()
      .sources.find((item) => item.id === sourceId);
    if (!source) throw new NotFoundException('未找到数据源');
    const startedAt = new Date().toISOString();
    const job: SyncJobDto = {
      id: randomUUID(),
      sourceId,
      sourceName: source.name,
      status: 'running',
      countsVerified: false,
      totalCount: 0,
      insertedCount: 0,
      updatedCount: 0,
      failedCount: 0,
      startedAt,
    };
    try {
      if (sourceId === 'warehouse-sales') {
        if (!this.warehouseSales) {
          throw new ServiceUnavailableException(
            '猫/抖销量数据库读取通道尚未配置。',
          );
        }
        const data = this.store.read();
        const weeks = Array.from(
          new Set([
            ...data.records.map((row) => row.week),
            ...data.issues.map((issue) => issue.week),
            ...Object.keys(data.sales),
            ...Object.keys(data.warehouseSales.抖音),
            ...Object.keys(data.warehouseSales.天猫),
          ]),
        )
          .filter((week) => WEEK_PATTERN.test(week))
          .sort();
        const products = Array.from(
          new Set([
            ...data.productMappings
              .filter((mapping) => mapping.enabled)
              .map((mapping) => mapping.productId),
            ...data.records.map((row) => row.product),
            ...data.issues.map((issue) => issue.product),
            ...Object.values(data.sales).flatMap((values) =>
              Object.keys(values),
            ),
          ]),
        )
          .filter(
            (product) =>
              Boolean(product) && !product.startsWith('__UNMAPPED__:'),
          )
          .sort();
        if (!weeks.length || !products.length) {
          throw new ServiceUnavailableException(
            '当前没有可用于同步猫/抖销量的周次或产品。',
          );
        }
        const result = await this.warehouseSales.refreshWeeklySales(
          weeks,
          ['抖音', '天猫'],
          products,
          configuredSubModelRules(data.productMappings),
        );
        if (!result.available) {
          throw new ServiceUnavailableException(
            result.reason === 'not-configured'
              ? '猫/抖销量数据库连接参数尚未配置完整。'
              : '猫/抖销量数据库当前不可用，请稍后重试。',
          );
        }
        const finishedAt = new Date().toISOString();
        const completed: SyncJobDto = {
          ...job,
          status: 'succeeded',
          countsVerified: true,
          totalCount: result.recordCount,
          updatedCount: result.recordCount,
          finishedAt,
        };
        await this.store.mutateSyncState((draft) => {
          draft.warehouseSales = structuredClone(result.values);
          draft.warehouseSubModelSales = structuredClone(
            result.subModelValues ?? { 抖音: {}, 天猫: {} },
          );
          draft.warehouseSalesSyncedAt = finishedAt;
          draft.revisions.warehouseCaliber = { physicalOutbound: 1 };
          const target = draft.sources.find((item) => item.id === sourceId);
          if (target) {
            target.records = result.recordCount;
            target.lastSync = this.formatShanghaiTime();
            target.status = '正常';
          }
          draft.syncJobs.unshift(completed);
          draft.syncJobs = draft.syncJobs.slice(0, 10);
        });
        return completed;
      }
      const cloudAvailable = this.cloud?.isAvailable() ?? false;
      const localAvailable = this.feishu.isAvailable();
      if (!cloudAvailable && !localAvailable) {
        throw new ServiceUnavailableException(
          '当前云端应用尚未配置可用的飞书数据同步通道，本次同步未执行，也没有写入成功状态。请联系管理员配置云端数据源。',
        );
      }
      if (sourceId === 'refurb-sheet') {
        if (!cloudAvailable) {
          throw new ServiceUnavailableException(
            '翻新明细需要通过云端飞书 OpenAPI 同步，当前环境尚未配置该通道。',
          );
        }
        const result = await this.cloud!.readRefurbishmentRecords();
        const currentMappings = this.store.read().productMappings;
        for (let index = 0; index < result.records.length; index += 1) {
          const row = result.records[index];
          const normalized = normalizeProductVariant(row.productModel);
          const mappedProduct = this.resolveMappedProductId(
            row.productModel,
            row.sku,
            row.product,
            currentMappings,
          );
          const product = normalized.matched
            ? normalized.productId
            : mappedProduct;
          result.records[index] = {
            ...row,
            product,
            sku: canonicalSubModel(product, row.sku || row.productModel),
          };
        }
        const records = result.records;
        if (records.length === 0 && result.skipped > 0) {
          throw new Error('翻新明细没有可用记录，已保留上次成功同步的数据。');
        }
        const completed: SyncJobDto = {
          ...job,
          status: 'succeeded',
          countsVerified: true,
          totalCount: result.totalRows,
          updatedCount: records.length,
          failedCount: 0,
          skippedCount: result.skipped,
          finishedAt: new Date().toISOString(),
        };
        await this.store.replaceRefurbishmentRecords(records, (draft) => {
          const target = draft.sources.find((item) => item.id === sourceId);
          if (target) {
            target.records = records.length;
            target.lastSync = this.formatShanghaiTime();
            target.status = '正常';
          }
          draft.syncJobs.unshift(completed);
          draft.syncJobs = draft.syncJobs.slice(0, 10);
        });
        return completed;
      }
      if (sourceId === 'return-rate-base') {
        const result = cloudAvailable
          ? await this.cloud!.readReturnRateRecords()
          : await this.feishu.readReturnRateRecords();
        if (result.records.length === 0 && result.skipped > 0) {
          throw new Error(
            '品退率源表没有可用记录，已保留上次成功同步的曲线数据。',
          );
        }
        const completed: SyncJobDto = {
          ...job,
          status: 'succeeded',
          countsVerified: true,
          totalCount: result.records.length + result.skipped,
          updatedCount: result.records.length,
          failedCount: 0,
          skippedCount: result.skipped,
          finishedAt: new Date().toISOString(),
        };
        await this.store.replaceReturnRateRecords(result.records, (draft) => {
          const target = draft.sources.find((item) => item.id === sourceId);
          if (target) {
            target.records = result.records.length;
            target.lastSync = this.formatShanghaiTime();
            target.status = '正常';
          }
          draft.syncJobs.unshift(completed);
          draft.syncJobs = draft.syncJobs.slice(0, 10);
        });
        return completed;
      }
      if (isAfterSalesSourceId(sourceId)) {
        // Fetch the large source outside the store mutation queue. Keeping the
        // network request inside mutate() clones the full after-sales snapshot
        // first and blocks every other state update for the whole download.
        if (sourceId !== 'sheet' && !cloudAvailable) {
          throw new ServiceUnavailableException('此独立售后数据源需要飞书应用读取通道。');
        }
        const result: {
          records: AfterSalesRecordDto[];
          totalRows: number;
          skipped: number;
          latestWeek?: string;
          syncedWeeks?: string[];
        } = sourceId !== 'sheet'
          ? await this.cloud!.readSupplementalAfterSalesRecords(sourceId)
          : cloudAvailable
            ? await this.cloud!.readAfterSalesRecords()
            : await this.feishu.readAfterSalesRecords();
        if (result.records.length === 0 && result.skipped > 0) {
          throw new Error(`${source.name}没有可用记录，已保留该来源上次成功同步的数据。`);
        }
        const mappings = this.store.read().productMappings;
        this.logSyncMemory(sourceId, 'downloaded');
        for (let index = 0; index < result.records.length; index += 1) {
          const row = result.records[index];
          const product = this.resolveMappedProductId(
            row.productModel,
            row.sku,
            row.product,
            mappings,
          );
          result.records[index] = {
            ...row,
            sourceId,
            product,
            sku:
              product === 'F5SP'
                ? canonicalSubModel(product, row.sku || product)
                : row.sku,
          };
        }
        const records = result.records;
        const syncedWeeks = sourceId === 'sheet'
          ? result.syncedWeeks?.length ? result.syncedWeeks
            : result.latestWeek ? [result.latestWeek] : undefined
          : undefined;
        const completed: SyncJobDto = {
          ...job,
          status: 'succeeded',
          countsVerified: true,
          totalCount: result.totalRows,
          insertedCount: 0,
          updatedCount: records.length,
          failedCount: 0,
          skippedCount: result.skipped,
          finishedAt: new Date().toISOString(),
        };
        await this.store.replaceAfterSalesRecords(
          records,
          (draft) => {
            const target = draft.sources.find((item) => item.id === sourceId);
            if (target) {
              target.records = draft.records.filter((row) => afterSalesSourceId(row) === sourceId).length;
              target.lastSync = this.formatShanghaiTime();
              target.status = '正常';
              target.lastAttemptAt = startedAt;
              target.lastSuccessAt = completed.finishedAt;
              target.lastErrorSummary = null;
              target.syncOutcome = result.skipped ? 'partial' : 'succeeded';
            }
            draft.syncJobs.unshift(completed);
            draft.syncJobs = draft.syncJobs.slice(0, 30);
          },
          { sourceId, weeks: syncedWeeks },
        );
        this.logSyncMemory(sourceId, 'persisted');
        await this.store.mutateAfterSalesSyncState((draft) => {
          draft.syncJobs = [completed, ...draft.syncJobs.filter((item) => item.id !== completed.id)].slice(0, 30);
        });
        return completed;
      }

      let totalCount = 0;
      let skippedCount = 0;
      let processedCount = 0;
      let insertedCount = 0;
      let sourceRevision: string | undefined;
      const mutate = sourceId === 'product-catalog-sheet'
        ? this.store.mutate.bind(this.store)
        : this.store.mutateMetadata.bind(this.store,
          ['issues', 'sales', 'salesBreakdown', 'sampleShipmentRecords']);
      await mutate(async (draft: QualityStoreData) => {
        if (sourceId === 'base') {
          const result = cloudAvailable
            ? await this.cloud!.readTopIssues()
            : await this.feishu.readTopIssues();
          const syncedIssues = result.issues.map((issue) => ({
            ...issue,
            product: this.resolveMappedProductId(
              issue.product,
              '',
              issue.product,
              draft.productMappings,
            ),
          }));
          const issueKey = (issue: TopIssueDto) =>
            `${issue.week}\u0000${issue.product}\u0000${issue.issue}`;
          const existingByKey = new Map(
            draft.issues.map((issue) => [issueKey(issue), issue]),
          );
          const syncedKeys = new Set(syncedIssues.map(issueKey));
          draft.issues = [
            ...syncedIssues.map((issue) => {
              const existing = existingByKey.get(issueKey(issue));
              if (!existing) return issue;
              return {
                ...issue,
                summary: existing.summary.trim()
                  ? existing.summary
                  : issue.summary,
                improvementSn: existing.improvementSn.trim()
                  ? existing.improvementSn
                  : issue.improvementSn,
                note: existing.note.trim() ? existing.note : issue.note,
                status: existing.status,
                nature: existing.nature,
              };
            }),
            ...draft.issues.filter(
              (issue) =>
                !syncedKeys.has(issueKey(issue)) &&
                Boolean(
                  issue.summary.trim() ||
                  issue.improvementSn.trim() ||
                  issue.note.trim(),
                ),
            ),
          ];
          Object.entries(result.sales).forEach(([week, productSales]) => {
            if (week < '2026-W09' || week > '2026-W26') return;
            draft.sales[week] ??= {};
            Object.entries(productSales).forEach(([product, quantity]) => {
              const mappedProduct = this.resolveMappedProductId(
                product,
                '',
                product,
                draft.productMappings,
              );
              if (
                mappedProduct.startsWith('__UNMAPPED__:') ||
                quantity == null
              ) {
                return;
              }
              if (draft.sales[week][mappedProduct] == null) {
                draft.sales[week][mappedProduct] = quantity;
                draft.salesBreakdown[week] ??= {};
                draft.salesBreakdown[week][mappedProduct] = {
                  selfOperatedQuantity: quantity,
                  popQuantity: 0,
                };
              }
            });
          });
          totalCount = result.issues.length;
          processedCount = result.issues.length;
        } else if (sourceId === 'sample-shipment-base') {
          const result = cloudAvailable
            ? await this.cloud!.readSampleShipmentRecords()
            : await this.feishu.readSampleShipmentRecords();
          draft.sampleShipmentRecords = result.records;
          totalCount = result.records.length;
          processedCount = result.records.length;
        } else if (sourceId === 'product-catalog-sheet') {
          if (!cloudAvailable) {
            throw new ServiceUnavailableException(
              '商品目录数据源仅支持正式云端飞书应用同步。',
            );
          }
          const result = await this.cloud!.readProductCatalogMappings();
          const existingAliases = new Set(
            draft.productMappings.map(
              (mapping) =>
                `${mapping.aliasType}\u0000${normalizeMappingValue(mapping.aliasValue)}`,
            ),
          );
          result.mappings.forEach((candidate) => {
            candidate.aliases.forEach((alias) => {
              const key = `${alias.aliasType}\u0000${normalizeMappingValue(alias.aliasValue)}`;
              if (existingAliases.has(key)) return;
              draft.productMappings.push({
                id: `mapping-catalog-${candidate.productId.toLowerCase()}-${randomUUID()}`,
                productId: candidate.productId,
                productName: candidate.productId,
                aliasType: alias.aliasType,
                aliasValue: alias.aliasValue,
                variantType: '标准版',
                isStandardVariant: true,
                enabled: true,
                displayOrder: candidate.productId === 'GPA6' ? 0 : 1,
                note: alias.note,
              });
              existingAliases.add(key);
              insertedCount += 1;
            });
          });
          this.remapStoredData(draft);
          totalCount = result.totalRows;
          processedCount = result.mappings.length;
          skippedCount = result.skipped;
          sourceRevision = result.revision;
        } else {
          throw new NotFoundException('不支持的数据源');
        }
        const target = draft.sources.find((item) => item.id === sourceId);
        if (target) {
          target.records = processedCount;
          target.lastSync = this.formatShanghaiTime();
          target.status = '正常';
        }
      });
      const completed: SyncJobDto = {
        ...job,
        status: 'succeeded',
        countsVerified: true,
        totalCount,
        insertedCount,
        updatedCount: processedCount,
        failedCount: 0,
        skippedCount,
        finishedAt: new Date().toISOString(),
      };
      await this.store.mutateSyncState((draft) => {
        draft.syncJobs.unshift(completed);
        draft.syncJobs = draft.syncJobs.slice(0, 10);
      });
      return completed;
    } catch (error) {
      const failure = sourceSyncException(error, source.name);
      const failed: SyncJobDto = {
        ...job,
        status: 'failed',
        countsVerified: false,
        totalCount: 0,
        failedCount: 0,
        errorSummary: failure.message,
        finishedAt: new Date().toISOString(),
      };
      const recordFailure =
        isAfterSalesSourceId(sourceId)
          ? this.store.mutateAfterSalesSyncState.bind(this.store)
          : this.store.mutateSyncState.bind(this.store);
      await recordFailure((draft) => {
        const target = draft.sources.find((item) => item.id === sourceId);
        if (target) {
          target.status = '异常';
          target.lastAttemptAt = startedAt;
          target.lastErrorSummary = failure.message;
          target.syncOutcome = 'failed';
        }
        draft.syncJobs.unshift(failed);
        draft.syncJobs = draft.syncJobs.slice(0, 10);
      });
      throw failure;
    }
  }

  async syncAllSources(
    sourceIds: string[] = [
      ...AFTER_SALES_SOURCE_IDS,
      'base',
      'return-rate-base',
      'sample-shipment-base',
    ],
  ): Promise<SyncJobDto[]> {
    const completed: SyncJobDto[] = [];
    const failures: string[] = [];
    for (const sourceId of sourceIds) {
      try {
        completed.push(await this.syncSource(sourceId));
      } catch (error) {
        failures.push(
          `${sourceId}: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
    if (failures.length > 0) {
      throw new Error(`部分数据源同步失败：${failures.join('；')}`);
    }
    return completed;
  }

  private formatShanghaiTime() {
    return new Intl.DateTimeFormat('zh-CN', {
      timeZone: 'Asia/Shanghai',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    })
      .format(new Date())
      .replace(/\//g, '-');
  }

  private filterAfterSalesRecords(query: {
    week?: string;
    weeks?: string;
    product?: string;
    products?: string;
    productModel?: string;
    sku?: string;
    afterSalesType?: string;
    afterSalesTypes?: string;
    platform?: string;
    platforms?: string;
    returnCategory?: string;
    returnCategories?: string;
    returnReason?: string;
    actualIssue?: string;
    productionBatch?: string;
    keyword?: string;
    dateFrom?: string;
    dateTo?: string;
    sortBy?: string;
    sortOrder?: 'asc' | 'desc';
    standardOnly?: string;
    trackingOnly?: string;
  }) {
    const keyword = query.keyword?.trim().toLowerCase();
    const data = this.store.read();
    const configured = configuredSubModelRules(data.productMappings);
    const selectedWeeks = query.weeks?.split(',').filter(Boolean);
    const selectedProducts = query.products?.split(',').filter(Boolean);
    const selectedAfterSalesTypes = query.afterSalesTypes
      ?.split(',')
      .filter(Boolean);
    const selectedPlatforms = query.platforms?.split(',').filter(Boolean);
    const selectedReturnCategories = query.returnCategories
      ?.split(',')
      .filter(Boolean);
    const sortableFields = new Set([
      'week',
      'date',
      'afterSalesType',
      'product',
      'productModel',
      'sku',
      'orderNo',
      'sn',
      'platform',
      'returnCategory',
      'actualIssue',
      'source',
    ]);
    const sortBy = sortableFields.has(query.sortBy ?? '')
      ? (query.sortBy as keyof AfterSalesRecordDto)
      : 'date';
    const direction = query.sortOrder === 'asc' ? 1 : -1;
    return data.records.filter((row) => {
        if (query.trackingOnly === 'true' && !isTrackedAfterSales(row)) return false;
        if (query.week && row.week !== query.week) return false;
        if (selectedWeeks?.length && !selectedWeeks.includes(row.week))
          return false;
        if (query.product && row.product !== query.product) return false;
        if (selectedProducts?.length && !selectedProducts.includes(row.product))
          return false;
        if (query.productModel && row.productModel !== query.productModel)
          return false;
        if (
          query.sku &&
          recordSubModel(row, configured) !== canonicalSubModel(row.product, query.sku, configured)
        ) {
          return false;
        }
        if (
          query.standardOnly === 'true' &&
          !isStandardAfterSalesRecord(row, this.store.read().productMappings)
        ) {
          return false;
        }
        if (
          query.afterSalesType &&
          row.afterSalesType !== query.afterSalesType
        ) {
          return false;
        }
        if (
          selectedAfterSalesTypes?.length &&
          !selectedAfterSalesTypes.includes(row.afterSalesType)
        ) {
          return false;
        }
        if (query.platform && row.platform !== query.platform) return false;
        if (
          selectedPlatforms?.length &&
          !selectedPlatforms.includes(row.platform)
        ) {
          return false;
        }
        if (
          query.returnCategory &&
          row.returnCategory !== query.returnCategory
        ) {
          return false;
        }
        if (
          selectedReturnCategories?.length &&
          !selectedReturnCategories.includes(row.returnCategory)
        ) {
          return false;
        }
        if (query.returnReason && row.returnReason !== query.returnReason) {
          return false;
        }
        if (query.actualIssue && row.actualIssue !== query.actualIssue) {
          return false;
        }
        if (
          query.productionBatch &&
          parseSnProductionBatch(row.sn)?.productionBatch !==
            query.productionBatch
        ) {
          return false;
        }
        if (query.dateFrom && row.date < query.dateFrom) return false;
        if (query.dateTo && row.date > query.dateTo) return false;
        if (
          keyword &&
          !`${row.orderNo} ${row.sn} ${row.customerReason} ${row.actualIssue} ${row.returnReason}`
            .toLowerCase()
            .includes(keyword)
        ) {
          return false;
        }
        return true;
      })
      .sort((left, right) => {
        const primary = String(left[sortBy] ?? '').localeCompare(
          String(right[sortBy] ?? ''),
          'zh-CN',
          { numeric: true },
        );
        return primary * direction || right.id.localeCompare(left.id);
      });
  }

  private filterSampleShipmentRecords(query: {
    product?: string;
    issueType?: string;
    sender?: string;
    recipient?: string;
    keyword?: string;
    dateFrom?: string;
    dateTo?: string;
    sortBy?: string;
    sortOrder?: 'asc' | 'desc';
  }) {
    const keyword = query.keyword?.trim().toLocaleLowerCase();
    const sortableFields = new Set([
      'product',
      'issueType',
      'quantity',
      'trackingNo',
      'sender',
      'recipient',
      'analysisProgress',
      'updatedAt',
    ]);
    const sortBy = sortableFields.has(query.sortBy ?? '')
      ? (query.sortBy as keyof SampleShipmentRecordDto)
      : 'updatedAt';
    const direction = query.sortOrder === 'asc' ? 1 : -1;
    return this.store
      .read()
      .sampleShipmentRecords.filter((row) => {
        if (query.product && row.product !== query.product) return false;
        if (query.issueType && row.issueType !== query.issueType) return false;
        if (query.sender && row.sender !== query.sender) return false;
        if (query.recipient && row.recipient !== query.recipient) return false;
        const date = row.updatedAt.slice(0, 10);
        if (query.dateFrom && date < query.dateFrom) return false;
        if (query.dateTo && date > query.dateTo) return false;
        if (
          keyword &&
          !`${row.product} ${row.issueType} ${row.trackingNo} ${row.sender} ${row.recipient} ${row.analysisProgress} ${row.attachments.map((item) => item.name).join(' ')}`
            .toLocaleLowerCase()
            .includes(keyword)
        ) {
          return false;
        }
        return true;
      })
      .sort((left, right) => {
        const leftValue = left[sortBy];
        const rightValue = right[sortBy];
        const primary =
          typeof leftValue === 'number' && typeof rightValue === 'number'
            ? leftValue - rightValue
            : String(leftValue ?? '').localeCompare(
                String(rightValue ?? ''),
                'zh-CN',
                { numeric: true },
              );
        return primary * direction || right.id.localeCompare(left.id);
      });
  }

  private async loadWarehouseSalesPreview(
    data: QualityStoreData,
    week: string,
    products: string[],
  ): Promise<WarehouseSalesResult | null> {
    const storedSubModels = data.warehouseSubModelSales ?? {
      抖音: {},
      天猫: {},
    };
    const rules = catalogSubModelRules(data.productMappings);
    const hasCompleteSubModelCoverage = (['抖音', '天猫'] as const).every(
      (platform) =>
        products.every((product) =>
          rules.filter(
            (rule) => rule.productId === product,
          ).every((rule) => {
            const values = storedSubModels[platform][week]?.[product];
            return Boolean(
              values &&
              Object.prototype.hasOwnProperty.call(values, rule.subModel),
            );
          }),
        ),
    );
    const storedResult: WarehouseSalesResult | null =
      data.warehouseSalesSyncedAt && data.revisions?.warehouseCaliber?.physicalOutbound === 1
        ? {
            available: true,
            values: data.warehouseSales,
            subModelValues: storedSubModels,
            subModelAvailable: hasCompleteSubModelCoverage,
            reason: 'available',
            recordCount:
              data.sources.find((source) => source.id === 'warehouse-sales')
                ?.records ?? 0,
          }
        : null;
    if (storedResult?.subModelAvailable) return storedResult;
    if (this.warehouseSales) {
      const liveResult = await this.warehouseSales.getWeeklySales(
        [week],
        ['抖音', '天猫'],
        products,
        configuredSubModelRules(data.productMappings),
      );
      if (liveResult.available) return liveResult;
    }
    return storedResult;
  }

  private buildSalesPreview(
    week: string,
    data = this.store.read(),
    warehouseResult: WarehouseSalesResult | null = null,
  ): WeeklySalesPreviewItem[] {
    const rules = catalogSubModelRules(data.productMappings);
    return this.configuredProductIds(data).map((productId) => {
      const qualityReturnExchanges = data.records.filter(
        (row) =>
          row.week === week &&
          row.product === productId &&
          isQualityReturnExchange(row, data.productMappings),
      ).length;
      const storedSalesQuantity = data.sales[week]?.[productId] ?? null;
      const breakdown = data.salesBreakdown[week]?.[productId];
      const selfOperatedQuantity =
        breakdown?.selfOperatedQuantity ??
        (storedSalesQuantity == null ? null : storedSalesQuantity);
      const popQuantity = storedSalesQuantity == null ? null : 0;
      const salesQuantity = selfOperatedQuantity;
      const subModelCell = (
        values: Record<string, number> | undefined,
        total: number | null,
        subModel: string,
      ) => {
        if (values && Object.prototype.hasOwnProperty.call(values, subModel)) {
          return values[subModel] ?? 0;
        }
        return total === 0 ? 0 : null;
      };
      const warehouseCell = (platform: WarehousePlatform, subModel: string) => {
        if (!warehouseResult?.available || !warehouseResult.subModelAvailable) {
          return null;
        }
        const values =
          warehouseResult.subModelValues[platform][week]?.[productId];
        return values && Object.prototype.hasOwnProperty.call(values, subModel)
          ? (values[subModel] ?? 0)
          : null;
      };
      const subModelSales = rules.filter(
        (rule) => rule.productId === productId,
      ).map((rule) => {
        const jdSelfOperated = subModelCell(
          breakdown?.selfOperatedBySubModel,
          selfOperatedQuantity,
          rule.subModel,
        );
        const jdPop = selfOperatedQuantity === 0 ? 0 : null;
        const tmall = warehouseCell('天猫', rule.subModel);
        const douyin = warehouseCell('抖音', rule.subModel);
        const channels = [jdSelfOperated, tmall, douyin];
        return {
          subModel: rule.subModel,
          variantType: rule.variantType,
          jdSelfOperated,
          jdPop,
          tmall,
          douyin,
          total: channels.some((value) => value == null)
            ? null
            : channels.reduce<number>((sum, value) => sum + Number(value), 0),
        };
      });
      const qualityReturnExchangeRate = safeRate(
        qualityReturnExchanges,
        salesQuantity,
      );
      return {
        productId,
        salesQuantity,
        selfOperatedQuantity,
        selfOperatedBySubModel: breakdown?.selfOperatedBySubModel,
        popQuantity,
        popBySubModel: undefined,
        subModelSales,
        qualityReturnExchanges,
        qualityReturnExchangeRate,
        highFrequency:
          qualityReturnExchangeRate != null &&
          qualityReturnExchangeRate > HIGH_FREQUENCY_THRESHOLD,
        revision: data.revisions[week]?.[productId] ?? 0,
      };
    });
  }

  async getTicketEfficiencyDashboard(
    selectedWeek?: string,
  ): Promise<TicketEfficiencyDashboardDto> {
    const records = Array.from({ length: 84 }, (_, i) => {
      const day = Math.floor(i / 2);
      const stamp = (shift: number) => new Date(Date.UTC(2026, 9, 19 + day + shift, 4)).toISOString();
      const days = i % 5 === 0 ? null : Math.min(1 + (i % 6), 41 - day);
      return {
        id: 'demo-' + i, bugCode: 'DEMO-' + (100 + i),
        product: ['F5PRO', 'FP4', 'F5S'][i % 3],
        primaryIssue: '软件', secondaryIssue: i % 2 ? '连接' : '配置', tertiaryIssue: '',
        source: '合成数据', status: days === null ? '跟进中' : '已解决',
        followUpStatus: '', owner: '示例团队', handler: '成员' + (i % 4 + 1),
        detail: '模拟工单', followUpRecord: '', createdAt: stamp(0),
        closedAt: days === null ? null : stamp(days), closeDays: days, detailUrl: '',
      };
    });
    const sourceResult = { records, totalRows: records.length };
    const currentWeek = selectedWeek || undefined;
    if (currentWeek) this.assertWeek(currentWeek);
    const dashboard = buildTicketEfficiencyDashboard(sourceResult, currentWeek);
    return { ...dashboard, source: { ...dashboard.source, url: '', name: '合成工单' } };
  }

  async publishTicketEfficiencyBrief(
    payload: TicketEfficiencyPublishRequest,
  ): Promise<TicketEfficiencyPublishResult> {
    throw new ServiceUnavailableException('演示版不发送群消息');
  }

  private assertWeek(week: string) {
    if (!WEEK_PATTERN.test(week))
      throw new BadRequestException('周次格式应为 YYYY-Www');
  }
}
