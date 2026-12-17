import type {
  AfterSalesRecordDto, ImprovementHistoryDto, ImprovementMatchDto,
  ImprovementScopeDto, ProductMappingDto,
} from './api.interface';
import { canonicalSubModel, configuredSubModelRules } from './product-submodels';

export function parseImprovementSn(value: unknown) {
  const normalized = String(value ?? '').replace(/\s+/g, '').toUpperCase();
  if (!/^[A-Z0-9]{4}\d{9}$/.test(normalized)) return null;
  const year = 2000 + Number(normalized.slice(4, 6));
  const week = Number(normalized.slice(6, 8));
  const firstDay = new Date(Date.UTC(year, 0, 1)).getUTCDay();
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const maxWeek = firstDay === 4 || (firstDay === 3 && leap) ? 53 : 52;
  if (week < 1 || week > maxWeek) return null;
  return {
    normalized, prefix: normalized.slice(0, 4),
    productionWeek: `${year}-W${String(week).padStart(2, '0')}`,
    serial: Number(normalized.slice(8)), year, week,
  };
}

export function improvementRecordSku(
  row: Pick<AfterSalesRecordDto, 'product' | 'sku'>,
  mappings: ProductMappingDto[],
) {
  const configured = configuredSubModelRules(mappings);
  const sku = canonicalSubModel(row.product, row.sku, configured);
  if (sku) return sku;
  const variants = configured.filter((rule) => rule.productId === row.product);
  return variants.length === 1 ? variants[0].subModel : '';
}

export function improvementScopeMatches(
  scope: ImprovementScopeDto,
  mode: 'sn' | 'week' | 'range',
  sn: string,
) {
  const start = parseImprovementSn(scope.startSn);
  const device = parseImprovementSn(sn);
  if (!start || !device || start.prefix !== device.prefix) return false;
  if (mode === 'week') return device.productionWeek >= start.productionWeek;
  if (device.normalized.slice(4) < start.normalized.slice(4)) return false;
  if (mode !== 'range') return true;
  const end = parseImprovementSn(scope.endSn);
  return !!end && end.prefix === device.prefix &&
    device.normalized.slice(4) <= end.normalized.slice(4);
}

export function matchImprovement(
  row: AfterSalesRecordDto,
  histories: ImprovementHistoryDto[],
  mappings: ProductMappingDto[],
): ImprovementMatchDto | undefined {
  if (!['退货', '换货'].includes(row.afterSalesType)) return;
  const device = parseImprovementSn(row.sn);
  if (!device || device.year > Number(row.date.slice(0, 4))) return;
  const sku = improvementRecordSku(row, mappings);
  if (!sku) return;
  const changes = histories.filter((h) => h.enabled && h.issues.includes(row.actualIssue.trim()))
    .flatMap((h) => h.scopes.filter((s) => s.product === row.product && s.sku === sku &&
      parseImprovementSn(s.startSn)?.prefix === device.prefix).map((scope) => ({ h, scope })))
    .sort((a, b) => a.scope.startSn.slice(4).localeCompare(b.scope.startSn.slice(4)));
  // Finite trials do not terminate the permanent plan before or after their range.
  const matches = changes.filter(({ h, scope }) => improvementScopeMatches(scope, h.mode, row.sn));
  const picked = matches.filter(({ h }) => h.mode === 'range').at(-1) ?? matches.at(-1);
  if (!picked) return;
  const round = changes.findIndex((item) => item === picked) + 1;
  return {
    historyId: picked.h.id, action: picked.h.action,
    startSn: picked.scope.startSn, productionWeek: device.productionWeek,
    round, latest: changes.at(-1) === picked,
  };
}
