import type {
  TicketEfficiencyDashboardDto,
  TicketEfficiencyOverviewDto,
  TicketEfficiencyTrendDto,
  TicketProductEfficiencyDto,
  TicketRecordDto,
} from '@shared/api.interface';
import { isResolvedTicketStatus, TICKET_SOURCE } from './ticket-source';

const DAY_MS = 86_400_000;
const SHANGHAI_TIME_ZONE = 'Asia/Shanghai';

type TicketSourceResult = {
  records: TicketRecordDto[];
  totalRows: number;
  closeTimeAvailable?: boolean;
  skippedRecords?: number;
  sourceUrl?: string;
  sourceName?: string;
};

type TicketWeekRange = {
  start: string;
  end: string;
};

function businessDate(value: string | Date): string {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: SHANGHAI_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const read = (type: Intl.DateTimeFormatPartTypes): string =>
    parts.find((part: Intl.DateTimeFormatPart) => part.type === type)?.value ?? '';
  return `${read('year')}-${read('month')}-${read('day')}`;
}

function dateOnlyToUtc(value: string): Date {
  return new Date(`${value}T12:00:00.000Z`);
}

export function ticketIsoWeek(value: string | Date): string {
  const dateOnly = businessDate(value);
  const date = dateOnlyToUtc(dateOnly);
  const day = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(date.getUTCFullYear(), 0, 1));
  const weekNumber = Math.ceil(
    ((date.getTime() - yearStart.getTime()) / DAY_MS + 1) / 7,
  );
  return `${date.getUTCFullYear()}-W${String(weekNumber).padStart(2, '0')}`;
}

export function ticketWeekRange(week: string): TicketWeekRange {
  const [yearText, weekText] = week.split('-W');
  const year = Number(yearText);
  const weekNumber = Number(weekText);
  const jan4 = new Date(Date.UTC(year, 0, 4));
  const jan4Day = jan4.getUTCDay() || 7;
  const monday = new Date(jan4);
  monday.setUTCDate(jan4.getUTCDate() - jan4Day + 1 + (weekNumber - 1) * 7);
  const sunday = new Date(monday);
  sunday.setUTCDate(monday.getUTCDate() + 6);
  return {
    start: monday.toISOString().slice(0, 10),
    end: sunday.toISOString().slice(0, 10),
  };
}

function inRange(value: string | null, range: TicketWeekRange): boolean {
  if (!value) return false;
  const date = businessDate(value);
  return date >= range.start && date <= range.end;
}

function average(values: number[]): number | null {
  if (!values.length) return null;
  return Number(
    (values.reduce((sum: number, value: number) => sum + value, 0) / values.length).toFixed(1),
  );
}

function percentile(values: number[], target: number): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((left: number, right: number) => left - right);
  const position = (sorted.length - 1) * target;
  const lower = Math.floor(position);
  const upper = Math.ceil(position);
  return Number((sorted[lower] + (sorted[upper] - sorted[lower]) * (position - lower)).toFixed(1));
}

function daysBetween(start: string, end: string): number {
  return Math.max(
    0,
    Math.floor(
      (dateOnlyToUtc(end).getTime() - dateOnlyToUtc(start).getTime()) / DAY_MS,
    ),
  );
}

function closeDays(rows: TicketRecordDto[]): number[] {
  return rows
    .map((row: TicketRecordDto) => row.closeDays)
    .filter((value: number | null): value is number => value != null);
}

function statusConflict(row: TicketRecordDto): boolean {
  const resolved = isResolvedTicketStatus(row.status);
  return Boolean((row.closedAt && !resolved) || (!row.closedAt && resolved));
}

function scoreProduct(
  newCount: number,
  closedCount: number,
  openCount: number,
  over14dOpenCount: number,
  avgCloseDays: number | null,
  within7dCloseRate: number | null,
): number {
  if (newCount === 0 && closedCount === 0 && openCount === 0) return 0;
  const throughput = newCount > 0 ? Math.min(1, closedCount / newCount) : closedCount > 0 ? 1 : 0;
  const backlogHealth = openCount > 0 ? Math.max(0, 1 - over14dOpenCount / openCount) : 1;
  const speed = avgCloseDays == null ? 0 : Math.max(0, 1 - avgCloseDays / 30);
  return Math.round(
    (throughput * 0.4 + (within7dCloseRate ?? 0) * 0.25 + backlogHealth * 0.25 + speed * 0.1) *
      100,
  );
}

export function buildTicketEfficiencyDashboard(
  sourceResult: TicketSourceResult,
  selectedWeek: string | undefined,
  now = new Date(),
): TicketEfficiencyDashboardDto {
  const records = sourceResult.records;
  const todayWeek = ticketIsoWeek(now);
  const latestDataWeek = records
    .flatMap((row: TicketRecordDto) => [
      ticketIsoWeek(row.createdAt),
      row.closedAt ? ticketIsoWeek(row.closedAt) : '',
    ])
    .filter((week: string) => week && week <= todayWeek)
    .sort()
    .at(-1);
  const currentWeek = selectedWeek || latestDataWeek || todayWeek;
  const range = ticketWeekRange(currentWeek);
  const today = businessDate(now);
  const asOf = range.end < today ? range.end : today;
  const weeks = Array.from(
    new Set(
      records.flatMap((row: TicketRecordDto) => [
        ticketIsoWeek(row.createdAt),
        row.closedAt ? ticketIsoWeek(row.closedAt) : '',
      ]),
    ),
  )
    .filter(Boolean)
    .filter((week: string) => week <= todayWeek)
    .sort()
    .slice(-12);
  if (!weeks.includes(currentWeek)) weeks.push(currentWeek);
  weeks.sort();

  const createdInWeek = records.filter((row: TicketRecordDto) =>
    inRange(row.createdAt, range),
  );
  const closedInWeek = records.filter((row: TicketRecordDto) =>
    inRange(row.closedAt, range),
  );
  const dateBasedOpenAtEnd = records
    .filter((row: TicketRecordDto) => {
      const created = businessDate(row.createdAt);
      const closed = row.closedAt ? businessDate(row.closedAt) : '';
      return created <= asOf && (!closed || closed > asOf);
    })
    .sort((left: TicketRecordDto, right: TicketRecordDto) =>
      left.createdAt.localeCompare(right.createdAt),
    );
  const hasCloseTime = sourceResult.closeTimeAvailable !== false;
  // Without close dates only the current status is known; historical backlog is unavailable.
  const openAtEnd = hasCloseTime ? dateBasedOpenAtEnd : records.filter((row) =>
    businessDate(row.createdAt) <= asOf && Boolean(row.status) && !isResolvedTicketStatus(row.status));
  const weeklyCloseDays = closeDays(closedInWeek);
  const knownAtEnd = records.filter(
    (row: TicketRecordDto) => businessDate(row.createdAt) <= asOf,
  );
  const allClosed = knownAtEnd.filter(
    (row: TicketRecordDto) => row.closedAt && businessDate(row.closedAt) <= asOf,
  );
  const openDays = openAtEnd.map((row: TicketRecordDto) =>
    daysBetween(businessDate(row.createdAt), asOf),
  );
  const over7dOpenCount = openDays.filter((value: number) => value > 7).length;
  const over14dOpenCount = openDays.filter((value: number) => value > 14).length;
  const over30dOpenCount = openDays.filter((value: number) => value > 30).length;
  const overview: TicketEfficiencyOverviewDto = {
    week: currentWeek,
    weekStart: range.start,
    weekEnd: range.end,
    newCount: createdInWeek.length,
    closedCount: hasCloseTime ? closedInWeek.length : null,
    netChange: hasCloseTime ? createdInWeek.length - closedInWeek.length : null,
    openCount: openAtEnd.length,
    closeRate:
      hasCloseTime && createdInWeek.length > 0
        ? Number((closedInWeek.length / createdInWeek.length).toFixed(4))
        : null,
    overallCloseRate:
      hasCloseTime && knownAtEnd.length > 0
        ? Number((allClosed.length / knownAtEnd.length).toFixed(4))
        : null,
    avgCloseDays: average(weeklyCloseDays),
    medianCloseDays: percentile(weeklyCloseDays, 0.5),
    p90CloseDays: percentile(weeklyCloseDays, 0.9),
    within7dCloseRate:
      weeklyCloseDays.length > 0
        ? Number(
            (
              weeklyCloseDays.filter((value: number) => value <= 7).length /
              weeklyCloseDays.length
            ).toFixed(4),
          )
        : null,
    avgOpenDays: average(openDays),
    over7dOpenCount,
    over14dOpenCount,
    over30dOpenCount,
    statusConflictCount: hasCloseTime ? knownAtEnd.filter(statusConflict).length : 0,
    generatedAt: now.toISOString(),
  };

  const trend: TicketEfficiencyTrendDto[] = weeks.map((week: string) => {
    const weekRange = ticketWeekRange(week);
    const weekAsOf = weekRange.end < today ? weekRange.end : today;
    const created = records.filter((row: TicketRecordDto) => inRange(row.createdAt, weekRange));
    const closed = records.filter((row: TicketRecordDto) => inRange(row.closedAt, weekRange));
    const open = records.filter((row: TicketRecordDto) => {
      const createdDate = businessDate(row.createdAt);
      const closedDate = row.closedAt ? businessDate(row.closedAt) : '';
      return createdDate <= weekAsOf && (!closedDate || closedDate > weekAsOf);
    });
    const durations = closeDays(closed);
    return {
      week,
      newCount: created.length,
      closedCount: hasCloseTime ? closed.length : null,
      openCount: hasCloseTime ? open.length : null,
      avgCloseDays: average(durations),
      medianCloseDays: percentile(durations, 0.5),
    };
  });

  const products = [...new Set(records.map((row: TicketRecordDto) => row.product || '未填写'))].sort();
  const productRanking: TicketProductEfficiencyDto[] = products
    .map((product: string) => {
      const rows = records.filter((row: TicketRecordDto) => (row.product || '未填写') === product);
      const created = rows.filter((row: TicketRecordDto) => inRange(row.createdAt, range));
      const closed = rows.filter((row: TicketRecordDto) => inRange(row.closedAt, range));
      const open = openAtEnd.filter((row: TicketRecordDto) => (row.product || '未填写') === product);
      const durations = closeDays(closed);
      const productOpenDays = open.map((row: TicketRecordDto) =>
        daysBetween(businessDate(row.createdAt), asOf),
      );
      const overdue = productOpenDays.filter((value: number) => value > 14).length;
      const avgCloseDays = average(durations);
      const within7dCloseRate =
        durations.length > 0
          ? Number(
              (
                durations.filter((value: number) => value <= 7).length /
                durations.length
              ).toFixed(4),
            )
          : null;
      return {
        rank: 0,
        product,
        newCount: created.length,
        closedCount: hasCloseTime ? closed.length : null,
        openCount: open.length,
        closeRate:
          hasCloseTime && created.length > 0
            ? Number((closed.length / created.length).toFixed(4))
            : null,
        avgCloseDays,
        medianCloseDays: percentile(durations, 0.5),
        within7dCloseRate,
        avgOpenDays: average(productOpenDays),
        over14dOpenCount: overdue,
        efficiencyScore: hasCloseTime ? scoreProduct(
          created.length,
          closed.length,
          open.length,
          overdue,
          avgCloseDays,
          within7dCloseRate,
        ) : null,
      };
    })
    .filter((item: TicketProductEfficiencyDto) =>
      item.newCount > 0 || (item.closedCount ?? 0) > 0 || item.openCount > 0,
    )
    .sort(
      (left: TicketProductEfficiencyDto, right: TicketProductEfficiencyDto) =>
        (right.efficiencyScore ?? 0) - (left.efficiencyScore ?? 0) ||
        (right.closedCount ?? 0) - (left.closedCount ?? 0) ||
        left.over14dOpenCount - right.over14dOpenCount ||
        left.product.localeCompare(right.product, 'zh-CN'),
    )
    .map((item: TicketProductEfficiencyDto, index: number) => ({
      ...item,
      rank: hasCloseTime ? index + 1 : null,
    }));

  return {
    overview,
    trend,
    productRanking,
    products,
    source: {
      name: sourceResult.sourceName ?? TICKET_SOURCE.name,
      url: sourceResult.sourceUrl ?? TICKET_SOURCE.url,
      records: sourceResult.totalRows || records.length,
      latestCreatedAt:
        records.map((row: TicketRecordDto) => row.createdAt).sort().at(-1) ?? null,
      latestClosedAt:
        allClosed
          .map((row: TicketRecordDto) => row.closedAt as string)
          .sort()
          .at(-1) ?? null,
      refreshedAt: now.toISOString(),
      closeTimeAvailable: hasCloseTime,
      skippedRecords: sourceResult.skippedRecords ?? 0,
      unclassifiedStatusRecords: records.filter((row) => !row.status).length,
      resolvedStatusRecords: records.filter((row) => isResolvedTicketStatus(row.status)).length,
      note: hasCloseTime ? undefined : '新工单表未提供关闭时间；本周关闭、净变化、关闭率、关闭周期及效率分留空。未解决数按当前已填状态统计，状态空值单列；无法重建历史积压。不合并旧工单表，读取整表包含已解决记录。',
    },
  };
}
