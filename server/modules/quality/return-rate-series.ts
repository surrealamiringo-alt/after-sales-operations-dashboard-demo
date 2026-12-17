import type {
  ReturnRateIndependentVariantDto,
  ReturnRateRecordDto,
  ReturnRateUploadRecordDto,
  ReturnRateTrendSeriesV2Dto,
} from '@shared/api.interface';
import {
  RETURN_RATE_CUTOVER_WEEK,
  RETURN_RATE_DEFAULT_THRESHOLD,
} from '@shared/api.interface';
import {
  displayProductName,
  normalizeProductFamily,
} from '@shared/product-submodels';
import { isTrackedProductWeek, weeksBetween } from '@shared/quality-scope';

/** Product is only a card/filter grouping. Every curve retains its source SKU. */
export function buildReturnRateSeries(
  uploads: ReturnRateUploadRecordDto[],
  legacy: ReturnRateRecordDto[],
  options: {
    week: string;
    period: number;
    dimension: string;
    product: string;
    subModel: string;
    products: string[];
  },
): ReturnRateTrendSeriesV2Dto[] {
  const selected = (product: string): boolean =>
    options.products.includes(product) &&
    (options.product === '全部产品' || product === options.product);
  const records = uploads.filter(
    (row) =>
      row.periodDays === options.period &&
      row.week <= options.week &&
      selected(row.product) &&
      isTrackedProductWeek(row.product, row.week) &&
      (options.subModel === '全部子型号' || row.subModel === options.subModel),
  );
  const oldRecords =
    options.period === 30 &&
    options.dimension === 'spu' &&
    options.subModel === '全部子型号'
      ? legacy.filter(
          (row) =>
            row.week < RETURN_RATE_CUTOVER_WEEK &&
            row.week <= options.week &&
            row.isStandardVariant &&
            selected(normalizeProductFamily(row.spu)) &&
            isTrackedProductWeek(normalizeProductFamily(row.spu), row.week),
        )
      : [];
  const groups = new Map<
    string,
    {
      product: string;
      label: string;
      subModel: string;
      variants: Map<string, ReturnRateIndependentVariantDto>;
    }
  >();
  const append = (
    product: string,
    subModel: string,
    sku: string,
    label: string,
    variantType: ReturnRateUploadRecordDto['variantType'],
    source: 'upload' | 'legacy',
    week: string,
    rate: number,
  ): void => {
    const key =
      options.dimension === 'spu' ? `product:${product}` : `sku:${sku}`;
    const group = groups.get(key) ?? {
      product,
      label: options.dimension === 'spu' ? displayProductName(product) : label,
      subModel: options.dimension === 'spu' ? '' : subModel,
      variants: new Map(),
    };
    const variantKey = `${source}:${product}:${sku}`;
    const item = group.variants.get(variantKey) ?? {
      key: variantKey,
      label,
      subModel,
      skuCode: sku,
      variantType,
      source,
      points: [],
    };
    item.points.push({ week, returnRate: rate });
    group.variants.set(variantKey, item);
    groups.set(key, group);
  };
  records.forEach((row) =>
    append(
      row.product,
      row.subModel,
      row.skuCode,
      row.subModel || row.productName || row.skuCode,
      row.variantType,
      'upload',
      row.week,
      row.returnRate,
    ),
  );
  oldRecords.forEach((row) =>
    append(
      normalizeProductFamily(row.spu),
      row.sku,
      row.sku,
      `${row.sku || '标准款'}（W42及以前旧快照）`,
      row.variantType,
      'legacy',
      row.week,
      row.returnRate,
    ),
  );
  return [...groups]
    .map(([key, group]) => {
      const knownWeeks = [
        ...new Set([
          RETURN_RATE_CUTOVER_WEEK,
          options.week,
          ...[...group.variants.values()].flatMap((item) =>
            item.points.map((point) => point.week),
          ),
        ]),
      ].sort();
      const weeks = weeksBetween(knownWeeks[0], options.week);
      const variants = [...group.variants.values()].map((item) => {
        const rates = new Map(
          item.points.map((point) => [point.week, point.returnRate]),
        );
        return {
          ...item,
          points: weeks.map((week) => ({
            week,
            returnRate: rates.get(week) ?? null,
          })),
        };
      });
      return {
        key,
        product: group.product,
        label: group.label,
        subModel: group.subModel,
        threshold: RETURN_RATE_DEFAULT_THRESHOLD,
        trackingStopped: !isTrackedProductWeek(group.product, options.week),
        variants,
        hasStandardData: variants.some((item) => item.variantType !== '联名款'),
        hasCollaborationData: variants.some(
          (item) => item.variantType === '联名款',
        ),
        points: weeks.map((week) => ({
          week,
          standardRate: null,
          collaborationRate: null,
          standardSkuCount: 0,
          collaborationSkuCount: 0,
        })),
        collaborationVariants: [],
      };
    })
    .sort((left, right) => {
      const priority = (product: string): number =>
        product === 'GPA6' ? 0 : product === 'GPA6PRO' ? 1 : 2;
      return (
        priority(left.product) - priority(right.product) ||
        left.label.localeCompare(right.label, 'zh-CN')
      );
    });
}
