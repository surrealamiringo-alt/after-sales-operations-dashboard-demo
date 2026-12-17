import type { QualityStoreData } from './quality.store';
import type { SourceConfigDto } from '@shared/api.interface';
import { isoWeekMondayDate } from '@shared/quality-scope';
import { AFTER_SALES_SOURCE_IDS, afterSalesSourceId, isAfterSalesSourceId } from '@shared/after-sales-sources';

function latest(values: string[]): string | null {
  return values.filter(Boolean).sort().at(-1) ?? null;
}

function syncTime(value: string | undefined): string | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}/.test(value)) return null;
  return value.includes('T') ? value : `${value.replace(' ', 'T')}:00+08:00`;
}

/** Weekly sources cannot provide an actual source business date; retain that distinction. */
function weekEnd(week: string): string {
  const date = isoWeekMondayDate(week);
  date.setUTCDate(date.getUTCDate() + 6);
  return date.toISOString().slice(0, 10);
}

export function sourceHealth(
  data: QualityStoreData,
  now = new Date(),
): SourceConfigDto[] {
  const shanghai = new Date(now.getTime() + 8 * 3600_000);
  const today = shanghai.toISOString().slice(0, 10);
  const monday = new Date(shanghai);
  monday.setUTCDate(monday.getUTCDate() - ((monday.getUTCDay() + 6) % 7));
  const mondayDay = monday.toISOString().slice(0, 10);
  const weekly = new Set([
    ...AFTER_SALES_SOURCE_IDS,
    'return-rate-base',
    'warehouse-sales',
  ]);
  return data.sources.map((source: SourceConfigDto) => {
    const jobs = data.syncJobs
      .filter((job) => job.sourceId === source.id)
      .sort((left, right) => right.startedAt.localeCompare(left.startedAt));
    const attempt = jobs[0];
    const success = jobs.find((job) => job.status === 'succeeded');
    const lastSuccessAt =
      [success?.finishedAt, source.lastSuccessAt, syncTime(source.lastSync)]
        .filter(
          (value): value is string =>
            Boolean(value) && Number.isFinite(Date.parse(value!)),
        )
        .sort((left, right) => Date.parse(left) - Date.parse(right))
        .at(-1) ?? null;
    const dates =
      source.id === 'refurb-sheet'
        ? data.refurbishmentRecords.map((row) => row.date)
        : isAfterSalesSourceId(source.id)
          ? data.records.filter((row) => afterSalesSourceId(row) === source.id).map((row) => row.date)
          : source.id === 'return-rate-base'
            ? data.returnRateRecords.map((row) => row.date)
            : [];
    const latestBusinessDate = latest(
      dates
        .map((day) => day.slice(0, 10))
        .filter((day) => /^\d{4}-\d{2}-\d{2}$/.test(day)),
    );
    const uploadAt =
      source.id === 'return-rate-base'
        ? latest(data.returnRateUploadRecords.map((row) => row.importedAt))
        : null;
    const latestCoverage =
      source.id === 'return-rate-base'
        ? latest(data.returnRateUploadRecords.map((row) => weekEnd(row.week)))
        : source.id === 'warehouse-sales'
          ? latest(
              Object.values(data.warehouseSales).flatMap((weeks) =>
                Object.keys(weeks).map(weekEnd),
              ),
            )
          : null;
    const successDay = lastSuccessAt
      ? new Date(new Date(lastSuccessAt).getTime() + 8 * 3600_000)
          .toISOString()
          .slice(0, 10)
      : '';
    const expectedFrequency = weekly.has(source.id)
      ? '每周一维护，具体钟点及宽限期待确认'
      : source.id === 'base'
        ? '持续维护'
        : '更新频率待确认';
    const freshness =
      !weekly.has(source.id) || !successDay
        ? 'unknown'
        : successDay < mondayDay
          ? 'stale'
          : latestBusinessDate &&
              latestBusinessDate <
                new Date(Date.parse(`${mondayDay}T00:00:00Z`) - 7 * 86400_000)
                  .toISOString()
                  .slice(0, 10)
            ? 'stale'
            : 'current';
    const freshnessMessage =
      freshness === 'stale'
        ? successDay < mondayDay
          ? '本周尚未成功拉取；维护钟点待确认'
          : '已拉取成功，但最新业务日期较早；请核对源更新时间或零业务期'
        : freshness === 'unknown'
          ? '新鲜度待确认；需要维护频率及源更新时间'
          : `本周已成功拉取（核查日 ${today}）`;
    const syncOutcome =
      source.status === '异常' || attempt?.status === 'failed'
        ? 'failed'
        : attempt?.status === 'succeeded' &&
            ((attempt.skippedCount ?? 0) > 0 || attempt.failedCount > 0)
          ? 'partial'
          : source.syncOutcome === 'partial' ? 'partial' : lastSuccessAt
            ? 'succeeded'
            : 'unknown';
    const importNote = uploadAt
      ? `；另有手动上传品退率至${latestCoverage}所属周（上传于${uploadAt.slice(0, 10)}），不等于Base同步成功`
      : '';
    const coverageNote =
      source.id === 'warehouse-sales' && latestCoverage
        ? `；周销量快照覆盖至${latestCoverage}所属周，源业务日期未提供`
        : '';
    return {
      ...source,
      records: isAfterSalesSourceId(source.id)
        ? data.records.filter((row) => afterSalesSourceId(row) === source.id).length
        : source.records,
      lastAttemptAt: attempt?.startedAt ?? source.lastAttemptAt ?? null,
      lastSuccessAt,
      latestBusinessDate,
      expectedFrequency,
      freshness,
      freshnessMessage: freshnessMessage + importNote + coverageNote,
      syncOutcome,
      lastErrorSummary: attempt?.status === 'failed'
        ? attempt.errorSummary ?? null
        : source.status === '异常' ? source.lastErrorSummary ?? null : null,
    };
  });
}
