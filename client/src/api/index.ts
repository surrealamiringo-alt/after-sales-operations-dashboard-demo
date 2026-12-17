

import axios from 'axios';
const executeBackendRequest = (config: AxiosRequestConfig) => axios.request(config);
import {
  isAxiosError,
  type AxiosRequestConfig,
  type AxiosResponse,
} from 'axios';
import type {
  ImprovementHistoryDto, ImprovementHistoryOptionsDto, ImprovementHistorySaveRequest,
  AfterSalesPageDto,
  AfterSalesRecordDto,
  MonthlyDashboardDto,
  ProductIssueProgressRequest,
  PostImprovementReturnsDto,
  ProductAnalysisDto,
  ProductMappingListDto,
  CreateCatalogProductRequest,
  ProductMappingSaveRequest,
  QualityFilterOptionsDto,
  QualityBootstrapDto,
  RefurbComparisonDto,
  RefurbIssueMappingDto,
  RefurbIssueMappingUpsertRequest,
  ReturnHierarchyAnalysisDto,
  ReturnRateDimension,
  ReturnRateImportRequest,
  ReturnRateImportResultDto,
  ReturnRatePeriodDays,
  ReturnRateSnapshotDto,
  ReturnRateTrendDto,
  SampleShipmentFilterOptionsDto,
  SampleShipmentPageDto,
  SnRiskAnalysisDto,
  SyncJobDto,
  TopIssueDto,
  TopIssueTrendDto,
  WeeklySalesPreviewItem,
  WeeklySalesSaveRequest,
  WeeklyDashboardDto,
  WeeklyImprovementBackfillResultDto,
  WeeklyImprovementReportDto,
  WeeklyImprovementRunDto,
  TicketEfficiencyDashboardDto,
  TicketEfficiencyPublishRequest,
  TicketEfficiencyPublishResult,
} from '@shared/api.interface';

type BackendRequestConfig = AxiosRequestConfig;
type BackendResponse = AxiosResponse;
type QueuedReadRequest = {
  config: BackendRequestConfig;
  resolve: (response: BackendResponse) => void;
  reject: (error: unknown) => void;
};

const readRequestQueue: QueuedReadRequest[] = [];
const inFlightReadRequests = new Map<string, Promise<BackendResponse>>();
const MAX_CONCURRENT_READ_REQUESTS = 3;
let activeReadRequests = 0;

function readRequestKey(config: BackendRequestConfig): string {
  return JSON.stringify([config.url, config.params ?? null]);
}

function isTransientCapacityError(error: unknown): boolean {
  if (!isAxiosError(error)) return false;
  if (
    ['ERR_NETWORK', 'ECONNABORTED', 'ECONNRESET', 'ETIMEDOUT'].includes(
      error.code ?? '',
    )
  ) {
    return true;
  }
  const payload = error.response?.data as
    | { error_code?: string; error_message?: string }
    | undefined;
  if (payload?.error_code === 'quality_store_initialization_failed') {
    return false;
  }
  return (
    error.response?.status === 429 ||
    error.response?.status === 503 ||
    payload?.error_code === 'reached_max_replica_limit' ||
    payload?.error_code === 'no_ready_instance' ||
    payload?.error_code === 'quality_store_initializing' ||
    payload?.error_message?.includes('max replica limit') === true
  );
}

function wait(milliseconds: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, milliseconds));
}

async function executeReadWithBackoff(
  config: BackendRequestConfig,
): Promise<BackendResponse> {
  const retryDelays = [0, 1000, 2000, 4000, 8000, 12000, 15000];
  let lastError: unknown;
  for (const delay of retryDelays) {
    if (delay > 0) await wait(delay);
    try {
      return await executeBackendRequest(config);
    } catch (error) {
      lastError = error;
      if (!isTransientCapacityError(error)) throw error;
    }
  }
  throw lastError;
}

function drainReadRequestQueue(): void {
  while (activeReadRequests < MAX_CONCURRENT_READ_REQUESTS) {
    const task = readRequestQueue.shift();
    if (!task) return;
    activeReadRequests += 1;
    void executeReadWithBackoff(task.config)
      .then(task.resolve, task.reject)
      .finally(() => {
        activeReadRequests -= 1;
        drainReadRequestQueue();
      });
  }
}

function axiosForBackend(
  config: BackendRequestConfig,
): Promise<BackendResponse> {
  const method = String(config.method ?? 'GET').toUpperCase();
  if (method !== 'GET') return executeBackendRequest(config);

  const key = readRequestKey(config);
  const existing = inFlightReadRequests.get(key);
  if (existing) return existing;

  const request = new Promise<BackendResponse>((resolve, reject) => {
    readRequestQueue.push({ config, resolve, reject });
    drainReadRequestQueue();
  });
  inFlightReadRequests.set(key, request);
  void request.then(
    () => inFlightReadRequests.delete(key),
    () => inFlightReadRequests.delete(key),
  );
  return request;
}

function unwrap<T>(payload: T | { data: T }): T {
  if (
    payload &&
    typeof payload === 'object' &&
    'data' in payload &&
    Object.keys(payload as object).length <= 3
  ) {
    return (payload as { data: T }).data;
  }
  return payload as T;
}

export async function getQualityBootstrap() {
  try {
    const response = await axiosForBackend({
      url: '/api/quality/bootstrap',
      method: 'GET',
    });
    return unwrap<QualityBootstrapDto>(response.data);
  } catch (error) {
    console.error('读取售后品质初始化数据失败', error);
    throw error;
  }
}

export async function getQualityAnalyticsRecords(weeks: readonly string[]) {
  try {
    const response = await axiosForBackend({
      url: '/api/quality/analytics/records',
      method: 'GET',
      params: { weeks: weeks.join(',') },
    });
    return unwrap<AfterSalesRecordDto[]>(response.data);
  } catch (error) {
    console.error('读取售后品质分析数据失败', error);
    throw error;
  }
}

export async function getWeeklyDashboard(params: {
  weeks: string;
  products?: string;
  platform?: string;
  returnCategory?: string;
  sku?: string;
}) {
  try {
    const response = await axiosForBackend({
      url: '/api/quality/dashboard/weekly',
      method: 'GET',
      params,
    });
    return unwrap<WeeklyDashboardDto>(response.data);
  } catch (error) {
    console.error('读取周度售后品质看板失败', error);
    throw error;
  }
}

export async function getTicketEfficiencyDashboard(week?: string) {
  try {
    const response = await axiosForBackend({
      url: '/api/quality/dashboard/ticket-efficiency',
      method: 'GET',
      params: week ? { week } : undefined,
    });
    return unwrap<TicketEfficiencyDashboardDto>(response.data);
  } catch (error) {
    console.error('读取工单效率看板失败', error);
    throw error;
  }
}

export async function publishTicketEfficiencyBrief(
  payload: TicketEfficiencyPublishRequest,
) {
  const response = await axiosForBackend({
    url: '/api/quality/dashboard/ticket-efficiency/publish',
    method: 'POST',
    data: payload,
  });
  return unwrap<TicketEfficiencyPublishResult>(response.data);
}

export async function getReturnHierarchyAnalysis(params: {
  weeks: string;
  products: string;
  platforms: string;
  afterSalesTypes: string;
}) {
  try {
    const response = await axiosForBackend({
      url: '/api/quality/analysis/return-hierarchy',
      method: 'GET',
      params,
    });
    return unwrap<ReturnHierarchyAnalysisDto>(response.data);
  } catch (error) {
    console.error('读取退货分级分析失败', error);
    throw error;
  }
}

export async function getRefurbComparison(params: {
  weeks?: string;
  products?: string;
  sku?: string;
  category?: string;
}) {
  try {
    const response = await axiosForBackend({
      url: '/api/quality/analysis/refurb-comparison',
      method: 'GET',
      params,
    });
    return unwrap<RefurbComparisonDto>(response.data);
  } catch (error) {
    console.error('读取翻新与售后问题一致性看板失败', error);
    throw error;
  }
}

export async function saveRefurbIssueMapping(
  payload: RefurbIssueMappingUpsertRequest,
) {
  try {
    const response = await axiosForBackend({
      url: '/api/quality/analysis/refurb-issue-mappings',
      method: 'POST',
      data: payload,
    });
    return unwrap<RefurbIssueMappingDto>(response.data);
  } catch (error) {
    console.error('保存翻新与售后问题人工映射失败', error);
    throw error;
  }
}

export async function getAfterSalesRecords(params: {
  page: number;
  pageSize: number;
  week?: string;
  weeks?: string;
  product?: string;
  products?: string;
  productModel?: string;
  sku?: string;
  returnCategory?: string;
  returnCategories?: string;
  returnReason?: string;
  actualIssue?: string;
  afterSalesType?: string;
  afterSalesTypes?: string;
  platform?: string;
  platforms?: string;
  dateFrom?: string;
  dateTo?: string;
  keyword?: string;
  sortBy?: string;
  sortOrder?: 'asc' | 'desc';
  standardOnly?: boolean;
  trackingOnly?: boolean;
  productionBatch?: string;
}) {
  try {
    const response = await axiosForBackend({
      url: '/api/quality/records',
      method: 'GET',
      params,
    });
    return unwrap<AfterSalesPageDto>(response.data);
  } catch (error) {
    console.error('查询售后明细失败', error);
    throw error;
  }
}

export async function getPostImprovementIssueOptions(product: string): Promise<string[]> {
  const response = await axiosForBackend({
    url: '/api/quality/post-improvement/issue-options',
    method: 'GET',
    params: { product },
  });
  return unwrap<string[]>(response.data);
}

export async function getPostImprovementReturns(params: {
  product: string;
  issue: string;
  improvementWeek: string;
  page: number;
  pageSize: number;
}): Promise<PostImprovementReturnsDto> {
  const response = await axiosForBackend({
    url: '/api/quality/post-improvement/returns',
    method: 'GET',
    params,
  });
  return unwrap<PostImprovementReturnsDto>(response.data);
}

export async function getQualityFilterOptions() {
  try {
    const response = await axiosForBackend({
      url: '/api/quality/filters',
      method: 'GET',
    });
    return unwrap<QualityFilterOptionsDto>(response.data);
  } catch (error) {
    console.error('读取售后筛选项失败', error);
    throw error;
  }
}

export async function getSampleShipmentRecords(params: {
  page: number;
  pageSize: number;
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
  try {
    const response = await axiosForBackend({
      url: '/api/quality/sample-shipments',
      method: 'GET',
      params,
    });
    return unwrap<SampleShipmentPageDto>(response.data);
  } catch (error) {
    console.error('查询样机寄送记录失败', error);
    throw error;
  }
}

export async function getSampleShipmentFilterOptions() {
  try {
    const response = await axiosForBackend({
      url: '/api/quality/sample-shipments/filters',
      method: 'GET',
    });
    return unwrap<SampleShipmentFilterOptionsDto>(response.data);
  } catch (error) {
    console.error('读取样机寄送筛选项失败', error);
    throw error;
  }
}

export function getSampleShipmentAttachmentUrl(
  recordId: string,
  fileToken: string,
) {
  return `/api/quality/sample-shipments/${encodeURIComponent(recordId)}/attachments/${encodeURIComponent(fileToken)}`;
}

export async function getSampleShipmentSourceLink(recordId: string) {
  try {
    const response = await axiosForBackend({
      url: `/api/quality/sample-shipments/${encodeURIComponent(recordId)}/source-link`,
      method: 'GET',
    });
    return unwrap<{ url: string }>(response.data);
  } catch (error) {
    console.error('读取样机寄送原表链接失败', error);
    throw error;
  }
}

export async function downloadAfterSalesRecords(params: {
  week?: string;
  product?: string;
  productModel?: string;
  sku?: string;
  returnCategory?: string;
  returnReason?: string;
  afterSalesType?: string;
  platform?: string;
  dateFrom?: string;
  dateTo?: string;
  keyword?: string;
}) {
  try {
    const response = await axiosForBackend({
      url: '/api/quality/records/export',
      method: 'GET',
      params,
      responseType: 'arraybuffer',
    });
    const blob = new Blob([response.data], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });
    const url = window.URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `售后明细-${new Date().toISOString().slice(0, 10)}.xlsx`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.URL.revokeObjectURL(url);
  } catch (error) {
    console.error('导出售后明细失败', error);
    throw error;
  }
}

export async function getMonthlyDashboard(params: {
  month: string;
  products?: string;
  platform?: string;
  sku?: string;
}) {
  try {
    const response = await axiosForBackend({
      url: '/api/quality/dashboard/monthly',
      method: 'GET',
      params,
    });
    return unwrap<MonthlyDashboardDto>(response.data);
  } catch (error) {
    console.error('读取月度售后品质看板失败', error);
    throw error;
  }
}

export async function getTopIssueTrend(params: {
  weeks?: string;
  month?: string;
  products?: string;
  platform?: string;
  sku?: string;
  limit?: number;
}) {
  try {
    const response = await axiosForBackend({
      url: '/api/quality/analysis/top-issues',
      method: 'GET',
      params,
    });
    return unwrap<TopIssueTrendDto>(response.data);
  } catch (error) {
    console.error('读取仪表盘 TOP 问题趋势失败', error);
    throw error;
  }
}

export async function getReturnRateTrend(params: { products?: string }) {
  try {
    const response = await axiosForBackend({
      url: '/api/quality/analysis/return-rate-trend',
      method: 'GET',
      params,
    });
    return unwrap<ReturnRateTrendDto>(response.data);
  } catch (error) {
    console.error('读取品退率趋势失败', error);
    throw error;
  }
}

export async function getReturnRateSnapshot(params: {
  week?: string;
  periodDays: ReturnRatePeriodDays;
  dimension: ReturnRateDimension;
  product?: string;
  subModel?: string;
}) {
  try {
    const response = await axiosForBackend({
      url: '/api/quality/analysis/return-rate-snapshot',
      method: 'GET',
      params,
    });
    return unwrap<ReturnRateSnapshotDto>(response.data);
  } catch (error) {
    console.error('读取新版品退率看板失败', error);
    throw error;
  }
}

export async function importReturnRatePeriod(
  payload: ReturnRateImportRequest,
) {
  try {
    const response = await axiosForBackend({
      url: '/api/quality/analysis/return-rate-imports',
      method: 'POST',
      data: payload,
    });
    return unwrap<ReturnRateImportResultDto>(response.data);
  } catch (error) {
    console.error('导入品退率文件失败', error);
    throw error;
  }
}

export async function getSnRiskAnalysis(params: {
  weeks?: string;
  products?: string;
  returnCategories?: string;
}) {
  try {
    const response = await axiosForBackend({
      url: '/api/quality/analysis/sn-risk',
      method: 'GET',
      params,
    });
    return unwrap<SnRiskAnalysisDto>(response.data);
  } catch (error) {
    console.error('读取高危SN分析失败', error);
    throw error;
  }
}

export async function getProductAnalysis(params: {
  product: string;
  week: string;
  weeks?: string;
  month?: string;
  platform?: string;
}) {
  try {
    const response = await axiosForBackend({
      url: '/api/quality/analysis/product',
      method: 'GET',
      params,
    });
    return unwrap<ProductAnalysisDto>(response.data);
  } catch (error) {
    console.error('读取产品专项分析失败', error);
    throw error;
  }
}

export async function saveProductIssueProgress(
  payload: ProductIssueProgressRequest,
) {
  try {
    const response = await axiosForBackend({
      url: '/api/quality/issues/progress',
      method: 'PUT',
      data: payload,
    });
    return unwrap<TopIssueDto>(response.data);
  } catch (error) {
    console.error('保存产品问题改善进展失败', error);
    throw error;
  }
}

export async function saveWeeklySales(
  week: string,
  payload: WeeklySalesSaveRequest,
) {
  try {
    const response = await axiosForBackend({
      url: `/api/quality/sales/weekly/${week}`,
      method: 'PUT',
      data: payload,
    });
    return unwrap<WeeklySalesPreviewItem[]>(response.data);
  } catch (error) {
    console.error('保存周销量失败', error);
    throw error;
  }
}

export async function getWeeklySales(week: string) {
  try {
    const response = await axiosForBackend({
      url: '/api/quality/sales/weekly',
      method: 'GET',
      params: { week },
    });
    return unwrap<WeeklySalesPreviewItem[]>(response.data);
  } catch (error) {
    console.error('读取周销量失败', error);
    throw error;
  }
}

export async function saveTopIssue(issue: TopIssueDto) {
  try {
    const response = await axiosForBackend({
      url: `/api/quality/issues/${issue.id}`,
      method: 'PATCH',
      data: issue,
    });
    return unwrap<TopIssueDto>(response.data);
  } catch (error) {
    console.error('保存 TOP 问题失败', error);
    throw error;
  }
}

export async function getWeeklyImprovementReports() {
  try {
    const response = await axiosForBackend({
      url: '/api/quality/improvement-reports/weekly',
      method: 'GET',
    });
    return unwrap<WeeklyImprovementReportDto[]>(response.data);
  } catch (error) {
    console.error('读取改善周报失败', error);
    throw error;
  }
}

export async function getWeeklyImprovementRuns(): Promise<WeeklyImprovementRunDto[]> {
  const response = await axiosForBackend({ url: '/api/quality/improvement-reports/runs', method: 'GET' });
  return unwrap<WeeklyImprovementRunDto[]>(response.data);
}

export async function generateWeeklyImprovementReport(week?: string) {
  try {
    const response = await axiosForBackend({
      url: '/api/quality/improvement-reports/weekly',
      method: 'POST',
      data: week ? { week } : {},
    });
    return unwrap<WeeklyImprovementReportDto>(response.data);
  } catch (error) {
    console.error('生成改善周报失败', error);
    throw error;
  }
}

export async function backfillWeeklyImprovementReports(beforeWeek?: string) {
  try {
    const response = await axiosForBackend({
      url: '/api/quality/improvement-reports/weekly/backfill',
      method: 'POST',
      data: beforeWeek ? { beforeWeek } : {},
    });
    return unwrap<WeeklyImprovementBackfillResultDto>(response.data);
  } catch (error) {
    console.error('补全历史改善周报失败', error);
    throw error;
  }
}

export async function triggerSourceSync(sourceId: string) {
  try {
    const response = await axiosForBackend({
      url: `/api/quality/sync/${sourceId}`,
      method: 'POST',
    });
    return unwrap<SyncJobDto>(response.data);
  } catch (error) {
    console.error('触发数据同步失败', error);
    throw error;
  }
}

export async function getProductMappings() {
  try {
    const response = await axiosForBackend({
      url: '/api/quality/product-mappings',
      method: 'GET',
    });
    return unwrap<ProductMappingListDto>(response.data);
  } catch (error) {
    console.error('读取产品映射失败', error);
    throw error;
  }
}

export async function createCatalogProduct(payload: CreateCatalogProductRequest) {
  const response = await axiosForBackend({
    url: '/api/quality/catalog-products',
    method: 'POST',
    data: payload,
  });
  return unwrap<ProductMappingListDto>(response.data);
}

export async function saveProductMappings(payload: ProductMappingSaveRequest) {
  try {
    const response = await axiosForBackend({
      url: '/api/quality/product-mappings',
      method: 'PUT',
      data: payload,
    });
    return unwrap<ProductMappingListDto>(response.data);
  } catch (error) {
    console.error('保存产品映射失败', error);
    throw error;
  }
}

export async function getImprovementHistories(): Promise<ImprovementHistoryDto[]> {
  const response = await axiosForBackend({ url: '/api/quality/improvement-history', method: 'GET' });
  return unwrap<ImprovementHistoryDto[]>(response.data);
}
export async function getImprovementHistoryOptions(): Promise<ImprovementHistoryOptionsDto> {
  const response = await axiosForBackend({ url: '/api/quality/improvement-history/options', method: 'GET' });
  return unwrap<ImprovementHistoryOptionsDto>(response.data);
}
export async function saveImprovementHistory(payload: ImprovementHistorySaveRequest, id?: string) {
  const response = await axiosForBackend({
    url: '/api/quality/improvement-history' + (id ? '/' + encodeURIComponent(id) : ''),
    method: id ? 'PUT' : 'POST', data: payload,
  });
  return unwrap<ImprovementHistoryDto>(response.data);
}
export async function restoreImprovementHistory(
  id: string, expectedRevision: number, targetRevision: number, reason: string,
) {
  const response = await axiosForBackend({
    url: '/api/quality/improvement-history/' + encodeURIComponent(id) + '/restore',
    method: 'POST', data: { expectedRevision, targetRevision, reason },
  });
  return unwrap<ImprovementHistoryDto>(response.data);
}
