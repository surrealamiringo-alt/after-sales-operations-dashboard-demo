import type { SyncJobDto } from './api.interface';

export function syncJobSkippedCount(job: SyncJobDto): number {
  return job.skippedCount ?? (job.status === 'succeeded' ? job.failedCount : 0);
}

export function syncJobCountLabel(job: SyncJobDto): string {
  if (job.status === 'failed' || job.countsVerified === false) {
    return '本次数量未核实';
  }
  return `${job.totalCount.toLocaleString('zh-CN')} 条`;
}
