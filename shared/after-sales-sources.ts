import type {
  AfterSalesRecordDto,
  AfterSalesSourceId,
} from './api.interface';

export const AFTER_SALES_SOURCE_IDS: readonly AfterSalesSourceId[] = [
  'sheet',
  'cooler-b9-base',
  'cooler-bs3-base',
  'keyboard-fs68-base',
];

export const AFTER_SALES_SOURCE_NAMES: Record<AfterSalesSourceId, string> = {
  sheet: '2026 数据总表 · 手柄线',
  'cooler-b9-base': 'B9 退换数据 · 散热器',
  'cooler-bs3-base': 'BS3 退换数据 · 散热器',
  'keyboard-fs68-base': 'FS68 退换数据 · 键盘',
};

export const BASE_AFTER_SALES_SOURCES = [
  {
    id: 'cooler-b9-base',
    baseToken: 'demoResource',
    tableId: 'demoRef1005',
    name: AFTER_SALES_SOURCE_NAMES['cooler-b9-base'],
    productLine: '散热线',
  },
  {
    id: 'cooler-bs3-base',
    baseToken: 'demoResource',
    tableId: 'demoRef1006',
    name: AFTER_SALES_SOURCE_NAMES['cooler-bs3-base'],
    productLine: '散热线',
  },
  {
    id: 'keyboard-fs68-base',
    baseToken: 'demoResource',
    tableId: 'demoRef1007',
    name: AFTER_SALES_SOURCE_NAMES['keyboard-fs68-base'],
    productLine: '键盘线',
  },
] as const;

export function isAfterSalesSourceId(id: string): id is AfterSalesSourceId {
  return AFTER_SALES_SOURCE_IDS.some((sourceId) => sourceId === id);
}

/** Product names are not source identity: preserve unrelated/unknown Base rows. */
export function afterSalesSourceId(
  row: AfterSalesRecordDto,
): AfterSalesSourceId | undefined {
  if (row.sourceId && isAfterSalesSourceId(row.sourceId)) return row.sourceId;
  const base = BASE_AFTER_SALES_SOURCES.find((source) =>
    row.id.startsWith(`base-${source.tableId}-`),
  );
  if (base) return base.id;
  return row.source === '飞书电子表格' ? 'sheet' : undefined;
}

export interface AfterSalesReplacementScope {
  sourceId: AfterSalesSourceId;
  /** Absent means the complete source; an array limits replacement to weeks. */
  weeks?: string[];
}

export function inAfterSalesScope(
  row: AfterSalesRecordDto,
  scope: AfterSalesReplacementScope,
): boolean {
  return afterSalesSourceId(row) === scope.sourceId &&
    (!scope.weeks || scope.weeks.includes(row.week));
}

export function mergeAfterSalesSourceRecords(
  current: AfterSalesRecordDto[],
  incoming: AfterSalesRecordDto[],
  scope: AfterSalesReplacementScope,
): AfterSalesRecordDto[] {
  const incomingIds = new Set(incoming.map((row) => row.id));
  return [
    ...current.filter((row) =>
      !inAfterSalesScope(row, scope) &&
      !(afterSalesSourceId(row) === scope.sourceId && incomingIds.has(row.id)),
    ),
    ...incoming,
  ];
}
