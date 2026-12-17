import * as XLSX from 'xlsx';
import type {
  ReturnRateImportRowInput,
  ReturnRatePeriodDays,
} from '@shared/api.interface';

export interface ReturnRateFilePreview {
  rows: ReturnRateImportRowInput[];
  detectedWeek: string | null;
  exportedAt: Date | null;
}

const SKU_HEADERS = ['SKU编码', 'SKU', '商品SKU', '商品编码', '货号'];
const SPU_HEADERS = ['对应SPU编码', 'SPU编码', '商品SPU', 'SPU'];
const PRODUCT_HEADERS = [
  '商品信息',
  '商品名称',
  '商品名',
  'SKU名称',
  '产品名称',
  '商品标题',
];
const RATE_HEADERS = [
  '品质售后退货率',
  '品质售后退率',
  '品质退货率',
  '品退率',
  '退货率',
];
const ORDER_HEADERS = [
  '品牌售后订单量',
  '品质售后订单量',
  '品质售后退货订单量',
  '品质退货订单量',
  '品质退货量',
];
const REASON_HEADERS = [
  'TOP1品牌退货原因',
  'TOP1品质退货原因',
  'TOP1退货原因',
  '品质退货原因',
];
const INDUSTRY_HEADERS = ['行业水平', '行业均值水平', '行业对比'];

function normalizeHeader(value: unknown): string {
  return String(value ?? '')
    .normalize('NFKC')
    .trim()
    .replace(/[\s（）()【】\[\]：:_%/\\-]+/gu, '')
    .toLocaleUpperCase();
}

function findColumn(headers: unknown[], aliases: string[]): number {
  const normalizedAliases = aliases.map(normalizeHeader);
  return headers.findIndex((header: unknown) => {
    const normalized = normalizeHeader(header);
    return normalizedAliases.some(
      (alias: string) => normalized === alias || normalized.includes(alias),
    );
  });
}

function findRateColumn(
  headers: unknown[],
  periodDays: ReturnRatePeriodDays,
): number {
  const periodLabel = `${periodDays}天`;
  const periodColumn = headers.findIndex((header: unknown) => {
    const normalized = normalizeHeader(header);
    return (
      normalized.includes(normalizeHeader(periodLabel)) &&
      RATE_HEADERS.some((alias: string) =>
        normalized.includes(normalizeHeader(alias)),
      )
    );
  });
  return periodColumn >= 0 ? periodColumn : findColumn(headers, RATE_HEADERS);
}

function normalizeSkuCode(value: unknown): string {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return Math.trunc(value).toString();
  }
  const raw = String(value ?? '')
    .normalize('NFKC')
    .trim()
    .replace(/\s+/gu, '')
    .replace(/[.]0+$/u, '');
  if (/^\d+(?:[.]\d+)?E[+-]?\d+$/iu.test(raw)) {
    const numeric = Number(raw);
    return Number.isFinite(numeric) ? Math.trunc(numeric).toString() : '';
  }
  return raw;
}

function parseRate(value: unknown): number | null {
  if (value == null || value === '') return null;
  const text = String(value).trim();
  const numeric = Number(text.replace(/[%％,，]/gu, ''));
  if (!Number.isFinite(numeric) || numeric < 0) return null;
  const normalized =
    /[%％]/u.test(text) || numeric > 1 ? numeric / 100 : numeric;
  return normalized <= 1 ? normalized : null;
}

function parseOptionalNumber(value: unknown): number | null {
  if (value == null || value === '') return null;
  const numeric = Number(String(value).replace(/[,，]/gu, '').trim());
  return Number.isFinite(numeric) ? numeric : null;
}

function cellText(value: unknown): string {
  return String(value ?? '').trim();
}

function isoWeek(date: Date): string {
  const shanghai = new Date(date.getTime() + 8 * 60 * 60 * 1000);
  const target = new Date(
    Date.UTC(
      shanghai.getUTCFullYear(),
      shanghai.getUTCMonth(),
      shanghai.getUTCDate(),
    ),
  );
  const dayNumber = target.getUTCDay() || 7;
  target.setUTCDate(target.getUTCDate() + 4 - dayNumber);
  const yearStart = new Date(Date.UTC(target.getUTCFullYear(), 0, 1));
  const weekNumber = Math.ceil(
    ((target.getTime() - yearStart.getTime()) / 86400000 + 1) / 7,
  );
  return `${target.getUTCFullYear()}-W${String(weekNumber).padStart(2, '0')}`;
}

function getWorkbookCreatedDate(workbook: XLSX.WorkBook): Date | null {
  const rawDate = workbook.Props?.CreatedDate;
  if (!rawDate) return null;
  const date = rawDate instanceof Date ? rawDate : new Date(rawDate);
  return Number.isNaN(date.getTime()) ? null : date;
}

export async function parseReturnRateFilePreview(
  file: File,
  periodDays: ReturnRatePeriodDays,
): Promise<ReturnRateFilePreview> {
  const workbook = XLSX.read(await file.arrayBuffer(), {
    type: 'array',
    cellDates: false,
  });
  const sheetName = workbook.SheetNames[0];
  if (!sheetName) throw new Error('文件中没有可读取的工作表');
  const sheet = workbook.Sheets[sheetName];
  const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
    header: 1,
    raw: true,
    defval: null,
  });
  const headerIndex = rows.findIndex((row: unknown[]) => {
    const skuIndex = findColumn(row, SKU_HEADERS);
    const rateIndex = findRateColumn(row, periodDays);
    return skuIndex >= 0 && rateIndex >= 0;
  });
  if (headerIndex < 0) {
    throw new Error('未找到“SKU编码”和“品质售后退货率”表头');
  }
  const headers = rows[headerIndex];
  const skuIndex = findColumn(headers, SKU_HEADERS);
  const spuIndex = findColumn(headers, SPU_HEADERS);
  const productIndex = findColumn(headers, PRODUCT_HEADERS);
  const rateIndex = findRateColumn(headers, periodDays);
  const orderIndex = findColumn(headers, ORDER_HEADERS);
  const reasonIndex = findColumn(headers, REASON_HEADERS);
  const industryIndex = findColumn(headers, INDUSTRY_HEADERS);

  const parsedRows: ReturnRateImportRowInput[] = [];
  rows.slice(headerIndex + 1).forEach((row: unknown[]) => {
    const skuCode = normalizeSkuCode(row[skuIndex]);
    const returnRate = parseRate(row[rateIndex]);
    if (!skuCode || returnRate == null) return;
    parsedRows.push({
      skuCode,
      spuCode: spuIndex >= 0 ? normalizeSkuCode(row[spuIndex]) : skuCode,
      productName: productIndex >= 0 ? cellText(row[productIndex]) : '',
      returnRate,
      returnOrders:
        orderIndex >= 0 ? parseOptionalNumber(row[orderIndex]) : null,
      topReason: reasonIndex >= 0 ? cellText(row[reasonIndex]) : '',
      industryLevel: industryIndex >= 0 ? cellText(row[industryIndex]) : '',
    });
  });
  if (!parsedRows.length) {
    throw new Error('表格中没有同时包含SKU编码和有效品退率的数据行');
  }
  const exportedAt = getWorkbookCreatedDate(workbook);
  return {
    rows: parsedRows,
    detectedWeek: exportedAt ? isoWeek(exportedAt) : null,
    exportedAt,
  };
}

export async function parseReturnRateFile(
  file: File,
  periodDays: ReturnRatePeriodDays,
): Promise<ReturnRateImportRowInput[]> {
  return (await parseReturnRateFilePreview(file, periodDays)).rows;
}
