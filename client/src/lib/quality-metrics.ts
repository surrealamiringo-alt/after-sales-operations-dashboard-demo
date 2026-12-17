export type AfterSalesRecord = {
  id: string;
  week: string;
  month: string;
  date: string;
  afterSalesType: '退货' | '换货' | '维修';
  product: string;
  productModel: string;
  orderNo: string;
  sn: string;
  platform: string;
  productLine: string;
  returnCategory: string;
  returnReason: string;
  actualIssue: string;
  sku: string;
  customerReason: string;
  source: '飞书电子表格' | '飞书多维表格';
};

export type WeeklySales = Record<string, Record<string, number | null>>;

export const HIGH_FREQUENCY_THRESHOLD = 0.015;
const COLLABORATION_VARIANT_PATTERN =
  /EVA|龙珠|明末|明日|影之刃|终末地|绝区零|绫波零/i;

export function isStandardAfterSalesRecord(
  record: Pick<AfterSalesRecord, 'sku'>,
) {
  return !COLLABORATION_VARIANT_PATTERN.test(record.sku ?? '');
}

export function isReturnExchangeRecord(
  record: Pick<AfterSalesRecord, 'afterSalesType'>,
) {
  return record.afterSalesType === '退货' || record.afterSalesType === '换货';
}

export function isQualityReturnExchange(record: AfterSalesRecord) {
  return (
    isReturnExchangeRecord(record) &&
    record.returnCategory === '质量' &&
    isStandardAfterSalesRecord(record)
  );
}

export function qualityReturnExchangeCount(records: AfterSalesRecord[]) {
  return records.filter(isQualityReturnExchange).length;
}

export function safeRate(numerator: number, denominator: number | null | undefined) {
  if (denominator == null || denominator <= 0) return null;
  return numerator / denominator;
}

export function isHighFrequency(rate: number | null) {
  return rate != null && rate > HIGH_FREQUENCY_THRESHOLD;
}

export function ratioOfSums(
  rows: Array<{ returns: number; sales: number | null | undefined }>,
) {
  const returns = rows.reduce((sum, row) => sum + row.returns, 0);
  const sales = rows.reduce((sum, row) => sum + (row.sales ?? 0), 0);
  return safeRate(returns, sales);
}

export function compareRate(current: number | null, previous: number | null) {
  if (current == null || previous == null || previous === 0) return null;
  return (current - previous) / previous;
}

export function percent(value: number | null, digits = 2) {
  if (value == null) return '待录入销量';
  return `${(value * 100).toFixed(digits)}%`;
}

export function formatIsoWeekRange(week: string) {
  const monday = isoWeekMonday(week);
  if (!monday) return '';
  const sunday = new Date(monday);
  sunday.setUTCDate(monday.getUTCDate() + 6);
  const formatDate = (date: Date) =>
    `${String(date.getUTCMonth() + 1).padStart(2, '0')}/${String(date.getUTCDate()).padStart(2, '0')}`;
  return `${formatDate(monday)}–${formatDate(sunday)}`;
}

function isoWeekMonday(week: string) {
  const match = /^(\d{4})-W(\d{2})$/.exec(week);
  if (!match) return null;
  const year = Number(match[1]);
  const weekNumber = Number(match[2]);
  const januaryFourth = new Date(Date.UTC(year, 0, 4));
  const januaryFourthDay = januaryFourth.getUTCDay() || 7;
  const monday = new Date(januaryFourth);
  monday.setUTCDate(
    januaryFourth.getUTCDate() -
      (januaryFourthDay - 1) +
      (weekNumber - 1) * 7,
  );
  return monday;
}

function formatIsoWeek(date: Date) {
  const thursday = new Date(date);
  const day = thursday.getUTCDay() || 7;
  thursday.setUTCDate(thursday.getUTCDate() + 4 - day);
  const isoYear = thursday.getUTCFullYear();
  const yearStart = new Date(Date.UTC(isoYear, 0, 1));
  const weekNumber = Math.ceil(
    ((thursday.getTime() - yearStart.getTime()) / 86400000 + 1) / 7,
  );
  return `${isoYear}-W${String(weekNumber).padStart(2, '0')}`;
}

/**
 * Expands selected ISO-week boundaries into every calendar week in between.
 * This deliberately retains weeks with no records yet, so a range such as
 * 2026-W38 through 2026-W40 always represents a three-week period.
 */
export function expandIsoWeekRange(startWeek: string, endWeek: string) {
  const start = isoWeekMonday(startWeek);
  const end = isoWeekMonday(endWeek);
  if (!start || !end) return [];
  const rangeStart = start <= end ? start : end;
  const rangeEnd = start <= end ? end : start;
  const weeks: string[] = [];
  const cursor = new Date(rangeStart);
  while (cursor <= rangeEnd) {
    weeks.push(formatIsoWeek(cursor));
    cursor.setUTCDate(cursor.getUTCDate() + 7);
  }
  return weeks;
}

export function latestCompletedMonth(now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
  }).formatToParts(now);
  const year = Number(
    parts.find((part: Intl.DateTimeFormatPart) => part.type === 'year')?.value,
  );
  const month = Number(
    parts.find((part: Intl.DateTimeFormatPart) => part.type === 'month')?.value,
  );
  const completedMonth = new Date(Date.UTC(year, month - 2, 1));
  return `${completedMonth.getUTCFullYear()}-${String(completedMonth.getUTCMonth() + 1).padStart(2, '0')}`;
}

export function latestCompletedIsoWeek(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const getPart = (type: string) => Number(parts.find((part) => part.type === type)?.value);
  const shanghaiDate = new Date(Date.UTC(getPart('year'), getPart('month') - 1, getPart('day')));
  shanghaiDate.setUTCDate(shanghaiDate.getUTCDate() - 7);
  const day = shanghaiDate.getUTCDay() || 7;
  const thursday = new Date(shanghaiDate);
  thursday.setUTCDate(shanghaiDate.getUTCDate() + (4 - day));
  const isoYear = thursday.getUTCFullYear();
  const yearStart = new Date(Date.UTC(isoYear, 0, 1));
  const weekNumber = Math.ceil(
    ((thursday.getTime() - yearStart.getTime()) / 86400000 + 1) / 7,
  );
  return `${isoYear}-W${String(weekNumber).padStart(2, '0')}`;
}

export function latestAvailableCompletedWeek(
  weeks: readonly string[],
  now: Date = new Date(),
): string | undefined {
  return completedIsoWeeks(weeks, now).at(0);
}

/** Returns dashboard week options with the current and future ISO weeks removed. */
export function completedIsoWeeks(
  weeks: readonly string[],
  now: Date = new Date(),
): string[] {
  const completedWeek: string = latestCompletedIsoWeek(now);
  return [...new Set(weeks)]
    .filter((week: string) => week <= completedWeek)
    .sort()
    .reverse();
}

export function isoWeekEndingMonth(week: string) {
  const match = /^(\d{4})-W(\d{2})$/.exec(week);
  if (!match) return '';
  const year = Number(match[1]);
  const weekNumber = Number(match[2]);
  const januaryFourth = new Date(Date.UTC(year, 0, 4));
  const januaryFourthDay = januaryFourth.getUTCDay() || 7;
  const sunday = new Date(januaryFourth);
  sunday.setUTCDate(
    januaryFourth.getUTCDate() -
      (januaryFourthDay - 1) +
      (weekNumber - 1) * 7 +
      6,
  );
  return `${sunday.getUTCFullYear()}-${String(sunday.getUTCMonth() + 1).padStart(2, '0')}`;
}
