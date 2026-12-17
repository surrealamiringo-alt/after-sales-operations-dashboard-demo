import React, { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  BarChart3,
  BookOpen,
  Boxes,
  Check,
  ChartPie,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  CircleX,
  ClipboardCopy,
  Combine,
  Database,
  Download,
  FileSearch,
  FileText,
  Fingerprint,
  Gauge,
  History,
  LayoutDashboard,
  LineChart as LineChartIcon,
  ExternalLink,
  PackageSearch,
  Paperclip,
  Pencil,
  Plus,
  RefreshCw,
  Save,
  Search,
  ShieldCheck,
  TrendingDown,
  TrendingUp,
  Truck,
  UploadCloud,
  X,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  LabelList,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  ReferenceLine,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';


import type {
  AfterSalesRecordDto,
  MonthlyDashboardDto,
  ProductAnalysisDto,
  QualityFilterOptionsDto,
  SampleShipmentFilterOptionsDto,
  SampleShipmentRecordDto,
  SnRiskAnalysisDto,
  SourceConfigDto,
  SyncJobDto,
  TopIssueTrendDto,
  WeeklyDashboardDto,
  WeeklySalesPreviewItem,
  ProductMappingDto,
  WeeklyImprovementReportDto,
  WeeklyImprovementRunDto,
} from '@shared/api.interface';
import {
  PRODUCT_SUBMODEL_RULES,
  SUBMODELS_BY_PRODUCT,
  canonicalSubModel,
  catalogProductIds,
  catalogSubModelRules,
  configuredSubModelRules,
  indexProductSubModels,
  normalizeJdSku,
} from '@shared/product-submodels';
import { aggregateJdSalesImport } from '@shared/jd-sales-import';
import {
  downloadAfterSalesRecords,
  getAfterSalesRecords,
  getMonthlyDashboard,
  getProductAnalysis,
  getQualityFilterOptions,
  getSnRiskAnalysis,
  getSampleShipmentFilterOptions,
  getSampleShipmentAttachmentUrl,
  getSampleShipmentRecords,
  getSampleShipmentSourceLink,
  getTopIssueTrend,
  getWeeklyDashboard,
  getWeeklySales,
  getQualityBootstrap,
  getQualityAnalyticsRecords,
  saveProductIssueProgress,
  saveTopIssue,
  saveWeeklySales,
  triggerSourceSync,
  getProductMappings,
  getWeeklyImprovementReports,
  getWeeklyImprovementRuns,
  generateWeeklyImprovementReport,
  backfillWeeklyImprovementReports,
  saveProductMappings,
} from './api';
import {
  Avatar,
  AvatarFallback,
  AvatarImage,
} from '@/components/ui/avatar';
import ReturnAnalysisPage from './pages/ReturnAnalysis';
import RefurbComparisonPage from './pages/RefurbComparison';
import ImprovementHistoryPage from './pages/ImprovementHistory/ImprovementHistoryPage';
import './pages/ImprovementHistory/ImprovementHistoryPage.css';
import ReturnRateDashboard from './pages/ReturnRate';
import TicketEfficiencyPage from './pages/TicketEfficiency/TicketEfficiencyPage';
import { WEEKS, type TopIssue } from './data/mock-data';
import CatalogProductPage from './pages/CatalogProductPage';
import MetricDictionaryPage from './pages/MetricDictionary';
import { displaySubModelName } from './lib/product-display';
import { isTrackedAfterSales } from '@shared/quality-scope';
import { syncJobCountLabel, syncJobSkippedCount } from '@shared/sync-job-display';
import {
  compareRate,
  completedIsoWeeks,
  expandIsoWeekRange,
  formatIsoWeekRange,
  isoWeekEndingMonth,
  isHighFrequency,
  isQualityReturnExchange,
  isReturnExchangeRecord,
  isStandardAfterSalesRecord,
  latestAvailableCompletedWeek,
  latestCompletedMonth,
  latestCompletedIsoWeek,
  percent,
  qualityReturnExchangeCount,
  safeRate,
  type WeeklySales,
} from './lib/quality-metrics';

type PageKey = 'week' | 'month' | 'return-rate' | 'return-analysis' | 'refurb-comparison' | 'sn-risk' | 'post-improvement' | 'ticket-efficiency' | 'details' | 'shipments' | 'reports' | 'data' | 'mappings' | 'new-product' | 'metric-dictionary';

type ProductAnalysisContext = {
  source: 'week' | 'month' | 'direct';
  weeks?: string[];
  month?: string;
  platform?: string;
};

type NavigateToPage = (
  page: PageKey,
  product?: string,
  context?: ProductAnalysisContext,
) => void;

type ChartDetailQuery = {
  title: string;
  context: string;
  weeks?: string[];
  product?: string;
  products?: string[];
  sku?: string;
  platform?: string;
  returnCategory?: string;
  returnCategories?: string[];
  actualIssue?: string;
  afterSalesType?: string;
  afterSalesTypes?: string[];
  dateFrom?: string;
  dateTo?: string;
  standardOnly?: boolean;
  trackingOnly?: boolean;
  productionBatch?: string;
};

type RecordSortKey = 'week' | 'date' | 'afterSalesType' | 'product' | 'productModel' | 'sku' | 'orderNo' | 'sn' | 'platform' | 'returnCategory' | 'actualIssue' | 'source';
type ShipmentSortKey = 'product' | 'issueType' | 'quantity' | 'trackingNo' | 'sender' | 'recipient' | 'analysisProgress' | 'updatedAt';
type ToastType = 'success' | 'error' | 'info';
type ToastState = {
  message: string;
  type: ToastType;
};
type ShowToast = (message: string, type?: ToastType) => void;

const ProductCatalogContext = createContext({
  products: [] as string[],
  subModels: SUBMODELS_BY_PRODUCT,
  rules: PRODUCT_SUBMODEL_RULES,
});
const DEFAULT_IMPROVEMENT_ISSUE_COUNT = 7;
const COLLABORATION_SUBMODEL_PATTERN =
  /EVA|龙珠|明末|明日|影之刃|终末地|绝区零|绫波零/i;

function subModelOptionLabel(value: string) {
  return `${COLLABORATION_SUBMODEL_PATTERN.test(value) ? '联名款' : '标准款'} · ${displaySubModelName(value)}`;
}

const K5_HIDE_START_WEEK = '2026-W38';
type SalesUploadPreview = {
  channel: 'self' | 'pop';
  fileName: string;
  rowCount: number;
  recognizedRowCount: number;
  unknownSkus: string[];
  unmatchedSubModelSkus: string[];
  incompleteProductIds: string[];
  quantitiesByProduct: Record<string, number>;
  quantitiesBySubModel?: Record<string, Record<string, number>>;
};

const SALES_SKU_COLUMNS = ['SKU', 'sku', '商品SKU', '商品编码', '货号'];
const SALES_DESCRIPTION_COLUMNS = [
  '商品名称', '商品名', 'SKU名称', 'sku名称', '产品名称', '货品名称',
  '商品标题', '标题', '商品型号', '规格', '商品规格', '销售属性',
];
const SALES_QUANTITY_COLUMNS = [
  '全国近7日出库商品件数',
  '销量',
  '销售数量',
  '销售件数',
  '件数',
  '数量',
  '出库商品件数',
];
const LEGACY_SALES_SKU_PRODUCT: Record<string, string> = {
  '100800000001': 'M1',
  '100800000002': 'M1',
  '100800000003': 'M1',
  '100800000004': 'M1',
  '100800000005': 'M1',
  '100800000006': 'M1',
  '100800000007': 'FP4',
  '100800000008': 'FP4',
  '100800000009': 'FP4',
  '100800000010': 'FP4',
  '100800000011': 'F5PRO',
  '100800000012': 'F5PRO',
  '100800000013': 'F5PRO',
  '100800000014': 'F5PRO',
  '100800000015': 'K5',
  '100800000016': 'K5',
  '100800000017': 'K5',
  '100800000018': 'K5',
  '100800000019': 'F5S',
};

function normalizeSalesImportValue(value: unknown) {
  return String(value ?? '')
    .normalize('NFKC')
    .replace(/\s+/gu, '')
    .trim()
    .toLocaleUpperCase();
}

function findSalesImportColumn(row: Record<string, unknown>, names: string[]) {
  const keys = Object.keys(row);
  return keys.find((key) => names.includes(key)) ?? keys.find((key) => {
    const normalizedKey = normalizeSalesImportValue(key);
    return names.some((name) => normalizeSalesImportValue(name) === normalizedKey);
  });
}

function findSalesImportColumns(row: Record<string, unknown>, names: string[]) {
  const normalizedNames = new Set(names.map(normalizeSalesImportValue));
  return Object.keys(row).filter((key) => normalizedNames.has(normalizeSalesImportValue(key)));
}

const pageMeta: Record<PageKey, { label: string; icon: React.ElementType; eyebrow: string }> = {
  week: { label: '周数据仪表盘', icon: LayoutDashboard, eyebrow: 'WEEKLY COMMAND CENTER' },
  month: { label: '月数据仪表盘', icon: LineChartIcon, eyebrow: 'MONTHLY REVIEW' },
  'return-rate': { label: '品退率曲线', icon: TrendingDown, eyebrow: 'PRODUCT RETURN RATE' },
  'return-analysis': { label: '退货分级分析', icon: ChartPie, eyebrow: 'RETURN HIERARCHY' },
  'refurb-comparison': { label: '翻新售后一致性', icon: Combine, eyebrow: 'REFURB × AFTER-SALES' },
  'sn-risk': { label: '高危SN', icon: Fingerprint, eyebrow: 'SN RISK ANALYSIS' },
  'post-improvement': { label: '改善履历管理', icon: Search, eyebrow: 'IMPROVEMENT HISTORY' },
  'ticket-efficiency': { label: '工单效率周报', icon: Gauge, eyebrow: 'TICKET OPERATIONS' },
  details: { label: '售后明细查询', icon: FileSearch, eyebrow: 'AFTER-SALES EXPLORER' },
  shipments: { label: '样机寄送记录', icon: Truck, eyebrow: 'SAMPLE SHIPMENT RECORDS' },
  reports: { label: '每周改善报告', icon: FileText, eyebrow: 'WEEKLY IMPROVEMENT REPORT' },
  data: { label: '数据与销量管理', icon: Database, eyebrow: 'DATA & SALES OPERATIONS' },
  mappings: { label: '映射管理', icon: Boxes, eyebrow: 'PRODUCT MAPPING REGISTRY' },
  'new-product': { label: '新增产品', icon: Plus, eyebrow: 'PRODUCT CATALOG' },
  'metric-dictionary': { label: '指标字典', icon: BookOpen, eyebrow: 'METRIC DICTIONARY' },
};

const colors = ['#4f7cff', '#28c8b7', '#ffb047', '#ff6b6b', '#a98cff', '#54a6ff', '#f472b6', '#84cc16', '#22d3ee', '#fb923c'];
const DATA_SUMMARY_URL =
  '#demo';
const QUALITY_IMPROVEMENT_HISTORY_URL =
  '#demo';
const DATA_SOURCE_URLS: Record<string, string> = {
  sheet: DATA_SUMMARY_URL,
  base: '#demo?table=demoRef1000',
  'return-rate-base': '#demo?table=demoRef1001',
  'sample-shipment-base': '#demo?table=demoRef1003',
  'product-catalog-sheet': '#demo',
  'cooler-b9-base': '#demo?table=demoRef1005',
  'cooler-bs3-base': '#demo?table=demoRef1006',
  'keyboard-fs68-base': '#demo?table=demoRef1007',
};
const REQUIRED_SYNC_SOURCE_IDS = [
  'sheet',
  'cooler-b9-base',
  'cooler-bs3-base',
  'keyboard-fs68-base',
  'base',
  'return-rate-base',
  'sample-shipment-base',
  'warehouse-sales',
] as const;
const HIDDEN_SOURCE_CARD_IDS = new Set(['base', 'sample-shipment-base']);
const categoryColors: Record<string, string> = {
  质量: '#4f7cff',
  软件: '#28c8b7',
  体验: '#06b6d4',
  七天无理由: '#71809b',
  客因: '#a98cff',
  设计: '#ffb047',
  非产品: '#84cc16',
  外因: '#f43f5e',
  其他: '#fb923c',
};

const categoryFallbackColors = [
  '#38bdf8',
  '#34d399',
  '#facc15',
  '#fb7185',
  '#c084fc',
  '#2dd4bf',
];

function categoryColor(category: string): string {
  const knownColor = categoryColors[category];
  if (knownColor) return knownColor;
  const hash = Array.from(category).reduce(
    (value, character) => (value * 31 + character.charCodeAt(0)) >>> 0,
    0,
  );
  return categoryFallbackColors[hash % categoryFallbackColors.length];
}

function groupCount<T>(rows: T[], key: (row: T) => string) {
  return Object.entries(rows.reduce<Record<string, number>>((acc, row) => {
    const value = key(row) || '未分类';
    acc[value] = (acc[value] ?? 0) + 1;
    return acc;
  }, {})).map(([name, value]) => ({ name, value }));
}

function formatWeek(week: string) {
  return `${Number(week.slice(-2))}周`;
}

function previousWeekValue(week: string) {
  const [yearText, weekText] = week.split('-W');
  const year = Number(yearText);
  const weekNumber = Number(weekText);
  return weekNumber > 1
    ? `${year}-W${String(weekNumber - 1).padStart(2, '0')}`
    : `${year - 1}-W52`;
}

function previousPeriodWeeks(weeks: string[]) {
  const sortedWeeks = [...new Set(weeks)].sort();
  const result: string[] = [];
  let cursor = previousWeekValue(sortedWeeks[0]);
  for (let index = 0; index < sortedWeeks.length; index += 1) {
    result.unshift(cursor);
    cursor = previousWeekValue(cursor);
  }
  return result;
}

function monthDateRange(month: string) {
  const [year, monthNumber] = month.split('-').map(Number);
  const lastDay = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
  return {
    dateFrom: `${month}-01`,
    dateTo: `${month}-${String(lastDay).padStart(2, '0')}`,
  };
}

function getErrorMessage(error: unknown, fallback: string) {
  if (error && typeof error === 'object' && 'response' in error) {
    const response = (error as {
      response?: {
        data?: {
          error?: { message?: string; details?: string };
          message?: string;
        };
      };
    }).response;
    const message = response?.data?.error?.message || response?.data?.message;
    if (message && message !== '服务器内部错误') return message;
    const details = response?.data?.error?.details;
    if (details) {
      try {
        const parsed = JSON.parse(details) as { message?: string };
        if (parsed.message) return parsed.message;
      } catch {
        return details;
      }
    }
  }
  if (error instanceof Error && error.message) return error.message;
  return fallback;
}

function App() {
  const currentUser = { name: '演示用户', avatar: '', avatarUrl: '', displayName: '演示用户' };
  const [page, setPage] = useState<PageKey>(() =>
    new URLSearchParams(window.location.search).get('view') === 'ticket-efficiency'
      ? 'ticket-efficiency'
      : 'week',
  );
  useEffect(() => {
    const openHistory = () => setPage('post-improvement');
    window.addEventListener('open-improvement-history', openHistory);
    return () => window.removeEventListener('open-improvement-history', openHistory);
  }, []);

  const [week, setWeek] = useState(() => latestCompletedIsoWeek());
  const [product, setProduct] = useState('全部产品');
  const [platform, setPlatform] = useState('全部平台');
  const [records, setRecords] = useState<AfterSalesRecordDto[]>([]);
  const [sales, setSales] = useState<WeeklySales>({});
  const [issues, setIssues] = useState<TopIssue[]>([]);
  const [sources, setSources] = useState<SourceConfigDto[]>([]);
  const [syncJobs, setSyncJobs] = useState<SyncJobDto[]>([]);
  const [productMappings, setProductMappings] = useState<ProductMappingDto[]>([]);
  const catalog = useMemo(() => {
    const rules = catalogSubModelRules(productMappings);
    return { products: catalogProductIds(productMappings), subModels: indexProductSubModels(rules), rules };
  }, [productMappings]);
  const catalogNames = useMemo(() => new Map(productMappings
    .filter((mapping) => mapping.enabled && mapping.subModel)
    .map((mapping) => [mapping.productId, mapping.productName])), [productMappings]);
  const [availableWeeks, setAvailableWeeks] = useState<string[]>([]);
  const [backendState, setBackendState] = useState<'loading' | 'online' | 'error'>('loading');
  const [hasLoadedQualityData, setHasLoadedQualityData] = useState(false);
  const [storageMode, setStorageMode] = useState<'local-file' | 'database' | null>(null);
  const [toast, setToast] = useState<ToastState | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const currentUserName = currentUser.name?.trim() || '当前用户';
  const currentUserInitial = currentUser.name?.trim().charAt(0) || '用';
  const requiredSources = REQUIRED_SYNC_SOURCE_IDS.map((sourceId) =>
    sources.find((source) => source.id === sourceId),
  );
  const successfulSyncTimes = requiredSources
    .filter(
      (source): source is SourceConfigDto =>
        Boolean(
          source &&
            source.status === '正常' &&
            source.lastSync &&
            !source.lastSync.includes('尚未') &&
            !source.lastSync.includes('待首次'),
        ),
    )
    .map((source) => ({
      source,
      timestamp: new Date(source.lastSync.replace(' ', 'T')).getTime(),
    }))
    .filter((item) => Number.isFinite(item.timestamp));
  const incompleteSources = requiredSources.filter((source) =>
    !source || source.syncOutcome === 'failed' || source.freshness !== 'current',
  );
  const allSourcesSynchronized =
    sources.length > 0 && incompleteSources.length === 0;
  const lastSuccessfulSyncTime = successfulSyncTimes.length
    ? Math.max(...successfulSyncTimes.map((item) => item.timestamp))
    : null;
  const formatSyncTime = (timestamp: number | null) => {
    if (timestamp == null) return '';
    return new Intl.DateTimeFormat('zh-CN', {
      timeZone: 'Asia/Shanghai',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    })
      .format(new Date(timestamp))
      .replace(/\//g, '-');
  };
  const syncStatusText =
    storageMode === 'local-file'
      ? '本地只读快照 · 不会写入云端'
      : backendState !== 'online'
      ? '正在校验数据完整性'
      : allSourcesSynchronized
        ? `各来源已同步 · 最近成功 ${formatSyncTime(lastSuccessfulSyncTime)}`
        : `各来源独立呈现 · 待核对：${incompleteSources
            .map((source) => source?.name ?? '未知数据源')
            .join('、')}`;
  const syncStatusTitle = storageMode === 'local-file'
    ? '当前页面读取本机隔离的数据副本，不会修改线上数据库'
    : allSourcesSynchronized
    ? '每个来源独立更新；某一来源失败不影响其他来源呈现'
    : incompleteSources
        .map(
          (source) =>
            `${source?.name ?? '未知数据源'}：${source?.status ?? '未同步'}`,
        )
        .join('\n');

  const refreshQualityData = async (shouldApply: () => boolean = () => true) => {
    const [data, filters, analyticsRecords] = await Promise.all([
      getQualityBootstrap(),
      getQualityFilterOptions(),
      getQualityAnalyticsRecords([]),
    ]);
    if (!shouldApply()) return;
    if (
      !Array.isArray(data?.sources) ||
      !Array.isArray(data.issues) ||
      !Array.isArray(data.productMappings) ||
      !Array.isArray(data.syncJobs) ||
      !Array.isArray(filters?.weeks) ||
      !Array.isArray(analyticsRecords)
    ) {
      throw new Error('售后初始化接口返回格式异常');
    }
    setRecords(analyticsRecords);
    setSales(data.sales);
    setIssues(data.issues);
    setProductMappings(data.productMappings);
    setSources(data.sources);
    setSyncJobs(data.syncJobs);
    setStorageMode(data.storageMode);
    const mergedWeeks = Array.from(
      new Set([...filters.weeks, ...Object.keys(data.sales)]),
    ).sort().reverse();
    setAvailableWeeks(mergedWeeks);
    if (mergedWeeks.length && !mergedWeeks.includes(week)) {
      setWeek(latestAvailableCompletedWeek(mergedWeeks) ?? latestCompletedIsoWeek());
    }
    setHasLoadedQualityData(true);
    setBackendState('online');
  };

  useEffect(() => {
    let active = true;
    const retryDelays = [0, 1200, 3000, 6000];
    const load = async () => {
      for (const delay of retryDelays) {
        if (delay > 0) {
          await new Promise((resolve) => window.setTimeout(resolve, delay));
        }
        if (!active) return;
        try {
          await refreshQualityData(() => active);
          return;
        } catch {
          continue;
        }
      }
      if (!active) return;
      setBackendState('error');
    };
    void load();
    return () => {
      active = false;
    };
  }, []);

  const showToast: ShowToast = (message, type = 'success') => {
    if (toastTimerRef.current != null) {
      window.clearTimeout(toastTimerRef.current);
    }
    setToast({ message, type });
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, type === 'success' ? 2400 : 5200);
  };

  const navigate: NavigateToPage = (next, selectedProduct) => {
    if (selectedProduct) setProduct(selectedProduct);
    setPage(next);
  };

  return (
    <ProductCatalogContext.Provider value={catalog}>
    <div className={`quality-app light-theme ${page === 'week' || page === 'month' || page === 'return-rate' || page === 'return-analysis' || page === 'refurb-comparison' || page === 'sn-risk' || page === 'post-improvement' || page === 'ticket-efficiency' ? 'dashboard-mode' : 'workspace-mode'}`}>
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark"><Gauge size={22} /></div>
          <div><strong>售后运营系统</strong></div>
        </div>
        <nav>
          <div className="nav-label">分析中心</div>
          {(['week', 'month', 'return-rate', 'return-analysis', 'refurb-comparison', 'sn-risk', 'post-improvement', 'ticket-efficiency'] as PageKey[]).map((key) => <NavItem key={key} pageKey={key} active={page === key} onClick={() => navigate(key)} />)}
          <div className="nav-label">业务工作台</div>
          {(['details', 'shipments', 'reports'] as PageKey[]).map((key) => <NavItem key={key} pageKey={key} active={page === key} onClick={() => navigate(key)} />)}
          <a
            className="nav-item nav-item-external"
            href={DATA_SUMMARY_URL}
            target="_blank"
            rel="noreferrer"
          >
            <BarChart3 size={18} />
            <span>数据汇总表</span>
            <ExternalLink className="nav-external-icon" size={13} />
          </a>
          <a
            className="nav-item nav-item-external"
            href={QUALITY_IMPROVEMENT_HISTORY_URL}
            target="_blank"
            rel="noreferrer"
          >
            <History size={18} />
            <span>品质改善履历</span>
            <ExternalLink className="nav-external-icon" size={13} />
          </a>
          <div className="nav-label">系统管理</div>
          <NavItem pageKey="metric-dictionary" active={page === 'metric-dictionary'} onClick={() => navigate('metric-dictionary')} />
          <NavItem pageKey="new-product" active={page === 'new-product'} onClick={() => navigate('new-product')} />
          <NavItem pageKey="data" active={page === 'data'} onClick={() => navigate('data')} />
          <NavItem pageKey="mappings" active={page === 'mappings'} onClick={() => navigate('mappings')} />
        </nav>
        <div className="sidebar-foot">
          <span className={`live-dot ${backendState === 'error' ? 'offline' : ''}`} />
          <div><strong>{storageMode === 'local-file' ? '合成数据演示' : backendState === 'online' ? '已加载演示数据' : backendState === 'loading' ? '正在连接云端数据' : '云端数据加载失败'}</strong><span>{storageMode === 'local-file' ? '仅保存在当前电脑' : backendState === 'online' ? '所有用户读取同一份云端权威数据' : backendState === 'loading' ? '正在校验数据版本与完整性' : '系统不会回退或展示演示数据'}</span></div>
        </div>
      </aside>

      <main className="main-shell">
        <header className="topbar">
          <div>
            <span className="eyebrow">{pageMeta[page].eyebrow}</span>
            <h1>{pageMeta[page].label}</h1>
          </div>
          <div className="topbar-actions">
            <Avatar className="avatar" title={currentUserName}>
              {currentUser.avatar ? (
                <AvatarImage src={currentUser.avatar} alt={currentUserName} />
              ) : null}
              <AvatarFallback>{currentUserInitial}</AvatarFallback>
            </Avatar>
          </div>
        </header>

        <div className="page-content">
          {!hasLoadedQualityData && page !== 'ticket-efficiency' && page !== 'metric-dictionary' ? (
            <div className="empty-state">
              <strong>
                {backendState === 'error'
                  ? '云端数据暂时不可用'
                  : '正在连接云端数据'}
              </strong>
              <span>
                {backendState === 'error'
                  ? '系统正在保留空白状态，不会用 0 覆盖真实数据。请稍后刷新。'
                  : '正在校验数据版本与完整性，请稍候。'}
              </span>
            </div>
          ) : (
            <>
          {page === 'week' && <WeeklyDashboard records={records} setWeek={setWeek} weekOptions={availableWeeks} product={product} setProduct={setProduct} platform={platform} setPlatform={setPlatform} sales={sales} issues={issues} setIssues={setIssues} showToast={showToast} backendOnline={backendState === 'online'} />}
          {page === 'month' && <MonthlyDashboard records={records} sales={sales} issues={issues} backendOnline={backendState === 'online'} />}
          {page === 'return-rate' && (
            <ReturnRateDashboard
              backendOnline={backendState === 'online'}
              productNames={catalogNames}
              navigateToData={() => navigate('data')}
              showToast={showToast}
            />
          )}
          {page === 'return-analysis' && <ReturnAnalysisPage backendOnline={backendState === 'online'} />}
          {page === 'refurb-comparison' && <RefurbComparisonPage backendOnline={backendState === 'online'} />}
          {page === 'sn-risk' && <SnRiskDashboard backendOnline={backendState === 'online'} />}
          {page === 'post-improvement' && <ImprovementHistoryPage backendOnline={backendState === 'online'} />}
          {page === 'ticket-efficiency' && <TicketEfficiencyPage showToast={showToast} />}
          {page === 'metric-dictionary' && (
            <MetricDictionaryPage
              openWeeklyDashboard={() => navigate('week')}
              openReturnRateDashboard={() => navigate('return-rate')}
            />
          )}
          {page === 'details' && <DetailsPage records={records} initialWeek={week} backendOnline={backendState === 'online'} showToast={showToast} />}
          {page === 'shipments' && <SampleShipmentPage backendOnline={backendState === 'online'} />}
          {page === 'reports' && <WeeklyImprovementReportsPage backendOnline={backendState === 'online'} showToast={showToast} />}
          {page === 'data' && <DataManagement sources={sources} syncJobs={syncJobs} records={records} week={week} setWeek={setWeek} sales={sales} setSales={setSales} productMappings={productMappings} showToast={showToast} backendOnline={backendState === 'online'} onRefresh={refreshQualityData} />}
          {page === 'mappings' && <ProductMappingPage backendOnline={backendState === 'online'} showToast={showToast} />}
          {page === 'new-product' && <CatalogProductPage
            onCreated={(result) => {
              setProductMappings(result.items);
              void refreshQualityData().catch(() => showToast('产品已保存，请刷新页面以获取最新售后记录', 'info'));
            }}
            onOpenSales={() => navigate('data')}
            errorMessage={getErrorMessage}
          />}
            </>
          )}
        </div>
      </main>
      {toast && (
        <div className={`toast toast-${toast.type}`} role={toast.type === 'error' ? 'alert' : 'status'}>
          {toast.type === 'success' ? <Check size={18} /> : toast.type === 'error' ? <CircleX size={18} /> : <CircleAlert size={18} />}
          {toast.message}
        </div>
      )}
    </div>
    </ProductCatalogContext.Provider>
  );
}

function NavItem({ pageKey, active, onClick }: { pageKey: PageKey; active: boolean; onClick: () => void }) {
  const Icon = pageMeta[pageKey].icon;
  return <button className={`nav-item ${active ? 'active' : ''}`} onClick={onClick}><Icon size={18} /><span>{pageMeta[pageKey].label}</span></button>;
}

function WeekRangeFilter({ weeks, setWeeks, weekOptions }: {
  weeks: string[];
  setWeeks: (value: string[]) => void;
  weekOptions: string[];
}) {
  const orderedWeekOptions = [...new Set(weekOptions)].sort();
  const orderedSelectedWeeks = [...new Set(weeks)].sort();
  const startWeek = orderedSelectedWeeks[0] ?? orderedWeekOptions.at(-1) ?? '';
  const endWeek = orderedSelectedWeeks.at(-1) ?? orderedWeekOptions.at(-1) ?? '';
  const weekRangeOptions = [...orderedWeekOptions].reverse().map((value) => ({
    value,
    label: `${value.slice(0, 4)} · ${formatWeek(value)}（${formatIsoWeekRange(value)}）`,
  }));
  const applyWeekRange = (nextStartWeek: string, nextEndWeek: string) => {
    if (!nextStartWeek || !nextEndWeek) return;
    const nextWeeks = expandIsoWeekRange(nextStartWeek, nextEndWeek);
    if (nextWeeks.length) setWeeks(nextWeeks);
  };
  const changeStartWeek = (value: string) => {
    applyWeekRange(value, endWeek);
  };
  const changeEndWeek = (value: string) => {
    applyWeekRange(startWeek, value);
  };

  if (!weekRangeOptions.length) return null;
  return <div className="week-range-filter" aria-label="周次范围筛选">
    <span>从</span>
    <Select value={startWeek} onChange={changeStartWeek} options={weekRangeOptions} />
    <i>至</i>
    <Select value={endWeek} onChange={changeEndWeek} options={weekRangeOptions} />
    <em>{orderedSelectedWeeks.length} 周</em>
  </div>;
}

function ImprovementSn({ row }: { row: AfterSalesRecordDto }) {
  if (!row.improvement) return <>{row.sn || '-'}</>;
  const match = row.improvement;
  return <button type="button" className={`improvement-sn-tag${match.latest ? '' : ' historical'}`}
    title={match.action + ' · 首台 ' + match.startSn + ' · 生产周 ' + match.productionWeek}
    onClick={(event) => {
      event.stopPropagation();
      sessionStorage.setItem('quality-improvement-history-id', match.historyId);
      window.dispatchEvent(new CustomEvent('open-improvement-history'));
    }}>{row.sn}<span>第{match.round}次</span></button>;
}

function FilterBar({ weeks, setWeeks, weekOptions, products, productOptions, setProducts, subModel, subModelOptions, allSubModelLabel, setSubModel, platform, setPlatform, problemType, setProblemType }: {
  weeks: string[]; setWeeks: (value: string[]) => void; weekOptions: string[]; products: string[]; productOptions: readonly string[]; setProducts: (value: string[]) => void; subModel: string; subModelOptions: Array<{ value: string; label: string }>; allSubModelLabel: string; setSubModel: (value: string) => void; platform: string; setPlatform: (value: string) => void; problemType: string; setProblemType: (value: string) => void;
}) {
  return <div className="filter-bar filter-controls-only">
    <WeekRangeFilter weeks={weeks} setWeeks={setWeeks} weekOptions={weekOptions} />
    <MultiSelect values={products} onChange={setProducts} options={productOptions.map((value) => ({ value, label: value }))} unit="个产品" selectAllLabel="全选" retainOneLabel="清空选择" allSelectedLabel="全部产品" ariaLabel="产品筛选" allowEmpty />
    <Select value={subModel} onChange={setSubModel} options={[{ value: '全部子型号', label: allSubModelLabel }, ...subModelOptions]} />
    <Select value={platform} onChange={setPlatform} options={['全部平台', '京东', '抖音', '天猫'].map((value) => ({ value, label: value }))} />
    <Select value={problemType} onChange={setProblemType} options={['全部问题类型', '质量', '软件', '设计', '客因', '七天无理由', '非产品', '外因'].map((value) => ({ value, label: value }))} />
  </div>;
}

function MultiSelect({
  values,
  onChange,
  options,
  unit,
  selectAllLabel,
  retainOneLabel,
  retainValue,
  retainValues,
  searchable = false,
  searchPlaceholder = '输入关键字检索',
  allSelectedLabel,
  ariaLabel,
  allowEmpty = false,
}: {
  values: string[];
  onChange: (values: string[]) => void;
  options: Array<{ value: string; label: string }>;
  unit: string;
  selectAllLabel: string;
  retainOneLabel: string;
  retainValue?: string;
  retainValues?: string[];
  searchable?: boolean;
  searchPlaceholder?: string;
  allSelectedLabel?: string;
  ariaLabel?: string;
  allowEmpty?: boolean;
}) {
  const [searchKeyword, setSearchKeyword] = useState('');
  const selected = new Set(values);
  const normalizedKeyword = searchKeyword.trim().toLocaleLowerCase();
  const visibleOptions = normalizedKeyword
    ? options.filter((option) =>
        `${option.value} ${option.label}`
          .toLocaleLowerCase()
          .includes(normalizedKeyword),
      )
    : options;
  const label = allowEmpty && !values.length
    ? '请选择产品'
    : allSelectedLabel && values.length === options.length
    ? allSelectedLabel
    : values.length === 1
    ? options.find((option) => option.value === values[0])?.label
    : `已选 ${values.length} ${unit}`;
  const toggle = (value: string) => {
    const next = selected.has(value)
      ? values.filter((item) => item !== value)
      : [...values, value];
    if (!next.length && !allowEmpty) return;
    onChange(next.sort((left, right) => options.findIndex((item) => item.value === left) - options.findIndex((item) => item.value === right)));
  };
  const allSelected = values.length === options.length;

  return <details className="multi-select-wrap">
    <summary aria-label={ariaLabel} title={values.join('、')}><span>{label}</span><ChevronDown size={15} /></summary>
    <div className="multi-select-menu">
      {searchable && <div className="multi-select-search"><Search size={15} /><input value={searchKeyword} onChange={(event) => setSearchKeyword(event.target.value)} onKeyDown={(event) => event.stopPropagation()} placeholder={searchPlaceholder} autoFocus />{searchKeyword && <button type="button" onClick={() => setSearchKeyword('')} aria-label="清空检索"><X size={14} /></button>}</div>}
      <button type="button" className="multi-select-all" onClick={() => onChange(allSelected ? allowEmpty ? [] : retainValues?.length ? retainValues : [retainValue ?? values.at(-1) as string] : options.map((option) => option.value))}>{allSelected ? retainOneLabel : selectAllLabel}</button>
      {visibleOptions.map((option) => <label key={option.value} className="multi-select-option"><input type="checkbox" checked={selected.has(option.value)} onChange={() => toggle(option.value)} /><span>{option.label}</span></label>)}
      {searchable && !visibleOptions.length && <div className="multi-select-empty">没有找到包含“{searchKeyword.trim()}”的问题</div>}
    </div>
  </details>;
}

function Select({ value, onChange, options }: { value: string; onChange: (value: string) => void; options: Array<{ value: string; label: string }> }) {
  return <label className="select-wrap"><select value={value} onChange={(event) => onChange(event.target.value)}>{options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select><ChevronDown size={15} /></label>;
}

function GroupedSelect({
  value,
  onChange,
  primaryLabel,
  primaryOptions,
  secondaryLabel,
  secondaryOptions,
}: {
  value: string;
  onChange: (value: string) => void;
  primaryLabel: string;
  primaryOptions: Array<{ value: string; label: string }>;
  secondaryLabel: string;
  secondaryOptions: Array<{ value: string; label: string }>;
}) {
  return <label className="select-wrap"><select value={value} onChange={(event) => onChange(event.target.value)}>
    <optgroup label={primaryLabel}>{primaryOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</optgroup>
    {secondaryOptions.length > 0 && <optgroup label={secondaryLabel}>{secondaryOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</optgroup>}
  </select><ChevronDown size={15} /></label>;
}

function WeeklyImprovementHistoryItem({
  item,
  backendOnline,
  setIssues,
  showToast,
  onOpenDetail,
}: {
  item: TopIssue;
  backendOnline: boolean;
  setIssues: React.Dispatch<React.SetStateAction<TopIssue[]>>;
  showToast: ShowToast;
  onOpenDetail: (product: string, issue: string, week: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(item.summary);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveState, setSaveState] = useState<'idle' | 'waiting' | 'saving' | 'saved' | 'error'>('idle');
  const editVersionRef = useRef(0);

  useEffect(() => {
    if (dirty) return;
    setDraft(item.summary);
  }, [dirty, item.summary]);

  const saveHistory = async (
    mode: 'manual' | 'auto' = 'manual',
    summarySnapshot = draft,
    editVersion = editVersionRef.current,
  ) => {
    if (!backendOnline) {
      setSaveState('error');
      if (mode === 'manual') showToast('服务未连接，暂时无法修改改善履历', 'error');
      return;
    }
    setSaving(true);
    setSaveState('saving');
    try {
      const saved = await saveProductIssueProgress({
        week: item.week,
        product: item.product,
        issue: item.issue,
        summary: summarySnapshot,
      });
      setIssues((current) => [
        ...current.filter(
          (record) =>
            !(
              record.week === saved.week &&
              record.product === saved.product &&
              record.issue === saved.issue
            ),
        ),
        saved,
      ]);
      if (editVersionRef.current === editVersion) {
        setDirty(false);
        setSaveState('saved');
      }
      if (mode === 'manual') {
        setEditing(false);
        showToast(`${formatWeek(item.week)} · ${item.product} · ${item.issue}履历已更新`);
      }
    } catch {
      setSaveState('error');
      showToast(mode === 'auto' ? '改善履历自动保存失败，请稍后重试' : '改善履历保存失败，请稍后重试', 'error');
    } finally {
      setSaving(false);
    }
  };

  useEffect(() => {
    if (!editing || !dirty || !backendOnline) return;
    const summarySnapshot = draft;
    const editVersion = editVersionRef.current;
    setSaveState('waiting');
    const timer = window.setTimeout(() => {
      void saveHistory('auto', summarySnapshot, editVersion);
    }, 5000);
    return () => window.clearTimeout(timer);
  }, [backendOnline, dirty, draft, editing, item.issue, item.product, item.week]);

  const changeDraft = (value: string) => {
    editVersionRef.current += 1;
    setDraft(value);
    setDirty(value !== item.summary);
    setSaveState(value === item.summary ? 'idle' : 'waiting');
  };
  const cancelEditing = () => {
    editVersionRef.current += 1;
    setDraft(item.summary);
    setDirty(false);
    setSaveState('idle');
    setEditing(false);
  };
  const saveStateCopy = {
    idle: '可修改该周结论',
    waiting: '修改后5秒自动保存',
    saving: '正在保存…',
    saved: '已保存到云端',
    error: '保存失败，可点击保存重试',
  }[saveState];

  return <article className={`weekly-history-item ${editing ? 'is-editing' : ''}`}>
    <div className="weekly-history-week">
      <strong>{formatWeek(item.week)}</strong>
      <span>{formatIsoWeekRange(item.week)}</span>
    </div>
    <div className="weekly-history-content">
      <div className="weekly-history-meta">
        <span>{item.returns} 条问题记录</span>
      </div>
      {editing
        ? <textarea value={draft} onChange={(event) => changeDraft(event.target.value)} rows={4} aria-label={`${formatWeek(item.week)}改善履历`} />
        : <p>{cleanIssueSummary(item.summary)}</p>}
    </div>
    <div className="weekly-history-actions">
      <span className={`history-save-status ${saveState}`}><i />{saveStateCopy}</span>
      <button className="history-text-button" onClick={() => onOpenDetail(item.product, item.issue, item.week)}><FileSearch size={14} />用户原声</button>
      {editing ? <>
        <button className="history-text-button" disabled={saving} onClick={cancelEditing}>取消</button>
        <button className="history-save-button" disabled={saving || !dirty} onClick={() => void saveHistory()}><Save size={14} />{saving ? '保存中' : '保存修改'}</button>
      </> : <button className="history-edit-button" onClick={() => setEditing(true)}><Pencil size={14} />修改</button>}
    </div>
  </article>;
}

function WeeklyImprovementHistoryGroup({
  items,
  backendOnline,
  setIssues,
  showToast,
  onOpenDetail,
}: {
  items: TopIssue[];
  backendOnline: boolean;
  setIssues: React.Dispatch<React.SetStateAction<TopIssue[]>>;
  showToast: ShowToast;
  onOpenDetail: (product: string, issue: string, week: string) => void;
}) {
  const latest = items[0];
  const oldest = items[items.length - 1];
  if (items.length === 1) {
    return <WeeklyImprovementHistoryItem
      item={latest}
      backendOnline={backendOnline}
      setIssues={setIssues}
      showToast={showToast}
      onOpenDetail={onOpenDetail}
    />;
  }
  return <details className="weekly-history-group">
    <summary>
      <div className="weekly-history-group-period">
        <strong>{formatWeek(latest.week)}</strong>
        <span>{formatIsoWeekRange(latest.week)} · 至 {formatWeek(oldest.week)}</span>
      </div>
      <div className="weekly-history-group-copy">
        <span>{items.length} 周结论完全一致</span>
        <p>{cleanIssueSummary(latest.summary)}</p>
      </div>
      <span className="weekly-history-group-expand">展开各周 <ChevronDown size={14} /></span>
    </summary>
    <div className="weekly-history-group-items">
      {items.map((item) => <WeeklyImprovementHistoryItem
        key={item.id}
        item={item}
        backendOnline={backendOnline}
        setIssues={setIssues}
        showToast={showToast}
        onOpenDetail={onOpenDetail}
      />)}
    </div>
  </details>;
}

function WeeklyImprovementEditor({
  week,
  products,
  platform,
  issues,
  setIssues,
  backendOnline,
  showToast,
  onOpenDetail,
}: {
  week: string;
  products: readonly string[];
  platform?: string;
  issues: TopIssue[];
  setIssues: React.Dispatch<React.SetStateAction<TopIssue[]>>;
  backendOnline: boolean;
  showToast: ShowToast;
  onOpenDetail: (product: string, issue: string, week: string) => void;
}) {
  const [selectedProduct, setSelectedProduct] = useState(products[0] ?? '');
  const [selectedIssue, setSelectedIssue] = useState('');
  const [summary, setSummary] = useState('');
  const [trendData, setTrendData] = useState<TopIssueTrendDto | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [summaryDirty, setSummaryDirty] = useState(false);
  const [autoSaveState, setAutoSaveState] = useState<'idle' | 'waiting' | 'saving' | 'saved' | 'error'>('idle');
  const editVersionRef = useRef(0);
  const productsKey = products.join(',');

  useEffect(() => {
    if (!products.includes(selectedProduct)) {
      setSelectedProduct(products[0] ?? '');
    }
  }, [products, productsKey, selectedProduct]);

  useEffect(() => {
    if (!backendOnline || !week || !productsKey) {
      setTrendData(null);
      return;
    }
    let active = true;
    setLoading(true);
    getTopIssueTrend({
      weeks: week,
      products: productsKey,
      platform,
    })
      .then((result) => {
        if (active) setTrendData(result);
      })
      .catch(() => {
        if (active) setTrendData(null);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [backendOnline, platform, productsKey, week]);

  const issueItems = (trendData?.products.find((item) => item.product === selectedProduct)?.items ?? [])
    .map((item) => {
      const value = item.values.find((entry) => entry.week === week);
      return {
        issue: item.issue,
        count: value?.count ?? 0,
        sales: value?.sales ?? null,
        rate: value?.rate ?? null,
      };
    })
    .filter((item) => item.count > 0)
    .sort((left, right) => right.count - left.count || left.issue.localeCompare(right.issue, 'zh-CN'));
  const defaultIssueItems = issueItems.slice(0, DEFAULT_IMPROVEMENT_ISSUE_COUNT);
  const otherIssueItems = issueItems.slice(DEFAULT_IMPROVEMENT_ISSUE_COUNT);
  const selectedMetric = issueItems.find((item) => item.issue === selectedIssue);
  const selectedRecord = issues.find(
    (item) =>
      item.week === week &&
      item.product === selectedProduct &&
      item.issue === selectedIssue,
  );
  const weeklyRecords = issues
    .filter(
      (item) =>
        item.week === week &&
        products.includes(item.product) &&
        item.summary.trim() &&
        !(item.product === selectedProduct && item.issue === selectedIssue),
    )
    .sort((left, right) =>
      left.product.localeCompare(right.product) ||
      right.returns - left.returns ||
      left.issue.localeCompare(right.issue, 'zh-CN'),
    );
  const selectedIssueHistory = issues
    .filter(
      (item) =>
        item.product === selectedProduct &&
        item.issue === selectedIssue &&
        item.summary.trim(),
    )
    .sort((left, right) => right.week.localeCompare(left.week));
  const groupedIssueHistory = selectedIssueHistory.reduce<TopIssue[][]>(
    (groups, item) => {
      const previousGroup = groups.at(-1);
      const previousItem = previousGroup?.[0];
      if (
        previousGroup &&
        previousItem &&
        cleanIssueSummary(previousItem.summary) === cleanIssueSummary(item.summary)
      ) {
        previousGroup.push(item);
      } else {
        groups.push([item]);
      }
      return groups;
    },
    [],
  );

  useEffect(() => {
    const firstIssue = issueItems[0]?.issue ?? '';
    if (!selectedIssue || !issueItems.some((item) => item.issue === selectedIssue)) {
      setSelectedIssue(firstIssue);
    }
  }, [issueItems, selectedIssue]);

  useEffect(() => {
    setSummary(selectedRecord?.summary ?? '');
    setSummaryDirty(false);
    setAutoSaveState('idle');
    editVersionRef.current += 1;
  }, [selectedIssue, selectedProduct, selectedRecord, week]);

  const saveProgress = async (
    mode: 'manual' | 'auto' = 'manual',
    summarySnapshot = summary,
    editVersion = editVersionRef.current,
  ) => {
    if (!selectedIssue) return;
    if (!backendOnline) {
      setAutoSaveState('error');
      if (mode === 'manual') showToast('本地服务未连接，暂时无法保存改善进展', 'error');
      return;
    }
    setSaving(true);
    if (mode === 'auto') setAutoSaveState('saving');
    try {
      const saved = await saveProductIssueProgress({
        week,
        product: selectedProduct,
        issue: selectedIssue,
        summary: summarySnapshot,
      });
      setIssues((current) => [
        ...current.filter(
          (item) =>
            !(
              item.week === saved.week &&
              item.product === saved.product &&
              item.issue === saved.issue
            ),
        ),
        saved,
      ]);
      if (editVersionRef.current === editVersion) {
        setSummaryDirty(false);
        setAutoSaveState('saved');
      }
      if (mode === 'manual') {
        showToast(`${formatWeek(week)} · ${selectedProduct} · ${selectedIssue}改善进展已保存`);
      }
    } catch {
      setAutoSaveState('error');
      showToast(mode === 'auto' ? '改善进展自动保存失败，请检查本地服务' : '改善进展保存失败，请稍后重试', 'error');
    } finally {
      setSaving(false);
    }
  };

  useEffect(() => {
    if (!summaryDirty || !selectedIssue || !backendOnline) return;
    const summarySnapshot = summary;
    const editVersion = editVersionRef.current;
    setAutoSaveState('waiting');
    const timer = window.setTimeout(() => {
      void saveProgress('auto', summarySnapshot, editVersion);
    }, 5000);
    return () => window.clearTimeout(timer);
  }, [backendOnline, selectedIssue, selectedProduct, summary, summaryDirty, week]);

  const changeSummary = (value: string) => {
    editVersionRef.current += 1;
    setSummary(value);
    setSummaryDirty(true);
    setAutoSaveState('waiting');
  };
  const autoSaveCopy = {
    idle: '修改后5秒自动保存',
    waiting: '等待自动保存 · 5秒内继续输入会重新计时',
    saving: '正在自动保存…',
    saved: '已自动保存',
    error: '自动保存失败，可点击右侧按钮重试',
  }[autoSaveState];

  return <section className="section-block">
    <SectionTitle
      title="本周对应问题改善进展"
      subtitle={`录入${formatWeek(week)}各产品质量 / 软件退货问题的改善动作，月度仪表盘会自动汇总`}
      action={<span className="legend-note">记录键：周次 + 产品 + 问题</span>}
    />
    <article className="chart-card progress-editor weekly-progress-editor">
      <div className="progress-editor-head">
        <div><span>WEEKLY IMPROVEMENT LOG</span><h3>{formatWeek(week)}改善进展录入</h3><p>默认展示数量最高的 TOP7，其他售后问题也可选，全部按问题数量倒序排列。</p></div>
        <span className="linked-week">{formatIsoWeekRange(week)}</span>
      </div>
      {loading ? <div className="progress-editor-state">正在读取本周问题…</div> : issueItems.length ? <>
        <div className="progress-editor-toolbar weekly">
          <Select value={selectedProduct} onChange={setSelectedProduct} options={products.map((value) => ({ value, label: value }))} />
          <GroupedSelect
            value={selectedIssue}
            onChange={setSelectedIssue}
            primaryLabel="TOP7 售后问题"
            primaryOptions={defaultIssueItems.map((item) => ({ value: item.issue, label: `${item.issue} · ${item.count}` }))}
            secondaryLabel="其他售后问题（数量倒序）"
            secondaryOptions={otherIssueItems.map((item) => ({ value: item.issue, label: `${item.issue} · ${item.count}` }))}
          />
          <div className="progress-metric"><span>问题数量</span><strong>{selectedMetric?.count ?? 0}</strong></div>
          <div className="progress-metric"><span>问题退率</span><strong>{percent(selectedMetric?.rate ?? null)}</strong></div>
        </div>
        <textarea value={summary} onChange={(event) => changeSummary(event.target.value)} rows={6} placeholder={`填写${formatWeek(week)}“${selectedIssue}”的原因分析、处理动作、验证结果及下一步计划……`} />
        <div className="progress-editor-actions">
          <span className={`auto-save-status ${autoSaveState}`}><i />{autoSaveCopy}</span>
          <button className="ghost-button" onClick={() => onOpenDetail(selectedProduct, selectedIssue, week)}><FileSearch size={16} />查看该问题用户原声</button>
          <button className="primary-button" disabled={saving || !selectedIssue} onClick={() => void saveProgress()}><Save size={16} />{saving ? '保存中' : '立即保存'}</button>
        </div>
      </> : <div className="progress-editor-state">{formatWeek(week)}当前产品暂无质量或软件退货问题</div>}
      {selectedIssue && <div className="progress-history issue-progress-history">
        <div className="progress-history-title">
          <div><span>IMPROVEMENT HISTORY</span><strong>改善履历 · {selectedProduct} · {selectedIssue}</strong><p>按周查看该问题的历史结论，点击“修改”可直接更新任意一周。</p></div>
          <em>{selectedIssueHistory.length} 周记录</em>
        </div>
        {selectedIssueHistory.length
          ? <div className="weekly-history-list">{groupedIssueHistory.map((items) => <WeeklyImprovementHistoryGroup
            key={items.map((item) => item.id).join('-')}
            items={items}
            backendOnline={backendOnline}
            setIssues={setIssues}
            showToast={showToast}
            onOpenDetail={onOpenDetail}
          />)}</div>
          : <span className="empty-copy">该问题暂无历史改善履历，保存本周结论后会自动出现在这里。</span>}
      </div>}
      <details className="weekly-records-fold">
        <summary><span>本周其他已记录问题</span><strong>{weeklyRecords.length} 项</strong><ChevronDown size={15} /></summary>
        <div className="progress-history weekly-records-list">
          {weeklyRecords.length ? weeklyRecords.map((item) => <div className="summary-row" key={item.id}><div><strong>{item.product} · {item.issue}</strong><span>{item.summary}</span></div><StatusBadge value={item.status} /></div>) : <span className="empty-copy">本周尚未保存其他改善记录</span>}
        </div>
      </details>
    </article>
  </section>;
}

function MonthlyImprovementOverview({
  month,
  products,
  issues,
}: {
  month: string;
  products: readonly string[];
  issues: TopIssue[];
}) {
  const [selectedIssueKey, setSelectedIssueKey] = useState('');
  const records = useMemo(
    () => issues
      .filter(
        (item) =>
          isoWeekEndingMonth(item.week) === month &&
          products.includes(item.product) &&
          item.summary.trim(),
      )
      .sort((left, right) => right.week.localeCompare(left.week) || left.product.localeCompare(right.product)),
    [issues, month, products],
  );
  const grouped = useMemo(
    () => Array.from(
      records.reduce<Map<string, TopIssue[]>>((result, item) => {
        const key = `${item.product}\u0000${item.issue}`;
        result.set(key, [...(result.get(key) ?? []), item]);
        return result;
      }, new Map()),
    )
      .map(([key, items]) => {
        const sortedRecords = [...items].sort((left, right) => right.week.localeCompare(left.week));
        return {
          key,
          product: items[0].product,
          issue: items[0].issue,
          latest: sortedRecords[0],
          weeks: sortedRecords.length,
          records: sortedRecords,
        };
      })
      .sort((left, right) => right.latest.week.localeCompare(left.latest.week) || left.product.localeCompare(right.product)),
    [records],
  );
  const groupedKey = grouped.map((item) => item.key).join('\u0001');
  useEffect(() => {
    if (!grouped.length) {
      if (selectedIssueKey) setSelectedIssueKey('');
      return;
    }
    if (!grouped.some((item) => item.key === selectedIssueKey)) {
      setSelectedIssueKey(grouped[0].key);
    }
  }, [groupedKey, selectedIssueKey]);
  const selectedGroup = grouped.find((item) => item.key === selectedIssueKey) ?? grouped[0];
  const productCount = new Set(records.map((item) => item.product)).size;

  return <section className="section-block monthly-progress-section">
    <SectionTitle title="月度改善进展复盘" subtitle="先选择一个TOP问题，再查看该问题每一周的结论与改善记录" action={<span className="legend-note">周归属：该周周日所在月份</span>} />
    <div className="monthly-progress-kpis">
      <div><span>进展记录</span><strong>{records.length}</strong></div>
      <div><span>涉及产品</span><strong>{productCount}</strong></div>
      <div><span>涉及问题</span><strong>{grouped.length}</strong></div>
    </div>
    {!records.length ? <article className="chart-card monthly-progress-empty"><strong>{Number(month.slice(-2))}月暂无改善进展记录</strong><span>请先在周数据仪表盘填写对应问题的本周改善进展。</span></article> : <>
      <div className="monthly-progress-primary-filter">
        <div><span>一级筛选条件</span><strong>选择要复盘的TOP问题</strong></div>
        <Select
          value={selectedGroup?.key ?? ''}
          onChange={setSelectedIssueKey}
          options={grouped.map((item) => ({
            value: item.key,
            label: `${item.product} · ${item.issue}（${item.weeks}周记录）`,
          }))}
        />
      </div>
      <div className="monthly-progress-layout">
      <article className="chart-card monthly-progress-summary">
        <div className="monthly-progress-head"><div><span>TOP ISSUE INDEX</span><h3>TOP问题选择</h3></div><em>{grouped.length} 个问题</em></div>
        <div className="monthly-progress-table-wrap"><table className="monthly-progress-table">
          <thead><tr><th>产品 / 问题</th><th>累计记录</th><th>最新周次</th><th>最新进展</th></tr></thead>
          <tbody>{grouped.map((item) => <tr
            key={item.key}
            className={item.key === selectedGroup?.key ? 'is-selected' : ''}
            onClick={() => setSelectedIssueKey(item.key)}
            tabIndex={0}
            onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === ' ') setSelectedIssueKey(item.key);
            }}
          ><td><strong>{item.product}</strong><span>{item.issue}</span></td><td>{item.weeks} 周</td><td>{formatWeek(item.latest.week)}<small>{formatIsoWeekRange(item.latest.week)}</small></td><td>{cleanIssueSummary(item.latest.summary)}</td></tr>)}</tbody>
        </table></div>
      </article>
      <article className="chart-card monthly-progress-timeline">
        <div className="monthly-progress-head"><div><span>ISSUE WEEKLY HISTORY</span><h3>{selectedGroup?.issue ?? '每周结论'}</h3><small>{selectedGroup?.product}</small></div><em>{selectedGroup?.weeks ?? 0} 周</em></div>
        <div className="monthly-progress-week-list">{selectedGroup?.records.map((item) => <div className="monthly-progress-week" key={item.id}>
          <div className="monthly-progress-week-label"><strong>{formatWeek(item.week)}</strong><span>{formatIsoWeekRange(item.week)}</span></div>
          <div className="monthly-progress-entry">
            <p>{cleanIssueSummary(item.summary)}</p>
            {item.improvementSn?.trim() && <small>改善SN：{item.improvementSn}</small>}
            {item.note?.trim() && <small>备注：{item.note}</small>}
          </div>
        </div>)}</div>
      </article>
    </div></>}
  </section>;
}

function WeeklyDashboard({ records, setWeek, weekOptions, product, setProduct, platform, setPlatform, sales, issues, setIssues, showToast, backendOnline }: {
  records: AfterSalesRecordDto[]; setWeek: (value: string) => void; weekOptions: string[]; product: string; setProduct: (value: string) => void; platform: string; setPlatform: (value: string) => void; sales: WeeklySales; issues: TopIssue[]; setIssues: React.Dispatch<React.SetStateAction<TopIssue[]>>; showToast: ShowToast; backendOnline: boolean;
}) {
  const { products: PRODUCTS, subModels } = useContext(ProductCatalogContext);
  const [productSelection, setProductSelection] = useState<string[] | null>(
    () => product === '全部产品' ? null : [product],
  );
  const completedWeekOptions: string[] = useMemo(
    () => completedIsoWeeks(weekOptions),
    [weekOptions],
  );
  const [problemType, setProblemType] = useState('全部问题类型');
  const [subModel, setSubModel] = useState('全部子型号');
  const [selectedWeeks, setSelectedWeeks] = useState<string[]>(() => [
    latestAvailableCompletedWeek(completedWeekOptions) ?? latestCompletedIsoWeek(),
  ]);
  const [dashboard, setDashboard] = useState<WeeklyDashboardDto | null>(null);
  const [detailQuery, setDetailQuery] = useState<ChartDetailQuery | null>(null);
  const latestAvailableWeek = latestAvailableCompletedWeek(completedWeekOptions);
  const hideK5 = selectedWeeks.length > 0 && selectedWeeks.every((selectedWeek) => selectedWeek >= K5_HIDE_START_WEEK);
  const visibleProducts = useMemo(
    () => (hideK5 ? PRODUCTS.filter((item) => item !== 'K5') : PRODUCTS),
    [hideK5, PRODUCTS],
  );
  const selectedProducts = useMemo(() => {
    const available = productSelection?.filter((item) => visibleProducts.includes(item));
    return available ?? [...visibleProducts];
  }, [productSelection, visibleProducts]);
  const allProductsSelected = selectedProducts.length === visibleProducts.length;
  const subModelOptions = useMemo(
    () => Array.from(new Set(
      [
            ...selectedProducts.flatMap((item) => subModels[item] ?? []),
            ...records
              .filter((row) => selectedProducts.includes(row.product))
              .map((row) => canonicalSubModel(row.product, row.sku))
              .filter(Boolean),
          ],
    )).sort((left, right) => left.localeCompare(right, 'zh-CN')),
    [selectedProducts, records, subModels],
  );
  const subModelScope = useMemo(() => {
    const counts: Record<string, number> = {};
    let total = 0;
    records.forEach((row) => {
      if (
        !selectedWeeks.includes(row.week) ||
        !selectedProducts.includes(row.product) ||
        (platform !== '全部平台' && row.platform !== platform) ||
        (problemType !== '全部问题类型' && row.returnCategory !== problemType)
      ) {
        return;
      }
      total += 1;
      const canonical = canonicalSubModel(row.product, row.sku);
      if (canonical) counts[canonical] = (counts[canonical] ?? 0) + 1;
    });
    return { total, counts };
  }, [selectedProducts, platform, problemType, records, selectedWeeks]);
  const subModelSelectOptions = useMemo(
    () => subModelOptions.map((value) => ({
      value,
      label: `${subModelOptionLabel(value)} · ${subModelScope.counts[value] ?? 0}条`,
    })),
    [subModelOptions, subModelScope.counts],
  );
  const allSubModelLabel = `全部款式（标准款+联名款） · ${subModelScope.total}条`;
  const changeProducts = (nextProducts: string[]) => {
    setSubModel('全部子型号');
    setDashboard(null);
    setProductSelection(nextProducts.length === visibleProducts.length ? null : nextProducts);
    setProduct(nextProducts.length === 1 ? nextProducts[0] : '全部产品');
  };

  useEffect(() => {
    if (hideK5 && product === 'K5') {
      setProduct('全部产品');
    }
  }, [hideK5, product, setProduct]);

  useEffect(() => {
    if (subModel !== '全部子型号' && !subModelOptions.includes(subModel)) {
      setSubModel('全部子型号');
    }
  }, [subModel, subModelOptions]);

  useEffect(() => {
    if (!latestAvailableWeek) return;
    setSelectedWeeks((current) =>
      current.length === 1 && current[0] === latestAvailableWeek
        ? current
        : [latestAvailableWeek],
    );
    setWeek(latestAvailableWeek);
  }, [latestAvailableWeek, setWeek]);

  const changeWeeks = (nextWeeks: string[]) => {
    setSelectedWeeks(nextWeeks);
    setWeek([...nextWeeks].sort().at(-1) as string);
  };

  useEffect(() => {
    if (!selectedProducts.length) {
      setDashboard(null);
      return;
    }
    if (!backendOnline) return;
    let active = true;
    getWeeklyDashboard({
      weeks: selectedWeeks.join(','),
      products: selectedProducts.join(','),
      sku: subModel === '全部子型号' ? undefined : subModel,
      platform: platform === '全部平台' ? undefined : platform,
      returnCategory: problemType === '全部问题类型' ? undefined : problemType,
    })
      .then((result) => {
        if (active) setDashboard(result);
      })
      .catch(() => {
        if (active) setDashboard(null);
      });
    return () => {
      active = false;
    };
  }, [backendOnline, selectedProducts, platform, problemType, selectedWeeks, subModel]);

  const fallbackPreviousWeeks = previousPeriodWeeks(selectedWeeks);
  const filtered = useMemo(() => records.filter((row) => isTrackedAfterSales(row) && selectedWeeks.includes(row.week) && selectedProducts.includes(row.product) && (subModel === '全部子型号' || canonicalSubModel(row.product, row.sku) === subModel) && (platform === '全部平台' || row.platform === platform) && (problemType === '全部问题类型' || row.returnCategory === problemType)), [records, selectedWeeks, selectedProducts, platform, problemType, subModel]);
  const previous = records.filter((row) => isTrackedAfterSales(row) && fallbackPreviousWeeks.includes(row.week) && selectedProducts.includes(row.product) && (subModel === '全部子型号' || canonicalSubModel(row.product, row.sku) === subModel) && (platform === '全部平台' || row.platform === platform) && (problemType === '全部问题类型' || row.returnCategory === problemType));
  const qualityReturnExchanges =
    dashboard?.totals.qualityReturnExchanges ??
    filtered.filter(
      (row) => isReturnExchangeRecord(row) && row.returnCategory === '质量',
    ).length;

  const aggregateSales = (targetWeeks: string[]) => {
    const values = targetWeeks.flatMap((targetWeek) => selectedProducts.map((item) => sales[targetWeek]?.[item]));
    return values.some((value) => value == null) ? null : values.reduce<number>((sum, value) => sum + Number(value), 0);
  };
  const currentSales = dashboard
    ? dashboard.totals.sales
    : subModel === '全部子型号' && platform === '京东'
      ? aggregateSales(selectedWeeks)
      : null;
  const previousQualityReturnExchanges =
    dashboard?.previous.qualityReturnExchanges ??
    previous.filter(
      (row) => isReturnExchangeRecord(row) && row.returnCategory === '质量',
    ).length;
  const previousSales = dashboard
    ? dashboard.previous.sales
    : subModel === '全部子型号' && platform === '京东'
      ? aggregateSales(fallbackPreviousWeeks)
      : null;
  const qualityRate = dashboard
    ? dashboard.totals.qualityReturnExchangeRate
    : safeRate(qualityReturnExchanges, currentSales);
  const previousQualityRate = dashboard
    ? dashboard.previous.qualityReturnExchangeRate
    : safeRate(previousQualityReturnExchanges, previousSales);
  const qualityRateChange = compareRate(qualityRate, previousQualityRate);
  const returns = dashboard?.totals.returns ?? filtered.filter((row) => row.afterSalesType === '退货').length;
  const exchanges = dashboard?.totals.exchanges ?? filtered.filter((row) => row.afterSalesType === '换货').length;
  const returnExchangeTotal = returns + exchanges;
  const feedbacks = dashboard?.totals.feedbacks ?? filtered.length;
  const previousFeedbacks = dashboard?.previous.feedbacks ?? previous.length;
  const distributions = (dashboard?.distributions ?? selectedProducts.map((item) => {
    const data = groupCount(records.filter((row) => selectedWeeks.includes(row.week) && row.product === item && (subModel === '全部子型号' || canonicalSubModel(row.product, row.sku) === subModel) && isReturnExchangeRecord(row) && (platform === '全部平台' || row.platform === platform) && (problemType === '全部问题类型' || row.returnCategory === problemType)), (row) => row.returnCategory);
    return { product: item, total: data.reduce((sum, row) => sum + row.value, 0), items: data };
  })).filter((item) => !hideK5 || item.product !== 'K5');
  const periodLabel = selectedWeeks.length === 1
    ? `${selectedWeeks[0].slice(0, 4)} · ${formatWeek(selectedWeeks[0])}`
    : `${formatWeek([...selectedWeeks].sort()[0])}–${formatWeek([...selectedWeeks].sort().at(-1) as string)}（${selectedWeeks.length}周）`;
  const openPieDetail = (selectedProduct: string, category: string) => {
    setDetailQuery({
      title: `${selectedProduct} · ${category}退换明细`,
      context: `${periodLabel} · 点击饼图扇区`,
      weeks: selectedWeeks,
      product: selectedProduct,
      sku: subModel === '全部子型号' ? undefined : subModel,
      platform: platform === '全部平台' ? undefined : platform,
      returnCategory: category,
      afterSalesTypes: ['退货', '换货'],
    });
  };
  const openIssueDetail = (category: string, issue: string) => {
    setDetailQuery({
      title: `${issue} · 问题明细`,
      context: `${periodLabel} · ${category}问题`,
      weeks: selectedWeeks,
      products: selectedProducts,
      sku: subModel === '全部子型号' ? undefined : subModel,
      platform: platform === '全部平台' ? undefined : platform,
      returnCategory: category,
      actualIssue: issue,
      afterSalesTypes: ['退货', '换货'],
    });
  };
  const openTopIssueNode = (selectedProduct: string, issue: string, nodeWeek: string) => {
    setDetailQuery({
      title: `${selectedProduct} · ${issue} · 用户原声`,
      context: `${formatWeek(nodeWeek)} · TOP 问题趋势节点`,
      weeks: [nodeWeek],
      product: selectedProduct,
      sku: subModel === '全部子型号' ? undefined : subModel,
      platform: platform === '全部平台' ? undefined : platform,
      actualIssue: issue,
      afterSalesTypes: ['退货', '换货'],
      returnCategories: ['质量', '软件'],
    });
  };
  const openTopIssueSummary = (selectedProduct: string, issue: string) => {
    setDetailQuery({
      title: `${selectedProduct} · ${issue} · 用户原声`,
      context: `${periodLabel} · TOP 问题清单快捷入口`,
      weeks: selectedWeeks,
      product: selectedProduct,
      sku: subModel === '全部子型号' ? undefined : subModel,
      platform: platform === '全部平台' ? undefined : platform,
      actualIssue: issue,
      afterSalesTypes: ['退货', '换货'],
      returnCategories: ['质量', '软件'],
    });
  };

  const softwareReturnExchanges = dashboard?.totals.softwareReturnExchanges ?? filtered.filter((row) => isReturnExchangeRecord(row) && row.returnCategory === '软件').length;
  const softwareRate = safeRate(softwareReturnExchanges, currentSales);
  const activeSubModelLabel = subModel === '全部子型号' ? '全部款式' : subModelOptionLabel(subModel);
  const cards = [
    { label: '售后总量', value: feedbacks, sub: `${activeSubModelLabel} · 较前期 ${feedbacks >= previousFeedbacks ? '+' : ''}${feedbacks - previousFeedbacks}`, tone: 'blue', icon: Activity },
    { label: '退换货量', value: returnExchangeTotal, sub: `${activeSubModelLabel} · 退货 ${returns} · 换货 ${exchanges} · 合计 ${returnExchangeTotal}`, tone: 'cyan', icon: PackageSearch },
    { label: '品质退换量', value: qualityReturnExchanges, sub: `${activeSubModelLabel}：售后类型=退货或换货，退货类型=质量`, tone: 'orange', icon: ShieldCheck },
    {
      label: `${platform === '全部平台' ? '全平台' : platform}品质退换率`,
      value: percent(qualityRate),
      sub:
        qualityRate == null
          ? dashboard?.salesSource.message ?? '当前平台暂无可用销量'
          : `${qualityReturnExchanges} ÷ ${currentSales} = ${percent(qualityRate)}${qualityRateChange == null ? '' : `；${qualityRateChange > 0 ? '↑' : '↓'} ${Math.abs(qualityRateChange * 100).toFixed(1)}% 较前期`}`,
      tone:
        qualityRate != null && isHighFrequency(qualityRate)
          ? 'red'
          : 'purple',
      icon:
        qualityRateChange != null && qualityRateChange <= 0
          ? TrendingDown
          : TrendingUp,
tooltip: `${platform === '全部平台' ? `数据口径
全平台品质退换率：所选周内质量归因的退货与换货记录数 ÷ 同期出库销量
统计实际发生的品质退换流入与销售出库流量；两者不一定属于同一批订单
京东分母只计自营销量，不计 POP
可能影响因素：本周入仓的退换货，可能来自前几周甚至更早销售的订单、促销波动、用户申请退换的时间。
完整解释见「系统管理 → 指标字典」。` : `数据口径
平台：${platform}，分子和分母使用同一平台口径
筛选：继承当前周次、产品、子型号、平台和问题类型；问题类型筛为非质量时分子为 0
分子：当前筛选范围内“售后类型=退货或换货”且“退货类型=质量”的记录数
款式：选择“全部款式”时包含标准款和联名款；选择具体款式时只统计该款式
分母：${dashboard?.salesSource.message ?? '按当前平台读取同期销量'}
公式：${qualityReturnExchanges} ÷ ${currentSales ?? '暂无'}${qualityRate == null ? '' : ` = ${percent(qualityRate)}`}`}`,
    },
    {
      label: '软件退换率', value: percent(softwareRate),
      sub: softwareRate == null ? '当前范围销量缺失或异常' : `${softwareReturnExchanges} ÷ ${currentSales} = ${percent(softwareRate)}`,
      tone: 'cyan', icon: Activity,
      tooltip: '按示例售后仓实际入仓日期统计；售后类型为退货或换货，一级分类为软件。按登记条数，不按订单号或SN去重。软件退换率＝当前筛选范围软件退换量÷同平台、产品、款式及周次的同期有效出库销量。销量缺失或异常时不计算。',
    }
  ];

  if (!selectedProducts.length) return <>
    <FilterBar weeks={selectedWeeks} setWeeks={changeWeeks} weekOptions={completedWeekOptions} products={selectedProducts} productOptions={visibleProducts} setProducts={changeProducts} subModel={subModel} subModelOptions={subModelSelectOptions} allSubModelLabel={allSubModelLabel} setSubModel={setSubModel} platform={platform} setPlatform={setPlatform} problemType={problemType} setProblemType={setProblemType} />
    <section className="chart-card"><p>请选择产品后查看统计数据，可勾选产品或点击“全选”。</p></section>
  </>;

  return <>
    <FilterBar weeks={selectedWeeks} setWeeks={changeWeeks} weekOptions={completedWeekOptions} products={selectedProducts} productOptions={visibleProducts} setProducts={changeProducts} subModel={subModel} subModelOptions={subModelSelectOptions} allSubModelLabel={allSubModelLabel} setSubModel={setSubModel} platform={platform} setPlatform={setPlatform} problemType={problemType} setProblemType={setProblemType} />
    <div className="kpi-grid">{cards.map((card) => <KpiCard key={card.label} {...card} />)}</div>
    <section className="section-block">
      <SectionTitle title="产品退换类型分布" subtitle={`${periodLabel} · 点击扇区查看原表明细`} action={<span className="legend-note">口径：售后类型=退货或换货</span>} />
      <div className="pie-matrix">{distributions.map((distribution) => {
        const data = distribution.items;
        return <article className="chart-card pie-card" key={distribution.product}>
          <div className="chart-link chart-link-static">{distribution.product}</div>
          <div className="mini-total"><strong>{distribution.total}</strong><span>退换量</span></div>
          <ResponsiveContainer width="100%" height={180}>
            <PieChart><Pie data={data} innerRadius={48} outerRadius={72} paddingAngle={2} dataKey="value" onClick={(entry) => openPieDetail(distribution.product, entry.name)}>{data.map((entry) => <Cell key={entry.name} fill={categoryColor(entry.name)} className="clickable-slice" />)}</Pie><Tooltip contentStyle={darkTooltipStyle} itemStyle={darkTooltipItemStyle} labelStyle={darkTooltipLabelStyle} cursor={chartCursorStyle} formatter={(value, name) => [`${Number(value).toLocaleString()}（${distribution.total > 0 ? ((Number(value) / distribution.total) * 100).toFixed(1) : '0.0'}%）`, name]} /></PieChart>
          </ResponsiveContainer>
          <div className="mini-legend">{data.map((entry) => <span key={entry.name}><i style={{ background: categoryColor(entry.name) }} />{entry.name}</span>)}</div>
        </article>;
      })}</div>
    </section>
    {!allProductsSelected && (
      <section className="section-block">
        <SectionTitle title="退换问题率对比" subtitle="问题率 = 当前款式筛选口径下的问题退换条数 ÷ 同口径销量；“全部款式”同时包含标准款和联名款" action={problemType !== '全部问题类型' ? <button className="ghost-button" onClick={() => setProblemType('全部问题类型')}><X size={15} />清除“{problemType}”筛选</button> : undefined} />
        <div className="chart-split">
          <IssueBar title="品质退换问题率 TOP10" data={dashboard?.qualityIssues} rows={filtered.filter((row) => isReturnExchangeRecord(row) && row.returnCategory === '质量')} sales={currentSales} color="#4f7cff" onSelect={(issue) => openIssueDetail('质量', issue)} />
          <IssueBar title="软件退换问题率 TOP10" data={dashboard?.softwareIssues} rows={filtered.filter((row) => isReturnExchangeRecord(row) && row.returnCategory === '软件')} sales={currentSales} color="#28c8b7" onSelect={(issue) => openIssueDetail('软件', issue)} />
        </div>
      </section>
    )}
    <DashboardTopIssueTrends
      mode="week"
      weeks={selectedWeeks}
      products={selectedProducts}
      platform={platform === '全部平台' ? undefined : platform}
      sku={subModel === '全部子型号' ? undefined : subModel}
      backendOnline={backendOnline}
      onNodeClick={openTopIssueNode}
      onIssueClick={openTopIssueSummary}
    />
    <WeeklyImprovementEditor
      week={[...selectedWeeks].sort().at(-1) as string}
      products={selectedProducts}
      platform={platform === '全部平台' ? undefined : platform}
      issues={issues}
      setIssues={setIssues}
      backendOnline={backendOnline}
      showToast={showToast}
      onOpenDetail={openTopIssueNode}
    />
    {detailQuery && <ChartDetailModal query={detailQuery} onClose={() => setDetailQuery(null)} />}
  </>;
}

function KpiCard({ label, value, sub, tone, icon: Icon, tooltip }: { label: string; value: string | number; sub: string; tone: string; icon: React.ElementType; tooltip?: string }) {
  return <article className={`kpi-card ${tone} ${tooltip ? 'has-tooltip' : ''}`} tabIndex={tooltip ? 0 : undefined}><div className="kpi-top"><span>{label}</span><div className="kpi-icon"><Icon size={18} /></div></div><strong>{value}</strong><small>{sub}</small>{tooltip && <div className="kpi-definition-tooltip" role="tooltip">{tooltip.split('\n').map((line, index) => <span key={`${line}-${index}`}>{line}</span>)}</div>}</article>;
}

function SectionTitle({ title, subtitle, action }: { title: string; subtitle: string; action?: React.ReactNode }) {
  return <div className="section-title"><div><h2>{title}</h2><p>{subtitle}</p></div>{action}</div>;
}

function IssueBar({ title, rows, data: providedData, sales, color, onSelect }: { title: string; rows?: AfterSalesRecordDto[]; data?: Array<{ name: string; value: number }>; sales: number | null; color: string; onSelect?: (issue: string) => void }) {
  const counts = providedData ?? groupCount(rows ?? [], (row) => row.actualIssue).sort((a, b) => b.value - a.value).slice(0, 10);
  const data = counts.map((item) => ({
    name: item.name,
    count: item.value,
    sales,
    rate: sales != null && sales > 0
      ? Number(((item.value / sales) * 100).toFixed(4))
      : null,
  }));
  const selectBar = (entry: { name?: string; payload?: { name?: string } }) => {
    const issue = entry.payload?.name ?? entry.name;
    if (issue) onSelect?.(issue);
  };
  return <article className={`chart-card large-chart issue-rate-bar ${onSelect ? 'interactive-chart' : ''}`}><h3>{title}</h3>{sales == null || sales <= 0 ? <div className="issue-rate-bar-empty"><strong>退换问题率留白</strong><span>当前筛选范围暂无可用销量，无法计算退换问题率</span></div> : <ResponsiveContainer width="100%" height={310}><BarChart data={data} layout="vertical" margin={{ left: 12, right: 72 }}><CartesianGrid stroke="#2b3b56" horizontal={false} /><XAxis type="number" stroke="#71839f" tick={chartAxisTick} tickFormatter={(value) => `${Number(value).toFixed(2)}%`} /><YAxis width={112} type="category" dataKey="name" stroke="#71839f" tick={chartAxisTick} /><Tooltip contentStyle={darkTooltipStyle} itemStyle={darkTooltipItemStyle} labelStyle={darkTooltipLabelStyle} cursor={chartCursorStyle} formatter={(value, _name, payload) => [`${Number(value).toFixed(2)}%（问题退换 ${payload.payload?.count ?? 0} 件 ÷ 销量 ${payload.payload?.sales ?? 0} 件）`, '退换问题率']} /><Bar dataKey="rate" radius={[0, 6, 6, 0]} fill={color} onClick={selectBar} className={onSelect ? 'clickable-bar' : undefined}><LabelList dataKey="rate" position="right" fill="#c7d4e7" fontSize={10} formatter={(value: unknown) => `${Number(value).toFixed(2)}%`} /></Bar></BarChart></ResponsiveContainer>}</article>;
}

function DashboardTopIssueTrends({
  mode,
  weeks,
  month,
  products,
  platform,
  sku,
  backendOnline,
  onNodeClick,
  onIssueClick,
}: {
  mode: 'week' | 'month';
  weeks?: string[];
  month?: string;
  products: readonly string[];
  platform?: string;
  sku?: string;
  backendOnline: boolean;
  onNodeClick: (product: string, issue: string, week: string) => void;
  onIssueClick: (product: string, issue: string) => void;
}) {
  const [trendData, setTrendData] = useState<TopIssueTrendDto | null>(null);
  const [loading, setLoading] = useState(false);
  const [selectedIssuesByProduct, setSelectedIssuesByProduct] = useState<Record<string, string[]>>({});
  const [hoveredNode, setHoveredNode] = useState<{
    product: string;
    week: string;
    rate: number;
  } | null>(null);
  const [nodePicker, setNodePicker] = useState<{
    product: string;
    week: string;
    items: Array<{
      issue: string;
      count: number;
      sales: number | null;
      rate: number;
      color: string;
    }>;
  } | null>(null);
  const productsKey = products.join(',');
  const weeksKey = weeks?.join(',') ?? '';

  useEffect(() => {
    if (!backendOnline) {
      setTrendData(null);
      return;
    }
    let active = true;
    setLoading(true);
    getTopIssueTrend({
      weeks: weeksKey || undefined,
      month,
      products: productsKey,
      platform,
      sku,
    })
      .then((result) => {
        if (!active) return;
        setTrendData(result);
        setSelectedIssuesByProduct(
          Object.fromEntries(
            result.products.map((item) => [
              item.product,
              item.items.slice(0, 7).map((issue) => issue.issue),
            ]),
          ),
        );
      })
      .catch(() => {
        if (active) setTrendData(null);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [backendOnline, month, platform, productsKey, sku, weeksKey]);

  const title = mode === 'week' ? '各产品 TOP 问题周趋势' : '月度 TOP 问题周趋势';
  const subtitle = mode === 'week'
    ? '严格按全局筛选周次汇总质量或软件退换；默认展示每个产品数量最高的 TOP7，其余问题可在卡片内自由勾选'
    : '汇总所选月份的质量或软件退换；默认展示每个产品数量最高的 TOP7，其余问题可在卡片内自由勾选';
  const productTrends = trendData?.products ?? [];

  return <>
    <section className="section-block dashboard-top-issues">
    <SectionTitle title={title} subtitle={subtitle} action={<div className="top-issue-section-actions"><span className="legend-note">节点 = 产品 + 周次 + 问题</span></div>} />
    {loading ? <div className="top-issue-loading">正在汇总每个产品的问题趋势…</div> : !productTrends.some((item) => item.items.length) ? <div className="top-issue-loading">当前筛选范围暂无可展示的问题趋势</div> : <div className={`top-issue-trend-grid ${products.length === 1 ? 'single' : ''}`}>
      {productTrends.filter((item) => item.items.length).map((productTrend) => {
        const defaultIssues = productTrend.items.slice(0, 7).map((item) => item.issue);
        const selectedIssues = selectedIssuesByProduct[productTrend.product] ?? defaultIssues;
        const selectedIssueSet = new Set(selectedIssues);
        const visibleItems = productTrend.items.filter((item) => selectedIssueSet.has(item.issue));
        const chartRows = (trendData?.trendWeeks ?? []).map((targetWeek) => visibleItems.reduce<Record<string, string | number>>(
          (row, item) => {
            const value = item.values.find((entry) => entry.week === targetWeek);
            row[item.issue] = value?.rate == null
              ? ''
              : Number((value.rate * 100).toFixed(4));
            row[`${item.issue}__count`] = value?.count ?? 0;
            row[`${item.issue}__sales`] = value?.sales ?? '';
            return row;
          },
          { week: targetWeek, weekLabel: formatWeek(targetWeek) },
        ));
        return <article className="chart-card top-issue-product-card" key={productTrend.product}>
          <div className="top-issue-card-head">
            <div><span>PRODUCT TOP ISSUES</span><h3>{productTrend.product}</h3></div>
            <div className="top-issue-card-actions">
              <MultiSelect
                values={visibleItems.map((item) => item.issue)}
                onChange={(nextIssues) => setSelectedIssuesByProduct((current) => ({ ...current, [productTrend.product]: nextIssues }))}
                options={productTrend.items.map((item) => ({ value: item.issue, label: `${item.issue} · 提及 ${item.total}` }))}
                unit="个问题"
                selectAllLabel="选择全部问题"
                retainOneLabel="恢复默认 TOP7"
                retainValues={defaultIssues}
                searchable
                searchPlaceholder="输入问题名称检索"
              />
              <em>全部 {productTrend.items.length} 类 · {productTrend.items.reduce((sum, item) => sum + item.total, 0)} 条</em>
            </div>
          </div>
          <div className="top-issue-summary">
            {visibleItems.map((item, index) => (
              <div className="top-issue-summary-item" key={item.issue}>
                <span><i style={{ background: colors[index % colors.length] }} />{item.issue}<b>{item.total}</b></span>
                <button
                  type="button"
                  onClick={() => onIssueClick(productTrend.product, item.issue)}
                  title={`查看${item.issue}用户原声`}
                  aria-label={`查看${productTrend.product}${item.issue}用户原声`}
                >
                  <ChevronRight size={13} />
                </button>
              </div>
            ))}
          </div>
          <ResponsiveContainer width="100%" height={products.length === 1 ? 310 : 240}>
            <LineChart
              data={chartRows}
              margin={{ top: 10, right: 12, bottom: 0, left: -20 }}
              onMouseLeave={() => setHoveredNode(null)}
            >
              <CartesianGrid stroke="#2b3b56" strokeDasharray="4 4" />
              <XAxis dataKey="weekLabel" stroke="#71839f" tick={chartAxisTick} />
              <YAxis
                allowDecimals
                stroke="#71839f"
                tick={chartAxisTick}
                tickFormatter={(value) => `${Number(value).toFixed(2)}%`}
              />
              <Tooltip
                cursor={chartCursorStyle}
                content={({ active, label }) => {
                  if (
                    !active ||
                    !hoveredNode ||
                    hoveredNode.product !== productTrend.product ||
                    label !== formatWeek(hoveredNode.week)
                  ) {
                    return null;
                  }
                  const matchingItems = visibleItems
                    .map((candidate, candidateIndex) => {
                      const value = candidate.values.find(
                        (entry) => entry.week === hoveredNode.week,
                      );
                      return value?.rate != null &&
                        value.count > 0 &&
                        Math.abs(value.rate - hoveredNode.rate) < 1e-10
                        ? {
                            issue: candidate.issue,
                            count: value.count,
                            sales: value.sales,
                            rate: value.rate,
                            color: colors[candidateIndex % colors.length],
                          }
                        : null;
                    })
                    .filter(
                      (
                        candidate,
                      ): candidate is {
                        issue: string;
                        count: number;
                        sales: number | null;
                        rate: number;
                        color: string;
                      } => candidate != null,
                    )
                    .sort((left, right) => right.count - left.count);
                  if (!matchingItems.length) return null;
                  return <div className="node-specific-tooltip">
                    <strong>{formatWeek(hoveredNode.week)}</strong>
                    {matchingItems.map((candidate) => <div key={candidate.issue}>
                      <i style={{ background: candidate.color }} />
                      <span>{productTrend.product} · {candidate.issue}</span>
                      <b>{percent(candidate.rate)}</b>
                      <small>问题 {candidate.count} 件 ÷ 销量 {candidate.sales} 件</small>
                    </div>)}
                  </div>;
                }}
              />
              {visibleItems.map((item, index) => {
                const color = colors[index % colors.length];
                const linePatterns = [
                  undefined,
                  '10 4',
                  '4 4',
                  '12 3 2 3',
                  '2 4',
                  '8 3 2 3',
                  '1 3',
                ];
                const openNode = (nodeWeek: string) => {
                  const clickedValue = item.values.find(
                    (value) => value.week === nodeWeek,
                  );
                  if (clickedValue?.rate == null || clickedValue.count <= 0) {
                    return;
                  }
                  const overlappingItems = visibleItems
                    .map((candidate, candidateIndex) => {
                      const value = candidate.values.find(
                        (entry) => entry.week === nodeWeek,
                      );
                      return value?.rate != null &&
                        value.count > 0 &&
                        Math.abs(value.rate - clickedValue.rate) < 1e-10
                        ? {
                            issue: candidate.issue,
                            count: value.count,
                            sales: value.sales,
                            rate: value.rate,
                            color: colors[candidateIndex % colors.length],
                          }
                        : null;
                    })
                    .filter(
                      (
                        candidate,
                      ): candidate is {
                        issue: string;
                        count: number;
                        sales: number | null;
                        rate: number;
                        color: string;
                      } => candidate != null,
                    );
                  if (overlappingItems.length > 1) {
                    setNodePicker({
                      product: productTrend.product,
                      week: nodeWeek,
                      items: overlappingItems,
                    });
                    return;
                  }
                  onNodeClick(productTrend.product, item.issue, nodeWeek);
                };
                return <Line
                  key={item.issue}
                  type="monotone"
                  dataKey={item.issue}
                  stroke={color}
                  strokeWidth={2.5}
                  strokeDasharray={linePatterns[index % linePatterns.length]}
                  connectNulls={false}
                  activeDot={false}
                  dot={(props) => {
                    const cx = Number(props.cx);
                    const cy = Number(props.cy);
                    const nodeWeek = String(props.payload?.week ?? '');
                    if (!Number.isFinite(cx) || !Number.isFinite(cy) || !nodeWeek) {
                      return <g key={`${item.issue}-${nodeWeek || 'empty'}`} />;
                    }
                    const currentValue = item.values.find(
                      (value) => value.week === nodeWeek,
                    );
                    const overlappingIndexes = visibleItems
                      .map((candidate, candidateIndex) => {
                        const candidateValue = candidate.values.find(
                          (value) => value.week === nodeWeek,
                        );
                        return currentValue?.rate != null &&
                          candidateValue?.rate != null &&
                          candidateValue.count > 0 &&
                          Math.abs(candidateValue.rate - currentValue.rate) <
                            1e-10
                          ? candidateIndex
                          : null;
                      })
                      .filter(
                        (candidateIndex): candidateIndex is number =>
                          candidateIndex != null,
                      );
                    const overlapPosition =
                      overlappingIndexes.indexOf(index);
                    const markerOffset =
                      overlapPosition >= 0 && overlappingIndexes.length > 1
                        ? (overlapPosition -
                            (overlappingIndexes.length - 1) / 2) *
                          3
                        : 0;
                    return <g
                      key={`${item.issue}-${nodeWeek}`}
                      className="clickable-issue-dot"
                      onMouseEnter={() => {
                        if (currentValue?.rate != null && currentValue.count > 0) {
                          setHoveredNode({
                            product: productTrend.product,
                            week: nodeWeek,
                            rate: currentValue.rate,
                          });
                        }
                      }}
                      onMouseLeave={() => setHoveredNode(null)}
                      onClick={(event) => {
                        event.stopPropagation();
                        openNode(nodeWeek);
                      }}
                    >
                      <circle cx={cx + markerOffset} cy={cy} r={10} fill="transparent" />
                      <circle
                        cx={cx + markerOffset}
                        cy={cy}
                        r={4}
                        fill="#0f1b2e"
                        stroke={color}
                        strokeWidth={2.5}
                        pointerEvents="none"
                      />
                    </g>;
                  }}
                />;
              })}
            </LineChart>
          </ResponsiveContainer>
          <p className="top-issue-click-hint">数据口径：退换问题率 = 该问题退货与换货量 ÷ 该产品当周销量；无销量时百分比和曲线节点留白</p>
        </article>;
      })}
    </div>}
    </section>
    {nodePicker && <div className="trend-node-picker-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setNodePicker(null); }}>
      <section className="trend-node-picker" role="dialog" aria-modal="true" aria-label="选择重叠曲线">
        <header>
          <div><span>OVERLAPPING DATA POINTS</span><h3>{nodePicker.product} · {formatWeek(nodePicker.week)}</h3><p>这个坐标有 {nodePicker.items.length} 条曲线重叠，请选择要查看的问题</p></div>
          <button onClick={() => setNodePicker(null)} aria-label="关闭"><X size={18} /></button>
        </header>
        <div className="trend-node-picker-list">
          {nodePicker.items.map((item) => <button key={item.issue} onClick={() => {
            onNodeClick(nodePicker.product, item.issue, nodePicker.week);
          }}>
            <i style={{ background: item.color }} />
            <div><strong>{item.issue}</strong><span>问题 {item.count} 件 ÷ 销量 {item.sales} 件</span></div>
            <em>{percent(item.rate)}</em>
            <ChevronRight size={17} />
          </button>)}
        </div>
      </section>
    </div>}
  </>;
}

function ChartDetailModal({ query, onClose }: { query: ChartDetailQuery; onClose: () => void }) {
  const [page, setPage] = useState(1);
  const [result, setResult] = useState<Awaited<ReturnType<typeof getAfterSalesRecords>> | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    setPage(1);
  }, [query]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    getAfterSalesRecords({
      page,
      pageSize: 20,
      weeks: query.weeks?.join(','),
      product: query.product,
      products: query.products?.join(','),
      sku: query.sku,
      platform: query.platform,
      afterSalesType:
        query.afterSalesTypes?.length || query.afterSalesType === '全部'
          ? undefined
          : query.afterSalesType ?? '退货',
      afterSalesTypes: query.afterSalesTypes?.join(','),
      returnCategory: query.returnCategory,
      returnCategories: query.returnCategories?.join(','),
      actualIssue: query.actualIssue,
      dateFrom: query.dateFrom,
      dateTo: query.dateTo,
      standardOnly: query.standardOnly,
      trackingOnly: true,
      productionBatch: query.productionBatch,
    })
      .then((data) => {
        if (active) setResult(data);
      })
      .catch(() => {
        if (active) setError('明细读取失败，请检查本地服务后重试');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [page, query]);

  useEffect(() => {
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', closeOnEscape);
    return () => window.removeEventListener('keydown', closeOnEscape);
  }, [onClose]);

  return <div className="chart-detail-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <section className="chart-detail-modal" role="dialog" aria-modal="true" aria-label={query.title}>
      <header className="chart-detail-head">
        <div><span>CHART DRILL-DOWN</span><h2>{query.title}</h2><p>{query.context}</p></div>
        <div className="chart-detail-head-actions">
          <button className="chart-detail-back-button" onClick={onClose}><ChevronLeft size={17} />返回上一级</button>
          <button onClick={onClose} aria-label="关闭"><X size={20} /></button>
        </div>
      </header>
      <div className="chart-detail-summary">
        <strong>{result?.total ?? 0}</strong><span>条对应记录</span>
        {query.product && <em>{query.product}</em>}
        {query.products?.length && <em>{query.products.join(' / ')}</em>}
        {query.returnCategory && <em>{query.returnCategory}</em>}
        {query.actualIssue && <em>{query.actualIssue}</em>}
      </div>
      <div className="chart-detail-table-wrap">
        {loading ? <div className="chart-detail-state">正在读取原表明细…</div> : error ? <div className="chart-detail-state error">{error}</div> : !result?.items.length ? <div className="chart-detail-state">当前筛选下没有对应记录</div> : <table className="chart-detail-table">
          <thead><tr><th>入仓日期</th><th>售后类型</th><th>商品型号</th><th>订单号</th><th>SN码</th><th>平台</th><th>退货类型（客服）</th><th>退货原因</th><th>实际备注</th><th>SKU</th><th>客户退因</th></tr></thead>
          <tbody>{result.items.map((row) => <tr key={row.id}><td>{row.date}</td><td>{row.afterSalesType}</td><td><strong>{row.productModel || row.product}</strong></td><td className="mono">{row.orderNo}</td><td className="mono"><ImprovementSn row={row} /></td><td>{row.platform}</td><td><CategoryBadge value={row.returnCategory} /></td><td>{row.returnReason || '-'}</td><td className="long-copy">{row.actualIssue || '-'}</td><td>{row.sku ? displaySubModelName(row.sku) : '-'}</td><td className="customer-copy">{row.customerReason || '-'}</td></tr>)}</tbody>
        </table>}
      </div>
      <footer className="chart-detail-footer">
        <span>第 {result?.page ?? page} / {result?.totalPages ?? 1} 页，每页 20 条</span>
        <div><button disabled={loading || page <= 1} onClick={() => setPage((value) => value - 1)}>上一页</button><button disabled={loading || page >= (result?.totalPages ?? 1)} onClick={() => setPage((value) => value + 1)}>下一页</button></div>
      </footer>
    </section>
  </div>;
}

function SnRiskDashboard({ backendOnline }: { backendOnline: boolean }) {
  const { products: PRODUCTS } = useContext(ProductCatalogContext);
  const [dashboard, setDashboard] = useState<SnRiskAnalysisDto | null>(null);
  const [selectedWeeks, setSelectedWeeks] = useState<string[]>([]);
  const [selectedProducts, setSelectedProducts] = useState<string[]>([
    ...PRODUCTS,
  ]);
  const [selectedCategories, setSelectedCategories] = useState<string[]>([
    '质量',
    '软件',
  ]);
  const [riskLevel, setRiskLevel] = useState('全部风险');
  const [keyword, setKeyword] = useState('');
  const [expandedProducts, setExpandedProducts] = useState<string[]>([]);
  const [expandedBatches, setExpandedBatches] = useState<string[]>([]);
  const [detailQuery, setDetailQuery] = useState<ChartDetailQuery | null>(null);
  const [loading, setLoading] = useState(true);

  const weeksKey = selectedWeeks.join(',');
  const productsKey = selectedProducts.join(',');
  const categoriesKey = selectedCategories.join(',');

  useEffect(() => {
    if (!backendOnline) return;
    let active = true;
    setLoading(true);
    getSnRiskAnalysis({
      weeks: weeksKey || undefined,
      products: productsKey || undefined,
      returnCategories: categoriesKey || undefined,
    })
      .then((result) => {
        if (!active) return;
        setDashboard(result);
        setSelectedWeeks((current) =>
          current.length ? current : result.availableWeeks,
        );
        setExpandedProducts((current) =>
          current.length
            ? current
            : result.products.slice(0, 2).map((item) => item.product),
        );
        setExpandedBatches((current) =>
          current.length
            ? current
            : result.products
                .slice(0, 2)
                .flatMap((item) =>
                  item.batches
                    .slice(0, 2)
                    .map(
                      (batch) =>
                        `${item.product}\u0000${batch.productionBatch}`,
                    ),
                ),
        );
      })
      .catch(() => {
        if (active) setDashboard(null);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [backendOnline, categoriesKey, productsKey, weeksKey]);

  const availableWeeks = dashboard?.availableWeeks ?? [];
  const visibleProducts = (dashboard?.products ?? [])
    .map((productItem) => ({
      ...productItem,
      batches: productItem.batches
        .map((batch) => ({
          ...batch,
          issues: batch.issues.filter((issue) => {
            const text =
              `${productItem.product} ${batch.productionBatch} ${batch.snPrefixes.join(' ')} ${issue.issue} ${issue.category} ${issue.representativeSns.join(' ')}`.toLocaleLowerCase();
            return !keyword.trim() || text.includes(keyword.trim().toLocaleLowerCase());
          }),
        }))
        .filter(
          (batch) =>
            (riskLevel === '全部风险' || batch.riskLevel === riskLevel) &&
            (!keyword.trim() || batch.issues.length > 0),
        ),
    }))
    .filter((productItem) => productItem.batches.length > 0);
  const visibleBatches = visibleProducts.flatMap((item) => item.batches);
  const visibleRecords = visibleBatches.reduce(
    (sum, batch) => sum + batch.records,
    0,
  );

  const toggleProduct = (product: string) => {
    setExpandedProducts((current) =>
      current.includes(product)
        ? current.filter((item) => item !== product)
        : [...current, product],
    );
  };
  const toggleBatch = (product: string, productionBatch: string) => {
    const key = `${product}\u0000${productionBatch}`;
    setExpandedBatches((current) =>
      current.includes(key)
        ? current.filter((item) => item !== key)
        : [...current, key],
    );
  };
  const openBatchDetail = (
    product: string,
    productionBatch: string,
    issue?: string,
    category?: string,
  ) => {
    setDetailQuery({
      title: `${product} · ${productionBatch}${issue ? ` · ${issue}` : ''}`,
      context: issue
        ? '高危SN · 产品 / 生产批次 / 问题下钻'
        : '高危SN · 生产批次全部质量与软件记录',
      weeks: selectedWeeks,
      product,
      productionBatch,
      actualIssue: issue,
      returnCategory: category,
      afterSalesType: '全部',
    });
  };

  return <>
    <div className="filter-bar sn-risk-filter">
      <div className="filter-copy"><Fingerprint size={18} /><div><strong>高危SN分析</strong><span>产品 → 生产批次 → 问题，逐层定位风险集中位置</span></div></div>
      {availableWeeks.length > 0 && <MultiSelect values={selectedWeeks.length ? selectedWeeks : availableWeeks} onChange={setSelectedWeeks} options={availableWeeks.map((value) => ({ value, label: `${value.slice(0, 4)} · ${formatWeek(value)} · ${formatIsoWeekRange(value)}` }))} unit="周" selectAllLabel="选择全部周次" retainOneLabel="仅保留最新周" retainValue={availableWeeks.at(-1)} />}
      <MultiSelect values={selectedProducts} onChange={setSelectedProducts} options={PRODUCTS.map((value) => ({ value, label: value }))} unit="个产品" selectAllLabel="选择全部产品" retainOneLabel="仅保留一个产品" retainValue={PRODUCTS[0]} />
      <MultiSelect values={selectedCategories} onChange={setSelectedCategories} options={['质量', '软件'].map((value) => ({ value, label: value }))} unit="类问题" selectAllLabel="选择质量与软件" retainOneLabel="仅保留质量问题" retainValue="质量" />
      <Select value={riskLevel} onChange={setRiskLevel} options={['全部风险', '高危', '关注', '观察'].map((value) => ({ value, label: value }))} />
    </div>
    <div className="sn-risk-rule-strip">
      <div><ShieldCheck size={18} /><span><strong>SN解析口径</strong>{dashboard?.scope.batchRule ?? 'SN 第5-6位为生产年份，第7-8位为生产周'}；前四位只作为SN前缀展示，不参与批次判断。</span></div>
      <div><Activity size={18} /><span><strong>问题批次集中率</strong>{dashboard?.scope.concentrationRule ?? '该问题在此生产批次的条数 ÷ 当前筛选范围内该产品该问题总条数；越高说明该问题越集中发生在此批次。例如共14条，其中9条来自本批次，集中率为64.29%'}。</span></div>
    </div>
    <div className="kpi-grid sn-risk-kpis">
      <KpiCard label="涉及产品" value={dashboard?.totals.products ?? 0} sub="当前筛选中有有效SN的产品" tone="blue" icon={Boxes} />
      <KpiCard label="高危SN组" value={dashboard?.totals.highRiskGroups ?? 0} sub="按产品与生产批次分组" tone={(dashboard?.totals.highRiskGroups ?? 0) > 0 ? 'red' : 'orange'} icon={CircleAlert} />
      <KpiCard label="有效SN" value={dashboard?.totals.uniqueSns ?? 0} sub={`${dashboard?.totals.records ?? 0} 条质量/软件退换记录`} tone="cyan" icon={Fingerprint} />
      <KpiCard label="生产批次" value={dashboard?.totals.productionBatches ?? 0} sub={`无法解析 ${dashboard?.totals.unparsedSns ?? 0} 条`} tone="purple" icon={Activity} />
    </div>
    <section className="section-block">
      <SectionTitle title="产品 / 生产批次 / 问题分组" subtitle="排序：风险等级优先，同等级按生产批次从新到旧；批次内问题按条数从多到少" action={<div className="sn-risk-search"><Search size={15} /><input value={keyword} onChange={(event) => setKeyword(event.target.value)} placeholder="搜索产品、批次、问题或SN" />{keyword && <button onClick={() => setKeyword('')}><X size={14} /></button>}</div>} />
      <div className="sn-risk-summary-line"><strong>{visibleProducts.length}</strong><span>个产品</span><strong>{visibleBatches.length}</strong><span>个批次</span><strong>{visibleRecords}</strong><span>条记录</span></div>
      {loading ? <div className="top-issue-loading">正在分析SN风险批次分布…</div> : !visibleProducts.length ? <div className="sn-risk-empty"><Fingerprint size={30} /><strong>当前筛选下没有可展示的SN风险分组</strong><span>可放宽周次、产品或风险等级筛选后再查看</span></div> : <div className="sn-risk-products">
        {visibleProducts.map((productItem) => {
          const productExpanded = expandedProducts.includes(productItem.product);
          return <article className="sn-product-group" key={productItem.product}>
            <button className="sn-product-head" onClick={() => toggleProduct(productItem.product)}>
              <div className="sn-product-cube">{productItem.product}</div>
              <div><span>PRODUCT GROUP</span><h3>{productItem.product}</h3><p>{productItem.productionBatches} 个生产批次 · {productItem.uniqueSns} 个SN · {productItem.records} 条问题记录</p></div>
              <div className="sn-product-risk"><strong>{productItem.highRiskGroups}</strong><span>高危组</span></div>
              <ChevronDown size={19} className={productExpanded ? 'expanded' : ''} />
            </button>
            {productExpanded && <div className="sn-batch-list">
              {productItem.batches.map((batch) => {
                const batchKey = `${productItem.product}\u0000${batch.productionBatch}`;
                const batchExpanded = expandedBatches.includes(batchKey);
                return <section className={`sn-batch-group risk-${batch.riskLevel}`} key={batch.productionBatch}>
                  <header className="sn-batch-head">
                    <button onClick={() => toggleBatch(productItem.product, batch.productionBatch)}>
                      <ChevronRight size={17} className={batchExpanded ? 'expanded' : ''} />
                      <div className="sn-batch-name"><span>生产批次</span><strong>{batch.productionBatch}</strong><small>SN前缀 {batch.snPrefixes.join(' / ') || '—'}</small>{batch.primaryIssue && <em>最多问题：{batch.primaryIssue.issue} · {batch.primaryIssue.count} 条 · 其中 {percent(batch.primaryIssue.concentration)} 集中在此批次</em>}</div>
                    </button>
                    <div className="sn-batch-metrics">
                      <div><span>记录</span><strong>{batch.records}</strong></div>
                      <div><span>SN数</span><strong>{batch.uniqueSns}</strong></div>
                      <div><span>产品批次占比</span><strong>{percent(batch.batchShare)}</strong></div>
                      <span className={`sn-risk-badge risk-${batch.riskLevel}`}>{batch.riskLevel}</span>
                      <button className="sn-detail-button" onClick={() => openBatchDetail(productItem.product, batch.productionBatch)}>查看批次明细<ChevronRight size={14} /></button>
                    </div>
                  </header>
                  {batchExpanded && <div className="sn-issue-table">
                    <div className="sn-issue-row sn-issue-columns"><span>问题</span><span>问题类型</span><span>问题条数</span><span>对应SN</span><span>批次内占比</span><span title="该问题在此批次条数 ÷ 当前筛选范围内该产品该问题总条数">问题批次集中率</span><span>代表SN</span><span /></div>
                    {batch.issues.map((issue) => <button className="sn-issue-row" key={`${issue.category}-${issue.issue}`} onClick={() => openBatchDetail(productItem.product, batch.productionBatch, issue.issue, issue.category)}>
                      <strong>{issue.issue}</strong>
                      <span><CategoryBadge value={issue.category} /></span>
                      <span className="mono">{issue.count}</span>
                      <span className="mono">{issue.uniqueSns}</span>
                      <span>{percent(issue.shareOfBatch)}</span>
                      <span><i className="sn-concentration-bar"><b style={{ width: `${Math.min(100, issue.concentration * 100)}%` }} /></i><em>{percent(issue.concentration)}</em></span>
                      <span className="sn-examples">{issue.representativeSns.join(' / ')}</span>
                      <ChevronRight size={16} />
                    </button>)}
                  </div>}
                </section>;
              })}
            </div>}
          </article>;
        })}
      </div>}
    </section>
    {detailQuery && <ChartDetailModal query={detailQuery} onClose={() => setDetailQuery(null)} />}
  </>;
}

function MonthlyDashboard({ records, sales, issues, backendOnline }: { records: AfterSalesRecordDto[]; sales: WeeklySales; issues: TopIssue[]; backendOnline: boolean }) {
  const { products: PRODUCTS, subModels } = useContext(ProductCatalogContext);
  const [month, setMonth] = useState(() => latestCompletedMonth());
  const [selectedProducts, setSelectedProducts] = useState<string[]>([...PRODUCTS]);
  const [sku, setSku] = useState('');
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [platform, setPlatform] = useState('全部平台');
  const [dashboard, setDashboard] = useState<MonthlyDashboardDto | null>(null);
  const [detailQuery, setDetailQuery] = useState<ChartDetailQuery | null>(null);

  useEffect(() => {
    if (!backendOnline) { setDashboard(null); return; }
    let active = true;
    setDashboard(null);
    setLoading(true);
    setLoadError('');
    getMonthlyDashboard({
      month,
      sku: sku || undefined,
      products: selectedProducts.join(','),
      platform: platform === '全部平台' ? undefined : platform,
    })
      .then((result) => {
        if (active) setDashboard(result);
      })
      .catch(() => {
        if (active) { setDashboard(null); setLoadError('月度数据读取失败，请重试或检查服务状态'); }
      }).finally(() => { if (active) setLoading(false); });
    return () => {
      active = false;
    };
  }, [backendOnline, month, platform, selectedProducts, sku]);

  const trend = dashboard
    ? dashboard.trend.map((item) => ({
        month: `${Number(item.month.slice(-2))}月`,
        qualityReturnExchanges: item.qualityReturnExchanges,
        sales: item.sales,
        品质退换率:
          item.qualityReturnExchangeRate == null
            ? null
            : Number((item.qualityReturnExchangeRate * 100).toFixed(2)),
      }))
    : [];

  const monthReturnExchanges =
    dashboard?.totals.qualityReturnExchanges ??
    0;
  const monthSales = dashboard?.totals.sales ?? null;
  const monthRate =
    dashboard?.totals.qualityReturnExchangeRate ??
    safeRate(monthReturnExchanges, monthSales);
  const rateChange = dashboard
    ? compareRate(
        dashboard.totals.qualityReturnExchangeRate,
        dashboard.previous.qualityReturnExchangeRate,
      )
    : null;
  const monthOptions = Array.from(
    new Set([
      month,
      ...(dashboard?.availableMonths ??
        records.map((row: AfterSalesRecordDto) => row.month).filter(Boolean)),
    ]),
  ).sort((left: string, right: string) => right.localeCompare(left));
  const productSummaries = dashboard?.products ?? [];
  const range = monthDateRange(month);
  const openPieDetail = (selectedProduct: string, category: string) => {
    setDetailQuery({
      title: `${selectedProduct} · ${category}退换明细`,
      context: `${Number(month.slice(-2))}月 · 点击月度饼图扇区`,
      product: selectedProduct,
      platform: platform === '全部平台' ? undefined : platform,
      returnCategory: category,
      afterSalesTypes: ['退货', '换货'],
      sku: sku || undefined,
      ...range,
    });
  };
  const openIssueDetail = (category: string, issue: string) => {
    setDetailQuery({
      title: `${issue} · 月度问题明细`,
      context: `${Number(month.slice(-2))}月 · ${category}问题`,
      products: selectedProducts,
      platform: platform === '全部平台' ? undefined : platform,
      returnCategory: category,
      actualIssue: issue,
      afterSalesTypes: ['退货', '换货'],
      sku: sku || undefined,
      ...range,
    });
  };
  const openTopIssueNode = (selectedProduct: string, issue: string, nodeWeek: string) => {
    setDetailQuery({
      title: `${selectedProduct} · ${issue} · 用户原声`,
      context: `${Number(month.slice(-2))}月 · ${formatWeek(nodeWeek)} · TOP 问题趋势节点`,
      weeks: [nodeWeek],
      ...monthDateRange(month),
      product: selectedProduct,
      platform: platform === '全部平台' ? undefined : platform,
      actualIssue: issue,
      afterSalesTypes: ['退货', '换货'],
      returnCategories: ['质量', '软件'],
      sku: sku || undefined,
    });
  };
  const openTopIssueSummary = (selectedProduct: string, issue: string) => {
    setDetailQuery({
      title: `${selectedProduct} · ${issue} · 用户原声`,
      context: `${Number(month.slice(-2))}月 · TOP 问题清单快捷入口`,
      product: selectedProduct,
      platform: platform === '全部平台' ? undefined : platform,
      actualIssue: issue,
      afterSalesTypes: ['退货', '换货'],
      returnCategories: ['质量', '软件'],
      sku: sku || undefined,
      ...range,
    });
  };
  return <>
    {loadError && <div role="alert">{loadError}</div>}
    {dashboard?.trackingNote && <p role="status">{dashboard.trackingNote}</p>}
    <div className="filter-bar"><div className="filter-copy"><LineChartIcon size={18} /><div><strong>月度筛选</strong><span>售后按入仓日期；销量按周销量与当月重叠天数/7分摊估算</span></div></div><Select value={month} onChange={setMonth} options={monthOptions.map((value) => ({ value, label: `${value.slice(0, 4)}年${Number(value.slice(-2))}月` }))} /><MultiSelect values={selectedProducts} onChange={setSelectedProducts} options={PRODUCTS.map((value) => ({ value, label: value }))} unit="个产品" selectAllLabel="选择全部产品" retainOneLabel="仅保留 GPA6" retainValue="GPA6" /><Select value={platform} onChange={setPlatform} options={['全部平台', '京东', '抖音', '天猫'].map((value) => ({ value, label: value }))} /><Select value={sku} onChange={setSku} options={[{ value: '', label: '全部款式（标准款及联名款）' }, ...[...new Set(selectedProducts.flatMap((product) => subModels[product] ?? []))].map((value) => ({ value, label: subModelOptionLabel(value) }))]} /></div>
    <div className="kpi-grid compact"><KpiCard label="月度品质退换量" value={loading || !dashboard ? '--' : monthReturnExchanges} sub={`${Number(month.slice(-2))}月累计`} tone="blue" icon={ShieldCheck} /><KpiCard label="月度估算销量" value={monthSales ?? '--'} sub={dashboard?.salesSource.message ?? '正在读取当前平台销量'} tone="cyan" icon={Boxes} /><KpiCard label="月度品质退换率" value={percent(monthRate)} sub={monthRate == null ? dashboard?.salesSource.message ?? '暂无同平台销量' : rateChange == null ? '合计品质退换量 ÷ 同平台合计销量' : `${rateChange > 0 ? '↑' : '↓'} ${Math.abs(rateChange * 100).toFixed(1)}% 较上月`} tone={monthRate != null && isHighFrequency(monthRate) ? 'red' : 'orange'} icon={Gauge} /><KpiCard label="纳入产品" value={dashboard?.activeProducts?.length ?? '--'} sub={dashboard?.trackingNote || dashboard?.activeProducts?.join(' / ') || '正在读取有效追踪范围'} tone="purple" icon={PackageSearch} /></div>
    <section className="section-block"><SectionTitle title="近 6 个月品质退换率趋势" subtitle="品质退换率 = 当前款式质量退换量 ÷ 按重叠天数分摊估算的同期销量；缺失或异常分母留白断开" /><article className="chart-card trend-card"><ResponsiveContainer width="100%" height={360}><AreaChart data={trend}><defs><linearGradient id="trendRateFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#4f7cff" stopOpacity={0.34} /><stop offset="100%" stopColor="#4f7cff" stopOpacity={0.02} /></linearGradient></defs><CartesianGrid stroke="#2b3b56" strokeDasharray="4 4" /><XAxis dataKey="month" stroke="#71839f" tick={chartAxisTick} /><YAxis stroke="#71839f" tick={chartAxisTick} tickFormatter={(value) => `${Number(value).toFixed(2)}%`} /><Tooltip contentStyle={darkTooltipStyle} itemStyle={darkTooltipItemStyle} labelStyle={darkTooltipLabelStyle} cursor={chartCursorStyle} formatter={(value, _name, payload) => [`${Number(value).toFixed(2)}%（品质退换 ${payload.payload?.qualityReturnExchanges ?? 0} 件 ÷ 销量 ${payload.payload?.sales ?? 0} 件）`, '品质退换率']} /><Legend wrapperStyle={darkLegendStyle} /><Area type="monotone" dataKey="品质退换率" name="品质退换率" stroke="#4f7cff" fill="url(#trendRateFill)" strokeWidth={3} dot={{ r: 4 }} connectNulls={false} /></AreaChart></ResponsiveContainer></article></section>
    <section className="section-block"><SectionTitle title={`${Number(month.slice(-2))}月产品退换分布`} subtitle="点击扇区查看原表明细" /><div className="pie-matrix">{productSummaries.map((item) => <article className="chart-card pie-card" key={item.product}><div className="chart-link chart-link-static">{item.product}</div><div className="mini-total"><strong>{item.distribution.reduce((sum, row) => sum + row.value, 0)}</strong><span>退换量</span></div><ResponsiveContainer width="100%" height={180}><PieChart><Pie data={item.distribution} innerRadius={48} outerRadius={72} paddingAngle={2} dataKey="value" onClick={(entry) => openPieDetail(item.product, entry.name)}>{item.distribution.map((entry) => <Cell key={entry.name} fill={categoryColors[entry.name] ?? '#71809b'} className="clickable-slice" />)}</Pie><Tooltip contentStyle={darkTooltipStyle} itemStyle={darkTooltipItemStyle} labelStyle={darkTooltipLabelStyle} cursor={chartCursorStyle} /></PieChart></ResponsiveContainer><div className="mini-legend">{item.distribution.slice(0, 4).map((entry) => <span key={entry.name}><i style={{ background: categoryColors[entry.name] }} />{entry.name}</span>)}</div></article>)}</div></section>
    <section className="section-block"><SectionTitle title="月度退换问题率对比" subtitle="当前筛选款式的问题退换条数 ÷ 同期分摊估算销量；标准款和联名款均可查看" /><div className="chart-split"><IssueBar title="品质退换问题率 TOP10" data={dashboard?.qualityIssues ?? []} sales={monthSales} color="#4f7cff" onSelect={(issue) => openIssueDetail('质量', issue)} /><IssueBar title="软件退换问题率 TOP10" data={dashboard?.softwareIssues ?? []} sales={monthSales} color="#28c8b7" onSelect={(issue) => openIssueDetail('软件', issue)} /></div></section>
    <DashboardTopIssueTrends
      mode="month"
      sku={sku || undefined}
      month={month}
      products={selectedProducts}
      platform={platform === '全部平台' ? undefined : platform}
      backendOnline={backendOnline}
      onNodeClick={openTopIssueNode}
      onIssueClick={openTopIssueSummary}
    />
    <MonthlyImprovementOverview month={month} products={selectedProducts} issues={issues} />
    {detailQuery && <ChartDetailModal query={detailQuery} onClose={() => setDetailQuery(null)} />}
  </>;
}


function ProductAnalysis({
  records,
  product,
  setProduct,
  sales,
  week,
  weekOptions,
  context,
  navigate,
  backendOnline,
}: {
  records: AfterSalesRecordDto[];
  product: string;
  setProduct: (value: string) => void;
  sales: WeeklySales;
  week: string;
  weekOptions: string[];
  context: ProductAnalysisContext;
  navigate: NavigateToPage;
  backendOnline: boolean;
}) {
  const { products: PRODUCTS } = useContext(ProductCatalogContext);
  const [dashboard, setDashboard] = useState<ProductAnalysisDto | null>(null);
  const [selectedTrendWeek, setSelectedTrendWeek] = useState(week);
  const [selectedWeeks, setSelectedWeeks] = useState<string[]>([]);
  const [analysisPlatform, setAnalysisPlatform] = useState('全部平台');
  const [selectedIssueNames, setSelectedIssueNames] = useState<string[]>([]);
  const [detailQuery, setDetailQuery] = useState<ChartDetailQuery | null>(null);
  const initializedAnalysisScopeRef = useRef('');
  const [productNodePicker, setProductNodePicker] = useState<{
    week: string;
    items: Array<{
      issue: string;
      count: number;
      sales: number | null;
      rate: number;
      color: string;
    }>;
  } | null>(null);
  const orderedWeekOptions = useMemo(
    () => [...new Set(weekOptions)].sort(),
    [weekOptions],
  );
  const orderedWeekOptionsKey = orderedWeekOptions.join(',');
  const effectiveWeeks = selectedWeeks.length
    ? [...selectedWeeks].sort()
    : orderedWeekOptions.length
      ? orderedWeekOptions.slice(-8)
      : [week];
  const selectedWeeksKey = effectiveWeeks.join(',');
  const selectedPlatform =
    analysisPlatform === '全部平台' ? undefined : analysisPlatform;
  const anchorWeek = effectiveWeeks.at(-1) ?? week;
  const analysisScopeKey = [
    product,
    selectedWeeksKey,
    analysisPlatform,
  ].join('|');

  useEffect(() => {
    if (!orderedWeekOptions.length) return;
    setSelectedWeeks((current) => {
      const validWeeks = current
        .filter((item) => orderedWeekOptions.includes(item))
        .sort();
      return validWeeks.length ? validWeeks : orderedWeekOptions.slice(-8);
    });
  }, [orderedWeekOptionsKey]);

  useEffect(() => {
    if (!backendOnline) return;
    let active = true;
    getProductAnalysis({
      product,
      week: anchorWeek,
      weeks: selectedWeeksKey,
      platform: selectedPlatform,
      })
      .then((result) => {
        if (active) {
          const scopeChanged =
            initializedAnalysisScopeRef.current !== analysisScopeKey;
          initializedAnalysisScopeRef.current = analysisScopeKey;
          setDashboard(result);
          setSelectedIssueNames((current) => {
            if (scopeChanged) return result.defaultIssueNames;
            if (current.length === 0) return current;
            const available = new Set(result.issueNames);
            const validSelection = current.filter((name) =>
              available.has(name),
            );
            return validSelection.length
              ? validSelection
              : result.defaultIssueNames;
          });
          setSelectedTrendWeek((current) =>
            scopeChanged ||
            !result.problemTrend.some((item) => item.week === current)
              ? result.week
              : current,
          );
        }
      })
      .catch(() => {
        if (active) setDashboard(null);
      });
    return () => {
      active = false;
    };
  }, [
    anchorWeek,
    analysisPlatform,
    analysisScopeKey,
    backendOnline,
    product,
    selectedPlatform,
    selectedWeeksKey,
  ]);

  const productRows = records.filter(
    (row) =>
      row.product === product &&
      (!selectedPlatform || row.platform === selectedPlatform) &&
      effectiveWeeks.includes(row.week),
  );
  const productProblemRows = productRows.filter(
    (row) =>
      isReturnExchangeRecord(row) &&
      (row.returnCategory === '质量' || row.returnCategory === '软件') &&
      isStandardAfterSalesRecord(row) &&
      Boolean(row.actualIssue),
  );
  const fallbackIssueTotals = groupCount(
    productProblemRows,
    (row) => row.actualIssue,
  );
  const fallbackIssueNames = fallbackIssueTotals
    .sort(
      (left, right) =>
        right.value - left.value ||
        left.name.localeCompare(right.name, 'zh-CN'),
    )
    .map((item) => item.name);
  const fallbackWeeks = Array.from(
    new Set(productRows.map((row) => row.week)),
  ).sort();
  const fallbackTrend = fallbackWeeks.map((targetWeek) => {
    const rows = productProblemRows.filter((row) => row.week === targetWeek);
    return fallbackIssueNames.reduce<Record<string, string | number>>(
      (acc, issueName) => ({ ...acc, [issueName]: rows.filter((row) => row.actualIssue === issueName).length }),
      { week: targetWeek },
    );
  });
  const availableIssueNames = dashboard?.issueNames ?? fallbackIssueNames;
  const defaultIssueNames =
    dashboard?.defaultIssueNames ??
    fallbackIssueNames.slice(0, 8);
  const lineNames = selectedIssueNames.length ? selectedIssueNames : defaultIssueNames;
  const rawTrend = dashboard?.problemTrend ?? fallbackTrend;
  const trend = rawTrend.map((item) => {
    const targetWeek = String(item.week);
    const weeklySales = dashboard
      ? dashboard.salesByWeek[targetWeek] ?? null
      : selectedPlatform === '京东'
        ? sales[targetWeek]?.[product] ?? null
        : null;
    return availableIssueNames.reduce<Record<string, string | number>>(
      (row, issueName) => {
        const count = Number(item[issueName] ?? 0);
        row[`${issueName}__count`] = count;
        row[`${issueName}__sales`] = weeklySales ?? '';
        row[issueName] =
          weeklySales != null && weeklySales > 0
            ? Number(((count / weeklySales) * 100).toFixed(4))
            : '';
        return row;
      },
      {
        week: targetWeek,
        weekLabel: formatWeek(targetWeek),
      },
    );
  });
  const issueTotalMap = new Map(
    availableIssueNames.map((name) => [
      name,
      rawTrend.reduce(
        (sum, item) => sum + Number(item[name] ?? 0),
        0,
      ),
    ]),
  );
  const issueOptions = availableIssueNames
    .map((name) => ({
      value: name,
      count: issueTotalMap.get(name) ?? 0,
    }))
    .sort(
      (left, right) =>
        right.count - left.count ||
        left.value.localeCompare(right.value, 'zh-CN'),
    )
    .map(({ value, count }) => ({
      value,
      label: `${value} · 周期累计 ${count}`,
    }));
  const orderedLineNames = [...lineNames].sort((left, right) => {
    const leftCount = issueTotalMap.get(left) ?? 0;
    const rightCount = issueTotalMap.get(right) ?? 0;
    return (
      rightCount - leftCount || left.localeCompare(right, 'zh-CN')
    );
  });
  const fallbackSalesValues = fallbackWeeks.map(
    (targetWeek) => sales[targetWeek]?.[product],
  );
  const fallbackSales = fallbackSalesValues.length &&
    !fallbackSalesValues.some((value) => value == null)
    ? fallbackSalesValues.reduce<number>(
        (sum, value) => sum + Number(value),
        0,
      )
    : null;
  const fallbackReturnRows = productRows.filter(
    (row) => row.afterSalesType === '退货',
  );
  const currentFeedbacks = dashboard?.totals.feedbacks ?? productRows.length;
  const currentTotalReturns =
    dashboard?.totals.returns ?? fallbackReturnRows.length;
  const currentQualityReturnExchanges =
    dashboard?.totals.qualityReturnExchanges ??
    productRows.filter(
      (row) =>
        (row.afterSalesType === '退货' || row.afterSalesType === '换货') &&
        row.returnCategory === '质量' &&
        isStandardAfterSalesRecord(row),
    ).length;
  const currentSoftwareReturnExchanges =
    dashboard?.totals.softwareReturnExchanges ??
    productRows.filter(
      (row) =>
        (row.afterSalesType === '退货' || row.afterSalesType === '换货') &&
        row.returnCategory === '软件' &&
        isStandardAfterSalesRecord(row),
    ).length;
  const currentIssueReturnExchanges =
    dashboard?.totals.issueReturnExchanges ??
    currentQualityReturnExchanges + currentSoftwareReturnExchanges;
  const currentSales = dashboard
    ? dashboard.totals.sales
    : selectedPlatform === '京东'
      ? fallbackSales
      : null;
  const currentRate =
    dashboard?.totals.issueReturnExchangeRate ??
    safeRate(currentIssueReturnExchanges, currentSales);
  const rateChange = dashboard
    ? compareRate(
        dashboard.totals.issueReturnExchangeRate,
        dashboard.previous.issueReturnExchangeRate,
      )
    : null;
  const returnDistribution = dashboard?.returnDistribution ?? groupCount(productRows.filter(isReturnExchangeRecord), (row) => row.returnCategory);
  const scopeWeeks = dashboard?.scope.weeks ?? fallbackWeeks;
  const periodLabel = scopeWeeks.length > 1
    ? `${formatWeek(scopeWeeks[0])}–${formatWeek(scopeWeeks.at(-1) as string)}`
    : formatWeek(scopeWeeks[0] ?? anchorWeek);
  const returnSourceLabel =
    context.source === 'month' ? '月度仪表盘' : '周度仪表盘';

  const openProductNodeDetail = (issue: string, nodeWeek: string) => {
    setSelectedTrendWeek(nodeWeek);
    setProductNodePicker(null);
    setDetailQuery({
      title: `${product} · ${issue} · 用户原声`,
      context: `${formatWeek(nodeWeek)} · 产品专项分析趋势节点`,
      weeks: [nodeWeek],
      product,
      platform: selectedPlatform,
      actualIssue: issue,
      afterSalesTypes: ['退货', '换货'],
      returnCategories: ['质量', '软件'],
    });
  };
  const selectProductTrendNode = (issue: string, nodeWeek: string) => {
    const targetRow = trend.find((item) => item.week === nodeWeek);
    const clickedRate = Number(targetRow?.[issue]);
    const clickedCount = Number(targetRow?.[`${issue}__count`] ?? 0);
    if (!targetRow || !Number.isFinite(clickedRate) || clickedCount <= 0) {
      return;
    }
    const overlappingItems = orderedLineNames
      .map((candidate) => {
        const count = Number(targetRow[`${candidate}__count`] ?? 0);
        const salesValue = targetRow[`${candidate}__sales`];
        const rate = Number(targetRow[candidate]);
        const colorIndex = Math.max(
          0,
          availableIssueNames.indexOf(candidate),
        );
        return count > 0 &&
          Number.isFinite(rate) &&
          Math.abs(rate - clickedRate) < 1e-10
          ? {
              issue: candidate,
              count,
              sales:
                salesValue === '' || salesValue == null
                  ? null
                  : Number(salesValue),
              rate: rate / 100,
              color: colors[colorIndex % colors.length],
            }
          : null;
      })
      .filter(
        (
          candidate,
        ): candidate is {
          issue: string;
          count: number;
          sales: number | null;
          rate: number;
          color: string;
        } => candidate != null,
      )
      .sort((left, right) => right.count - left.count);
    if (overlappingItems.length > 1) {
      setProductNodePicker({
        week: nodeWeek,
        items: overlappingItems,
      });
      return;
    }
    openProductNodeDetail(issue, nodeWeek);
  };
  const returnTrend = dashboard?.returnTrend.map((item) => ({
    ...item,
    week: formatWeek(item.week),
    品质: item.quality,
    软件: item.software,
    其他: item.other,
  })) ?? [];
  return <>
    <div className="filter-bar product-analysis-filter filter-controls-only">
      <WeekRangeFilter weeks={effectiveWeeks} setWeeks={setSelectedWeeks} weekOptions={orderedWeekOptions} />
      <Select value={analysisPlatform} onChange={setAnalysisPlatform} options={['全部平台', '京东', '抖音', '天猫'].map((value) => ({ value, label: value }))} />
    </div>
    <div className="product-context-bar">
      <div><span>当前分析口径</span><strong>专项分析 · {periodLabel}{selectedPlatform ? ` · ${selectedPlatform}` : ' · 全部平台'}</strong></div>
      {context.source !== 'direct' && <button onClick={() => navigate(context.source === 'month' ? 'month' : 'week')}><ChevronLeft size={15} />返回{returnSourceLabel}</button>}
    </div>
    <div className="product-hero"><div><span className="eyebrow">PRODUCT QUALITY PROFILE</span><div className="product-title-row"><h2>{product}</h2><Select value={product} onChange={setProduct} options={PRODUCTS.map((value) => ({ value, label: value }))} /></div><p>{periodLabel} · 同一筛选周期内查看产品整体表现、具体问题和用户原声</p></div><div className="hero-metrics"><div><span>售后反馈量</span><strong>{currentFeedbacks}</strong></div><div><span>总退货量</span><strong>{currentTotalReturns}</strong></div><div><span>质量 / 软件退换</span><strong>{currentIssueReturnExchanges}</strong></div><div><span>周期销量</span><strong>{currentSales ?? '—'}</strong></div><div><span>问题退换率</span><strong>{percent(currentRate)}</strong></div><div><span>较前周期</span><strong>{rateChange == null ? '无可比基数' : `${rateChange > 0 ? '↑' : '↓'}${Math.abs(rateChange * 100).toFixed(1)}%`}</strong></div></div></div>
    <section className="section-block"><div className="section-title trend-section-title"><div><h2>质量 / 软件退换问题率周趋势</h2><p>统计底表中“退货或换货 + 质量/软件”；点击数量大于 0 的曲线节点可查看该问题底表明细</p></div>{availableIssueNames.length > 0 && <MultiSelect values={orderedLineNames} onChange={setSelectedIssueNames} options={issueOptions} unit="个问题" selectAllLabel="选择全部问题" retainOneLabel="仅保留 TOP1" retainValue={issueOptions[0]?.value ?? defaultIssueNames[0]} searchable searchPlaceholder="输入部分问题名称检索" />}</div><article className="chart-card trend-card"><ResponsiveContainer width="100%" height={380}><LineChart data={trend}><CartesianGrid stroke="#2b3b56" strokeDasharray="4 4" /><XAxis dataKey="weekLabel" stroke="#71839f" tick={chartAxisTick} /><YAxis stroke="#71839f" tick={chartAxisTick} tickFormatter={(value) => `${Number(value).toFixed(2)}%`} /><Tooltip contentStyle={darkTooltipStyle} itemStyle={darkTooltipItemStyle} labelStyle={darkTooltipLabelStyle} cursor={chartCursorStyle} itemSorter={(item) => { const issueName = String(item.name); return -Number(item.payload?.[`${issueName}__count`] ?? 0); }} formatter={(value, name, payload) => { const issueName = String(name); const count = Number(payload.payload?.[`${issueName}__count`] ?? 0); const nodeSales = payload.payload?.[`${issueName}__sales`]; return [`${Number(value).toFixed(2)}%（问题退换 ${count} 件 ÷ 销量 ${nodeSales} 件）`, issueName]; }} /><Legend wrapperStyle={darkLegendStyle} />{orderedLineNames.map((name) => { const colorIndex = Math.max(0, availableIssueNames.indexOf(name)); const color = colors[colorIndex % colors.length]; return <Line key={name} type="monotone" dataKey={name} stroke={color} strokeWidth={3} activeDot={false} connectNulls isAnimationActive={false} dot={(props) => { const cx = Number(props.cx); const cy = Number(props.cy); const nodeWeek = String(props.payload?.week ?? ''); const count = Number(props.payload?.[`${name}__count`] ?? 0); if (!Number.isFinite(cx) || !Number.isFinite(cy) || !nodeWeek) return <g />; if (count <= 0) return <circle cx={cx} cy={cy} r={4} fill="#0f1b2e" stroke={color} strokeWidth={2.5} />; return <g className="clickable-issue-dot" onClick={(event) => { event.stopPropagation(); selectProductTrendNode(name, nodeWeek); }}><circle cx={cx} cy={cy} r={11} fill="transparent" /><circle cx={cx} cy={cy} r={4} fill="#0f1b2e" stroke={color} strokeWidth={2.5} pointerEvents="none" /></g>; }} />; })}</LineChart></ResponsiveContainer></article></section>
    <div className="analysis-grid single"><article className="chart-card"><h3>{periodLabel}退换原因分布</h3><ResponsiveContainer width="100%" height={330}><PieChart><Pie data={returnDistribution} innerRadius={68} outerRadius={105} dataKey="value">{returnDistribution.map((entry, index) => <Cell key={entry.name} fill={categoryColors[entry.name] ?? colors[index % colors.length]} />)}</Pie><Tooltip contentStyle={darkTooltipStyle} itemStyle={darkTooltipItemStyle} labelStyle={darkTooltipLabelStyle} cursor={chartCursorStyle} /><Legend wrapperStyle={darkLegendStyle} /></PieChart></ResponsiveContainer></article></div>
    <section className="section-block"><SectionTitle title="退换类型周趋势" subtitle="品质、软件与其他退换类型变化" /><article className="chart-card trend-card"><ResponsiveContainer width="100%" height={320}><AreaChart data={returnTrend}><CartesianGrid stroke="#2b3b56" strokeDasharray="4 4" /><XAxis dataKey="week" stroke="#71839f" tick={chartAxisTick} /><YAxis stroke="#71839f" tick={chartAxisTick} /><Tooltip contentStyle={darkTooltipStyle} itemStyle={darkTooltipItemStyle} labelStyle={darkTooltipLabelStyle} cursor={chartCursorStyle} /><Legend wrapperStyle={darkLegendStyle} /><Area type="monotone" dataKey="品质" stackId="returns" stroke="#4f7cff" fill="#4f7cff" fillOpacity={0.55} /><Area type="monotone" dataKey="软件" stackId="returns" stroke="#28c8b7" fill="#28c8b7" fillOpacity={0.5} /><Area type="monotone" dataKey="其他" stackId="returns" stroke="#71809b" fill="#71809b" fillOpacity={0.35} /></AreaChart></ResponsiveContainer></article></section>
    {productNodePicker && <div className="trend-node-picker-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setProductNodePicker(null); }}>
      <section className="trend-node-picker" role="dialog" aria-modal="true" aria-label="选择产品专项重叠曲线">
        <header>
          <div><span>OVERLAPPING DATA POINTS</span><h3>{product} · {formatWeek(productNodePicker.week)}</h3><p>这个节点有 {productNodePicker.items.length} 个问题重叠，请选择要查看的底表明细</p></div>
          <button onClick={() => setProductNodePicker(null)} aria-label="关闭"><X size={18} /></button>
        </header>
        <div className="trend-node-picker-list">
          {productNodePicker.items.map((item) => <button key={item.issue} onClick={() => openProductNodeDetail(item.issue, productNodePicker.week)}>
            <i style={{ background: item.color }} />
            <div><strong>{item.issue}</strong><span>问题 {item.count} 件 ÷ 销量 {item.sales} 件</span></div>
            <em>{percent(item.rate)}</em>
            <ChevronRight size={17} />
          </button>)}
        </div>
      </section>
    </div>}
    {detailQuery && <ChartDetailModal query={detailQuery} onClose={() => setDetailQuery(null)} />}
  </>;
}

function DetailsPage({ records, initialWeek, backendOnline, showToast }: { records: AfterSalesRecordDto[]; initialWeek: string; backendOnline: boolean; showToast: ShowToast }) {
  const { products: PRODUCTS } = useContext(ProductCatalogContext);
  const [keyword, setKeyword] = useState('');
  const [week, setWeek] = useState(initialWeek);
  const [product, setProduct] = useState('全部产品');
  const [productModel, setProductModel] = useState('全部商品型号');
  const [sku, setSku] = useState('全部子型号');
  const [category, setCategory] = useState('全部类型');
  const [afterSalesType, setAfterSalesType] = useState('全部售后');
  const [platform, setPlatform] = useState('全部平台');
  const [returnReason, setReturnReason] = useState('全部退货原因');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [selected, setSelected] = useState<AfterSalesRecordDto | null>(null);
  const [page, setPage] = useState(1);
  const [sortBy, setSortBy] = useState<RecordSortKey>('date');
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('desc');
  const [exporting, setExporting] = useState(false);
  const [filterOptions, setFilterOptions] = useState<QualityFilterOptionsDto | null>(null);
  const [remoteResult, setRemoteResult] = useState<{
    items: AfterSalesRecordDto[];
    total: number;
    totalPages: number;
    stats: { returns: number; qualityReturnExchanges: number };
  } | null>(null);

  useEffect(() => {
    if (!backendOnline) return;
    let active = true;
    getQualityFilterOptions()
      .then((result) => {
        if (active) setFilterOptions(result);
      })
      .catch(() => {
        if (active) setFilterOptions(null);
      });
    return () => {
      active = false;
    };
  }, [backendOnline]);

  useEffect(() => {
    if (!backendOnline) return;
    let active = true;
    const timer = window.setTimeout(() => {
      getAfterSalesRecords({
        page,
        pageSize: 12,
        week,
        product: product === '全部产品' ? undefined : product,
        productModel: productModel === '全部商品型号' ? undefined : productModel,
        sku: sku === '全部子型号' ? undefined : sku,
        returnCategory: category === '全部类型' ? undefined : category,
        afterSalesType: afterSalesType === '全部售后' ? undefined : afterSalesType,
        platform: platform === '全部平台' ? undefined : platform,
        returnReason: returnReason === '全部退货原因' ? undefined : returnReason,
        dateFrom: dateFrom || undefined,
        dateTo: dateTo || undefined,
        keyword: keyword || undefined,
        sortBy,
        sortOrder,
      })
        .then((result) => {
          if (active) setRemoteResult(result);
        })
        .catch(() => {
          if (active) setRemoteResult(null);
        });
    }, 220);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [afterSalesType, backendOnline, category, dateFrom, dateTo, keyword, page, platform, product, productModel, returnReason, sku, sortBy, sortOrder, week]);

  const fallbackRows = records
    .filter((row) => row.week === week && (product === '全部产品' || row.product === product) && (productModel === '全部商品型号' || row.productModel === productModel) && (sku === '全部子型号' || canonicalSubModel(row.product, row.sku) === sku) && (category === '全部类型' || row.returnCategory === category) && (afterSalesType === '全部售后' || row.afterSalesType === afterSalesType) && (platform === '全部平台' || row.platform === platform) && (returnReason === '全部退货原因' || row.returnReason === returnReason) && (!dateFrom || row.date >= dateFrom) && (!dateTo || row.date <= dateTo) && (!keyword || `${row.orderNo}${row.sn}${row.customerReason}`.toLowerCase().includes(keyword.toLowerCase())))
    .sort((left, right) => {
      const primary = String(left[sortBy] ?? '').localeCompare(String(right[sortBy] ?? ''), 'zh-CN', { numeric: true });
      return primary * (sortOrder === 'asc' ? 1 : -1) || right.id.localeCompare(left.id);
    });
  const visible = backendOnline && remoteResult ? remoteResult.items : fallbackRows.slice((page - 1) * 12, page * 12);
  const total = backendOnline && remoteResult ? remoteResult.total : fallbackRows.length;
  const totalPages = backendOnline && remoteResult ? remoteResult.totalPages : Math.max(1, Math.ceil(fallbackRows.length / 12));
  const stats = backendOnline && remoteResult ? remoteResult.stats : { returns: fallbackRows.filter((row) => row.afterSalesType === '退货').length, qualityReturnExchanges: fallbackRows.filter(isQualityReturnExchange).length };
  const changeFilter = (setter: (value: string) => void) => (value: string) => { setter(value); setPage(1); };
  const changeSort = (key: RecordSortKey) => {
    if (sortBy === key) {
      setSortOrder((value) => value === 'asc' ? 'desc' : 'asc');
    } else {
      setSortBy(key);
      setSortOrder(key === 'date' || key === 'week' ? 'desc' : 'asc');
    }
    setPage(1);
  };
  const exportRows = async () => {
    if (!backendOnline) {
      showToast('请先连接本地服务再导出真实数据', 'error');
      return;
    }
    setExporting(true);
    try {
      await downloadAfterSalesRecords({
        week,
        product: product === '全部产品' ? undefined : product,
        productModel: productModel === '全部商品型号' ? undefined : productModel,
        sku: sku === '全部子型号' ? undefined : sku,
        returnCategory: category === '全部类型' ? undefined : category,
        afterSalesType: afterSalesType === '全部售后' ? undefined : afterSalesType,
        platform: platform === '全部平台' ? undefined : platform,
        returnReason: returnReason === '全部退货原因' ? undefined : returnReason,
        dateFrom: dateFrom || undefined,
        dateTo: dateTo || undefined,
        keyword: keyword || undefined,
      });
      showToast(`已导出当前筛选结果，共 ${total.toLocaleString()} 条`);
    } catch {
      showToast('导出失败，请检查本地服务后重试', 'error');
    } finally {
      setExporting(false);
    }
  };
  const weeks = filterOptions?.weeks ?? [...WEEKS].reverse();
  const categories = filterOptions?.returnCategories ?? ['质量', '软件', '设计', '客因', '七天无理由'];
  const platforms = filterOptions?.platforms ?? ['京东', '抖音', '天猫'];
  const reasons = filterOptions?.returnReasons ?? [];
  const productModels = filterOptions?.productModels ?? Array.from(new Set(records.map((row) => row.productModel).filter(Boolean))).sort();
  const fallbackSubModelsByProduct = records.reduce<Record<string, string[]>>((result, row) => {
    if (!row.sku) return result;
    result[row.product] = Array.from(new Set([...(result[row.product] ?? []), row.sku]));
    return result;
  }, {});
  const subModelsByProduct = filterOptions?.subModelsByProduct ?? fallbackSubModelsByProduct;
  const subModels = product === '全部产品'
    ? Array.from(new Set(Object.values(subModelsByProduct).flat())).sort((left, right) => left.localeCompare(right, 'zh-CN'))
    : (subModelsByProduct[product] ?? []).slice().sort((left, right) => left.localeCompare(right, 'zh-CN'));
  useEffect(() => {
    if (sku !== '全部子型号' && !subModels.includes(sku)) setSku('全部子型号');
  }, [sku, subModels]);
  const clearFilters = () => {
    setWeek(initialWeek);
    setProduct('全部产品');
    setProductModel('全部商品型号');
    setSku('全部子型号');
    setCategory('全部类型');
    setAfterSalesType('全部售后');
    setPlatform('全部平台');
    setReturnReason('全部退货原因');
    setDateFrom('');
    setDateTo('');
    setKeyword('');
    setPage(1);
  };
  return <div className="light-page"><div className="workspace-panel search-panel detail-filters"><div className="search-box"><Search size={18} /><input value={keyword} onChange={(event) => { setKeyword(event.target.value); setPage(1); }} placeholder="搜索订单号、SN码、客户退因" /></div><Select value={week} onChange={changeFilter(setWeek)} options={weeks.map((value) => ({ value, label: `${value.slice(0, 4)} · ${formatWeek(value)}` }))} /><Select value={product} onChange={(value) => { setProduct(value); setSku('全部子型号'); setPage(1); }} options={['全部产品', ...PRODUCTS].map((value) => ({ value, label: value }))} /><Select value={productModel} onChange={changeFilter(setProductModel)} options={['全部商品型号', ...productModels].map((value) => ({ value, label: value }))} /><Select value={sku} onChange={changeFilter(setSku)} options={['全部子型号', ...subModels].map((value) => ({ value, label: value === '全部子型号' ? value : subModelOptionLabel(value) }))} /><Select value={afterSalesType} onChange={changeFilter(setAfterSalesType)} options={['全部售后', ...(filterOptions?.afterSalesTypes ?? ['退货', '换货'])].map((value) => ({ value, label: value }))} /><Select value={platform} onChange={changeFilter(setPlatform)} options={['全部平台', ...platforms].map((value) => ({ value, label: value }))} /><Select value={category} onChange={changeFilter(setCategory)} options={['全部类型', ...categories].map((value) => ({ value, label: value }))} /><Select value={returnReason} onChange={changeFilter(setReturnReason)} options={['全部退货原因', ...reasons].map((value) => ({ value, label: value }))} /><label className="date-filter"><span>开始</span><input type="date" min={filterOptions?.dateRange.min} max={filterOptions?.dateRange.max} value={dateFrom} onChange={(event) => { setDateFrom(event.target.value); setPage(1); }} /></label><label className="date-filter"><span>结束</span><input type="date" min={filterOptions?.dateRange.min} max={filterOptions?.dateRange.max} value={dateTo} onChange={(event) => { setDateTo(event.target.value); setPage(1); }} /></label><button className="ghost-button light" onClick={clearFilters}><X size={15} />清空筛选</button><button className="primary-button" disabled={exporting} onClick={exportRows}><Download size={16} />{exporting ? '导出中' : '导出 Excel'}</button></div><div className="table-summary"><div><strong>{total}</strong><span>当前结果</span></div><div><strong>{stats.returns}</strong><span>退货</span></div><div><strong>{stats.qualityReturnExchanges}</strong><span>品质退换</span></div><span className="definition-chip">商品子型号随产品联动筛选</span></div><div className="workspace-panel table-panel"><table><thead><tr><SortHeader label="周别" sortKey="week" activeKey={sortBy} order={sortOrder} onSort={changeSort} /><SortHeader label="入仓日期" sortKey="date" activeKey={sortBy} order={sortOrder} onSort={changeSort} /><SortHeader label="售后类型" sortKey="afterSalesType" activeKey={sortBy} order={sortOrder} onSort={changeSort} /><SortHeader label="产品" sortKey="product" activeKey={sortBy} order={sortOrder} onSort={changeSort} /><SortHeader label="商品型号" sortKey="productModel" activeKey={sortBy} order={sortOrder} onSort={changeSort} /><SortHeader label="商品子型号" sortKey="sku" activeKey={sortBy} order={sortOrder} onSort={changeSort} /><SortHeader label="订单号" sortKey="orderNo" activeKey={sortBy} order={sortOrder} onSort={changeSort} /><SortHeader label="SN码" sortKey="sn" activeKey={sortBy} order={sortOrder} onSort={changeSort} /><SortHeader label="平台" sortKey="platform" activeKey={sortBy} order={sortOrder} onSort={changeSort} /><SortHeader label="退货类型" sortKey="returnCategory" activeKey={sortBy} order={sortOrder} onSort={changeSort} /><SortHeader label="实际备注" sortKey="actualIssue" activeKey={sortBy} order={sortOrder} onSort={changeSort} /><SortHeader label="来源" sortKey="source" activeKey={sortBy} order={sortOrder} onSort={changeSort} /></tr></thead><tbody>{visible.map((row) => <tr key={row.id} onClick={() => setSelected(row)}><td>{formatWeek(row.week)}</td><td>{row.date}</td><td><span className="soft-tag">{row.afterSalesType}</span></td><td><strong>{row.product}</strong></td><td>{row.productModel || '-'}</td><td>{row.sku ? displaySubModelName(row.sku) : '-'}</td><td className="mono">{row.orderNo}</td><td className="mono">{row.sn || '-'}</td><td>{row.platform}</td><td><CategoryBadge value={row.returnCategory} /></td><td>{row.actualIssue}</td><td>{row.source}</td></tr>)}</tbody></table><div className="pagination"><button disabled={page === 1} onClick={() => setPage(page - 1)}>上一页</button><span>第 {page} / {totalPages} 页</span><button disabled={page >= totalPages} onClick={() => setPage(page + 1)}>下一页</button></div></div>{selected && <DetailDrawer row={selected} onClose={() => setSelected(null)} />}</div>;
}

function SortHeader({ label, sortKey, activeKey, order, onSort }: { label: string; sortKey: RecordSortKey; activeKey: RecordSortKey; order: 'asc' | 'desc'; onSort: (key: RecordSortKey) => void }) {
  const active = activeKey === sortKey;
  return <th><button className={`sort-header ${active ? 'active' : ''}`} onClick={() => onSort(sortKey)}>{label}<ChevronDown size={13} className={active && order === 'asc' ? 'ascending' : ''} /></button></th>;
}

function DetailDrawer({ row, onClose }: { row: AfterSalesRecordDto; onClose: () => void }) {
  return <div className="drawer-backdrop" onClick={onClose}><aside className="drawer" onClick={(event) => event.stopPropagation()}><div className="drawer-head"><div><span>售后记录</span><h3>{row.product} · {row.actualIssue}</h3></div><button onClick={onClose}><X /></button></div><div className="detail-grid">{[['产品', row.product], ['商品型号', row.productModel || '未填写'], ['商品子型号', row.sku ? displaySubModelName(row.sku) : '未填写'], ['订单号', row.orderNo], ['SN码', row.sn || '未填写'], ['平台', row.platform], ['售后类型', row.afterSalesType], ['退货类型', row.returnCategory], ['退货原因', row.returnReason], ['入仓日期', row.date], ['数据来源', row.source]].map(([label, value]) => <div key={label}><span>{label}</span><strong>{value}</strong></div>)}</div><div className="detail-block"><span>完整客户退因</span><p>{row.customerReason}</p></div><div className="detail-block"><span>系统口径判断</span><p>{isQualityReturnExchange(row) ? '计入品质退换量（售后类型=退货或换货，退货类型=质量）' : '不计入品质退换量'}</p></div></aside></div>;
}

function SampleShipmentPage({ backendOnline }: { backendOnline: boolean }) {
  const [keyword, setKeyword] = useState('');
  const [product, setProduct] = useState('全部产品');
  const [issueType, setIssueType] = useState('全部问题');
  const [sender, setSender] = useState('全部寄送人');
  const [recipient, setRecipient] = useState('全部收件人');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [page, setPage] = useState(1);
  const [sortBy, setSortBy] = useState<ShipmentSortKey>('updatedAt');
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('desc');
  const [selected, setSelected] = useState<SampleShipmentRecordDto | null>(null);
  const [attachmentRecord, setAttachmentRecord] =
    useState<SampleShipmentRecordDto | null>(null);
  const [filterOptions, setFilterOptions] =
    useState<SampleShipmentFilterOptionsDto | null>(null);
  const [result, setResult] = useState<{
    items: SampleShipmentRecordDto[];
    total: number;
    totalPages: number;
    stats: {
      totalQuantity: number;
      withAnalysis: number;
      withAttachment: number;
    };
  } | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!backendOnline) return;
    let active = true;
    getSampleShipmentFilterOptions()
      .then((data) => {
        if (active) setFilterOptions(data);
      })
      .catch(() => {
        if (active) setFilterOptions(null);
      });
    return () => {
      active = false;
    };
  }, [backendOnline]);

  useEffect(() => {
    if (!backendOnline) return;
    let active = true;
    const timer = window.setTimeout(() => {
      setLoading(true);
      getSampleShipmentRecords({
        page,
        pageSize: 15,
        product: product === '全部产品' ? undefined : product,
        issueType: issueType === '全部问题' ? undefined : issueType,
        sender: sender === '全部寄送人' ? undefined : sender,
        recipient: recipient === '全部收件人' ? undefined : recipient,
        keyword: keyword || undefined,
        dateFrom: dateFrom || undefined,
        dateTo: dateTo || undefined,
        sortBy,
        sortOrder,
      })
        .then((data) => {
          if (active) setResult(data);
        })
        .catch(() => {
          if (active) setResult(null);
        })
        .finally(() => {
          if (active) setLoading(false);
        });
    }, 220);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [
    backendOnline,
    dateFrom,
    dateTo,
    issueType,
    keyword,
    page,
    product,
    recipient,
    sender,
    sortBy,
    sortOrder,
  ]);

  const changeFilter =
    (setter: (value: string) => void) => (value: string) => {
      setter(value);
      setPage(1);
    };
  const changeSort = (key: ShipmentSortKey) => {
    if (sortBy === key) {
      setSortOrder((value) => (value === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortBy(key);
      setSortOrder(key === 'updatedAt' || key === 'quantity' ? 'desc' : 'asc');
    }
    setPage(1);
  };
  const clearFilters = () => {
    setKeyword('');
    setProduct('全部产品');
    setIssueType('全部问题');
    setSender('全部寄送人');
    setRecipient('全部收件人');
    setDateFrom('');
    setDateTo('');
    setPage(1);
  };
  const stats = result?.stats ?? {
    totalQuantity: 0,
    withAnalysis: 0,
    withAttachment: 0,
  };

  return (
    <div className="light-page shipment-page">
      <div className="workspace-panel search-panel shipment-filters">
        <div className="search-box">
          <Search size={18} />
          <input
            value={keyword}
            onChange={(event) => {
              setKeyword(event.target.value);
              setPage(1);
            }}
            placeholder="搜索快递单号、产品、问题、人员或分析进展"
          />
        </div>
        <Select
          value={product}
          onChange={changeFilter(setProduct)}
          options={['全部产品', ...(filterOptions?.products ?? [])].map(
            (value) => ({ value, label: value }),
          )}
        />
        <Select
          value={issueType}
          onChange={changeFilter(setIssueType)}
          options={['全部问题', ...(filterOptions?.issueTypes ?? [])].map(
            (value) => ({ value, label: value }),
          )}
        />
        <Select
          value={sender}
          onChange={changeFilter(setSender)}
          options={['全部寄送人', ...(filterOptions?.senders ?? [])].map(
            (value) => ({ value, label: value }),
          )}
        />
        <Select
          value={recipient}
          onChange={changeFilter(setRecipient)}
          options={['全部收件人', ...(filterOptions?.recipients ?? [])].map(
            (value) => ({ value, label: value }),
          )}
        />
        <label className="date-filter">
          <span>开始</span>
          <input
            type="date"
            min={filterOptions?.dateRange.min}
            max={filterOptions?.dateRange.max}
            value={dateFrom}
            onChange={(event) => {
              setDateFrom(event.target.value);
              setPage(1);
            }}
          />
        </label>
        <label className="date-filter">
          <span>结束</span>
          <input
            type="date"
            min={filterOptions?.dateRange.min}
            max={filterOptions?.dateRange.max}
            value={dateTo}
            onChange={(event) => {
              setDateTo(event.target.value);
              setPage(1);
            }}
          />
        </label>
        <button className="ghost-button light" onClick={clearFilters}>
          <X size={15} />
          清空筛选
        </button>
      </div>
      <div className="table-summary shipment-summary">
        <div>
          <strong>{result?.total ?? 0}</strong>
          <span>寄送记录</span>
        </div>
        <div>
          <strong>{stats.totalQuantity}</strong>
          <span>样机数量</span>
        </div>
        <div>
          <strong>{stats.withAnalysis}</strong>
          <span>已填写分析进展</span>
        </div>
        <div>
          <strong>{stats.withAttachment}</strong>
          <span>含 SN 附件</span>
        </div>
        <span className="definition-chip">
          数据源：② 样机寄送和结论输出
        </span>
      </div>
      <div className="workspace-panel table-panel shipment-table-panel">
        <table>
          <thead>
            <tr>
              <ShipmentSortHeader label="寄送产品" sortKey="product" activeKey={sortBy} order={sortOrder} onSort={changeSort} />
              <ShipmentSortHeader label="问题类型" sortKey="issueType" activeKey={sortBy} order={sortOrder} onSort={changeSort} />
              <ShipmentSortHeader label="数量" sortKey="quantity" activeKey={sortBy} order={sortOrder} onSort={changeSort} />
              <ShipmentSortHeader label="快递单号" sortKey="trackingNo" activeKey={sortBy} order={sortOrder} onSort={changeSort} />
              <ShipmentSortHeader label="寄送人" sortKey="sender" activeKey={sortBy} order={sortOrder} onSort={changeSort} />
              <ShipmentSortHeader label="收件人" sortKey="recipient" activeKey={sortBy} order={sortOrder} onSort={changeSort} />
              <ShipmentSortHeader label="分析进展" sortKey="analysisProgress" activeKey={sortBy} order={sortOrder} onSort={changeSort} />
              <th>SN附件</th>
              <ShipmentSortHeader label="最新更新时间" sortKey="updatedAt" activeKey={sortBy} order={sortOrder} onSort={changeSort} />
            </tr>
          </thead>
          <tbody>
            {(result?.items ?? []).map((row) => (
              <tr key={row.id} onClick={() => setSelected(row)}>
                <td><strong>{row.product || '-'}</strong></td>
                <td>{row.issueType || '-'}</td>
                <td><span className="shipment-quantity">{row.quantity}</span></td>
                <td className="mono">{row.trackingNo || '-'}</td>
                <td>{row.sender || '-'}</td>
                <td>{row.recipient || '-'}</td>
                <td className="shipment-progress-cell">{row.analysisProgress || '待补充'}</td>
                <td>{row.attachments.length ? <button className="attachment-count attachment-count-button" onClick={(event) => { event.stopPropagation(); setAttachmentRecord(row); }}><Paperclip size={13} />{row.attachments.length}<span>查看</span></button> : '-'}</td>
                <td>{row.updatedAt || '-'}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {!loading && !(result?.items.length) && (
          <div className="shipment-empty">
            {backendOnline
              ? '暂无符合筛选条件的样机寄送记录'
              : '本地服务未连接，暂时无法读取样机寄送记录'}
          </div>
        )}
        {loading && <div className="shipment-empty">正在读取样机寄送记录…</div>}
        <div className="pagination">
          <button disabled={page === 1} onClick={() => setPage(page - 1)}>
            上一页
          </button>
          <span>第 {page} / {result?.totalPages ?? 1} 页</span>
          <button
            disabled={page >= (result?.totalPages ?? 1)}
            onClick={() => setPage(page + 1)}
          >
            下一页
          </button>
        </div>
      </div>
      {selected && (
        <SampleShipmentDrawer
          row={selected}
          onClose={() => setSelected(null)}
        />
      )}
      {attachmentRecord && (
        <SampleShipmentAttachmentViewer
          row={attachmentRecord}
          onClose={() => setAttachmentRecord(null)}
        />
      )}
    </div>
  );
}

function ShipmentSortHeader({
  label,
  sortKey,
  activeKey,
  order,
  onSort,
}: {
  label: string;
  sortKey: ShipmentSortKey;
  activeKey: ShipmentSortKey;
  order: 'asc' | 'desc';
  onSort: (key: ShipmentSortKey) => void;
}) {
  const active = activeKey === sortKey;
  return (
    <th>
      <button
        className={`sort-header ${active ? 'active' : ''}`}
        onClick={() => onSort(sortKey)}
      >
        {label}
        <ChevronDown
          size={13}
          className={active && order === 'asc' ? 'ascending' : ''}
        />
      </button>
    </th>
  );
}

function formatAttachmentSize(size: number) {
  if (!size) return '';
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / 1024 / 1024).toFixed(1)} MB`;
}

function SampleShipmentDrawer({
  row,
  onClose,
}: {
  row: SampleShipmentRecordDto;
  onClose: () => void;
}) {
  const [openingSource, setOpeningSource] = useState(false);
  const openSource = async () => {
    setOpeningSource(true);
    try {
      const result = await getSampleShipmentSourceLink(row.id);
      window.open(result.url, '_blank', 'noopener,noreferrer');
    } finally {
      setOpeningSource(false);
    }
  };
  return (
    <div className="drawer-backdrop" onClick={onClose}>
      <aside className="drawer" onClick={(event) => event.stopPropagation()}>
        <div className="drawer-head">
          <div>
            <span>样机寄送记录</span>
            <h3>{row.product || '未填写产品'} · {row.issueType || '未填写问题'}</h3>
          </div>
          <button onClick={onClose}><X /></button>
        </div>
        <div className="detail-grid">
          {[
            ['寄送产品', row.product || '未填写'],
            ['问题类型', row.issueType || '未填写'],
            ['数量', String(row.quantity)],
            ['快递单号', row.trackingNo || '未填写'],
            ['寄送人', row.sender || '未填写'],
            ['收件人', row.recipient || '未填写'],
            ['最新更新时间', row.updatedAt || '未填写'],
            ['数据来源', row.source],
          ].map(([label, value]) => (
            <div key={label}>
              <span>{label}</span>
              <strong>{value}</strong>
            </div>
          ))}
        </div>
        <div className="detail-block">
          <span>分析进展</span>
          <p>{row.analysisProgress || '暂未填写分析进展'}</p>
        </div>
        <div className="detail-block shipment-attachments">
          <span>SN附件</span>
          {row.attachments.length ? (
            row.attachments.map((attachment) => (
              <div key={`${attachment.fileToken}-${attachment.name}`}>
                <Paperclip size={15} />
                <strong>{attachment.name || '未命名附件'}</strong>
                <small>{formatAttachmentSize(attachment.size)}</small>
              </div>
            ))
          ) : (
            <p>暂无附件</p>
          )}
        </div>
        <button className="primary-button full source-record-button" disabled={openingSource} onClick={() => void openSource()}><ExternalLink size={16} />{openingSource ? '正在生成链接' : '在飞书原表打开此记录'}</button>
      </aside>
    </div>
  );
}

function SampleShipmentAttachmentViewer({
  row,
  onClose,
}: {
  row: SampleShipmentRecordDto;
  onClose: () => void;
}) {
  const [activeToken, setActiveToken] = useState(
    row.attachments[0]?.fileToken ?? '',
  );
  const [openingSource, setOpeningSource] = useState(false);
  const active =
    row.attachments.find(
      (attachment) => attachment.fileToken === activeToken,
    ) ?? row.attachments[0];
  const attachmentUrl = active
    ? getSampleShipmentAttachmentUrl(row.id, active.fileToken)
    : '';
  const isImage = Boolean(
    active?.name.match(/\.(png|jpe?g|gif|webp|bmp|svg)$/i),
  );
  const isPdf = Boolean(active?.name.match(/\.pdf$/i));
  const openSource = async () => {
    setOpeningSource(true);
    try {
      const result = await getSampleShipmentSourceLink(row.id);
      window.open(result.url, '_blank', 'noopener,noreferrer');
    } finally {
      setOpeningSource(false);
    }
  };
  return (
    <div className="attachment-viewer-backdrop" onMouseDown={(event) => {
      if (event.target === event.currentTarget) onClose();
    }}>
      <section className="attachment-viewer" role="dialog" aria-modal="true" aria-label="样机SN附件浏览">
        <header>
          <div><span>SN ATTACHMENTS</span><h3>{row.product} · {row.issueType}</h3><p>{row.trackingNo || '无快递单号'} · {row.attachments.length} 个附件</p></div>
          <div className="attachment-viewer-actions"><button className="ghost-button light" disabled={openingSource} onClick={() => void openSource()}><ExternalLink size={15} />{openingSource ? '打开中' : '前往原表'}</button><button className="attachment-close" onClick={onClose}><X size={18} /></button></div>
        </header>
        <div className="attachment-viewer-body">
          <aside>
            {row.attachments.map((attachment) => <button key={attachment.fileToken} className={attachment.fileToken === active?.fileToken ? 'active' : ''} onClick={() => setActiveToken(attachment.fileToken)}><Paperclip size={14} /><div><strong>{attachment.name || '未命名附件'}</strong><span>{formatAttachmentSize(attachment.size)}</span></div></button>)}
          </aside>
          <main>
            {active && isImage && <img src={attachmentUrl} alt={active.name} />}
            {active && isPdf && <iframe src={attachmentUrl} title={active.name} />}
            {active && !isImage && !isPdf && <div className="attachment-file-fallback"><Paperclip size={34} /><strong>{active.name}</strong><span>{formatAttachmentSize(active.size)}</span><a href={attachmentUrl} target="_blank" rel="noreferrer">打开或下载附件</a></div>}
          </main>
        </div>
        {active && <footer><div><strong>{active.name}</strong><span>{formatAttachmentSize(active.size)}</span></div><a className="primary-button" href={attachmentUrl} target="_blank" rel="noreferrer"><Download size={15} />打开原文件</a></footer>}
      </section>
    </div>
  );
}

function weeklyImprovementReportText(
  report: WeeklyImprovementReportDto,
  product?: string,
) {
  const products = product
    ? report.products.filter((item) => item.product === product)
    : report.products;
  const titleProduct = product ? ` · ${product}` : '';
  const lines = [
    `【改善周报${titleProduct}｜${report.reportingWeek.slice(0, 4)}年第${Number(report.reportingWeek.slice(-2))}周】`,
    `生成时间：${new Intl.DateTimeFormat('zh-CN', {
      timeZone: 'Asia/Shanghai',
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(new Date(report.generatedAt))}`,
    '',
  ];
  if (!products.length) {
    lines.push('本周无新增改善履历。');
    return lines.join('\n');
  }
  products.forEach((item, productIndex) => {
    lines.push(`${productIndex + 1}. ${item.product}`);
    item.issues.forEach((issue, issueIndex) => {
      lines.push(`${productIndex + 1}.${issueIndex + 1} ${issue.issue}`);
      lines.push(`- 当前状态：${issue.status}`);
      lines.push(`- 本周售后数：${issue.returns}`);
      lines.push(`- 本周进展：${issue.summary}`);
      if (issue.improvementSn) lines.push(`- 改善 SN：${issue.improvementSn}`);
      if (issue.note) lines.push(`- 备注：${issue.note}`);
    });
    if (productIndex < products.length - 1) lines.push('');
  });
  return lines.join('\n');
}

async function copyToClipboard(text: string) {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }
  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.style.position = 'fixed';
  textarea.style.opacity = '0';
  document.body.appendChild(textarea);
  textarea.select();
  const copied = document.execCommand('copy');
  textarea.remove();
  if (!copied) throw new Error('浏览器未允许复制');
}

function WeeklyImprovementReportsPage({
  backendOnline,
  showToast,
}: {
  backendOnline: boolean;
  showToast: ShowToast;
}) {
  const [reports, setReports] = useState<WeeklyImprovementReportDto[]>([]);
  const [runs, setRuns] = useState<WeeklyImprovementRunDto[]>([]);
  const [selectedWeek, setSelectedWeek] = useState('');
  const [loading, setLoading] = useState(true);
  const [generating, setGenerating] = useState(false);
  const [backfilling, setBackfilling] = useState(false);

  useEffect(() => {
    let active = true;
    if (!backendOnline) {
      setLoading(false);
      return () => { active = false; };
    }
    setLoading(true);
    Promise.all([getWeeklyImprovementReports(), getWeeklyImprovementRuns()])
      .then(([items, attempts]) => {
        if (!active) return;
        setReports(items);
        setRuns(attempts);
        setSelectedWeek((current) => current || items[0]?.reportingWeek || '');
      })
      .catch(() => {
        if (active) showToast('改善周报读取失败，请稍后重试', 'error');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [backendOnline]);

  const selectedReport = reports.find(
    (report) => report.reportingWeek === selectedWeek,
  ) ?? reports[0];

  const generateReport = async () => {
    if (!backendOnline || generating) return;
    setGenerating(true);
    try {
      const generated = await generateWeeklyImprovementReport(runs.find((run) => run.status === 'failed')?.reportingWeek);
      setRuns(await getWeeklyImprovementRuns());
      setReports((current) => [
        generated,
        ...current.filter(
          (report) => report.reportingWeek !== generated.reportingWeek,
        ),
      ].sort((left, right) => right.reportingWeek.localeCompare(left.reportingWeek)));
      setSelectedWeek(generated.reportingWeek);
      showToast(`${formatWeek(generated.reportingWeek)}改善周报已生成`);
    } catch (error) {
      showToast(getErrorMessage(error, '改善周报生成失败，请稍后重试'), 'error');
    } finally {
      setGenerating(false);
    }
  };

  const copyReport = async (product?: string) => {
    if (!selectedReport) return;
    try {
      await copyToClipboard(weeklyImprovementReportText(selectedReport, product));
      showToast(product ? `${product}报告已复制` : '整份改善周报已复制');
    } catch {
      showToast('复制失败，请检查浏览器剪贴板权限', 'error');
    }
  };

  const backfillReports = async () => {
    if (!backendOnline || backfilling) return;
    setBackfilling(true);
    try {
      const result = await backfillWeeklyImprovementReports();
      setReports(result.reports);
      setSelectedWeek((current) => current || result.reports[0]?.reportingWeek || '');
      showToast(
        result.generatedCount
          ? `已补全${result.generatedCount}份历史报告`
          : '没有可补全的历史改善履历',
      );
    } catch (error) {
      showToast(getErrorMessage(error, '历史改善周报补全失败，请稍后重试'), 'error');
    } finally {
      setBackfilling(false);
    }
  };

  return <div className="improvement-report-page">
    <section className="workspace-panel report-hero">
      <div><span>WEEKLY IMPROVEMENT CENTER</span><h2>每周改善报告</h2><p>完整周改善履历保存后自动归档；周同步任务补生成上周报告，也可手动重新生成。</p></div>
      <div className="report-hero-actions">
        {reports.length > 0 && <Select value={selectedReport?.reportingWeek ?? ''} onChange={setSelectedWeek} options={reports.map((report) => ({ value: report.reportingWeek, label: `${report.reportingWeek.slice(0, 4)} · ${formatWeek(report.reportingWeek)} · ${report.issueCount}项` }))} />}
        <button className="ghost-button light" disabled={!selectedReport} onClick={() => void copyReport()}><ClipboardCopy size={16} />复制整份</button>
        <button className="ghost-button light" disabled={!backendOnline || backfilling} onClick={() => void backfillReports()}><History className={backfilling ? 'spin' : ''} size={16} />{backfilling ? '补全中' : '补全历史报告'}</button>
        <button className="primary-button" disabled={!backendOnline || generating} onClick={() => void generateReport()}><RefreshCw className={generating ? 'spin' : ''} size={16} />{generating ? '生成中' : '立即生成上周报告'}</button>
      </div>
    </section>
    <div className="report-schedule-note"><History size={16} /><span>自动生成：完整周履历保存后更新，同周覆盖不重复；可手动补生成重试</span><strong>历史保留 52 周</strong></div>
    {runs.length > 0 && <div className="report-run-status" role="status">{runs.slice(0, 5).map((run) => <p key={run.reportingWeek}><strong>{run.reportingWeek}</strong> · {({ running: '生成中', succeeded: '生成成功', failed: '生成失败，可点击生成按钮重试', 'no-input': '缺少已填写履历，未生成空报告' })[run.status]} · 最近尝试 {new Date(run.attemptedAt).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false })}{run.error && ` · ${run.error}`}</p>)}</div>}
    {loading ? <section className="workspace-panel report-empty"><RefreshCw className="spin" size={22} /><strong>正在读取改善周报</strong></section>
      : !selectedReport ? <section className="workspace-panel report-empty"><FileText size={28} /><strong>还没有改善周报</strong><span>上一完整周有有效改善履历后自动生成；没有源记录时不编造报告。</span></section>
      : <>
        <section className="workspace-panel report-summary-bar">
          <div><span>报告周期</span><strong>{selectedReport.reportingWeek.slice(0, 4)} 年 · {formatWeek(selectedReport.reportingWeek)}</strong></div>
          <div><span>覆盖产品</span><strong>{selectedReport.products.length}</strong></div>
          <div><span>改善问题</span><strong>{selectedReport.issueCount}</strong></div>
          <div><span>生成时间</span><strong>{new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', dateStyle: 'medium', timeStyle: 'short' }).format(new Date(selectedReport.generatedAt))}</strong></div>
        </section>
        {selectedReport.products.length ? <div className="report-product-list">{selectedReport.products.map((product) => <section className="workspace-panel report-product-card" key={product.product}>
          <header><div><span>PRODUCT REPORT</span><h3>{product.product}</h3><p>{product.issues.length} 个问题有新增改善履历</p></div><button className="ghost-button light" onClick={() => void copyReport(product.product)}><ClipboardCopy size={15} />复制该产品</button></header>
          <div className="report-issue-list">{product.issues.map((issue, index) => <article key={issue.id}>
            <div className="report-issue-index">{String(index + 1).padStart(2, '0')}</div>
            <div className="report-issue-body"><div className="report-issue-title"><strong>{issue.issue}</strong><em>{issue.returns} 条售后</em></div><p>{issue.summary}</p>{(issue.improvementSn || issue.note) && <footer>{issue.improvementSn && <span>改善 SN：{issue.improvementSn}</span>}{issue.note && <span>备注：{issue.note}</span>}</footer>}</div>
          </article>)}</div>
        </section>)}</div>
          : <section className="workspace-panel report-empty"><Check size={28} /><strong>本周无新增改善履历</strong><span>报告已正常生成；本周期内没有填写内容的改善记录。</span><button className="ghost-button light" onClick={() => void copyReport()}><ClipboardCopy size={15} />复制空周结论</button></section>}
      </>}
  </div>;
}

function IssuesPage({ issues, setIssues, sales, showToast, backendOnline, initialWeek }: { issues: TopIssue[]; setIssues: (issues: TopIssue[]) => void; sales: WeeklySales; showToast: ShowToast; backendOnline: boolean; initialWeek: string }) {
  const { products: PRODUCTS } = useContext(ProductCatalogContext);
  const [week, setWeek] = useState(initialWeek);
  const [product, setProduct] = useState('全部产品');
  const [status, setStatus] = useState('全部状态');
  const [nature, setNature] = useState('全部性质');
  const [trend, setTrend] = useState('全部趋势');
  const [selectedTrendKeys, setSelectedTrendKeys] = useState<string[]>([]);
  const [editing, setEditing] = useState<TopIssue | null>(null);
  const allIssueWeeks = Array.from(new Set(issues.map((item) => item.week))).sort();
  const selectedWeekIndex = allIssueWeeks.indexOf(week);
  const trendEndIndex = selectedWeekIndex >= 0 ? selectedWeekIndex + 1 : allIssueWeeks.length;
  const trendWeeks = allIssueWeeks.slice(Math.max(0, trendEndIndex - 8), trendEndIndex);
  const previousWeek = trendWeeks.at(-2);
  const issueWeekCount = issues.reduce<Record<string, Set<string>>>((result, item) => {
    const key = `${item.product}::${item.issue}`;
    result[key] ??= new Set();
    result[key].add(item.week);
    return result;
  }, {});
  const classifyTrend = (item: TopIssue, rate: number | null) => {
    if (isHighFrequency(rate)) return '高频问题';
    if (item.status === '长期存在' || (issueWeekCount[`${item.product}::${item.issue}`]?.size ?? 0) >= 3) return '长期问题';
    return '普通问题';
  };
  const rows = issues.filter((item) => item.week === week && item.returns > 0 && (product === '全部产品' || item.product === product) && (status === '全部状态' || item.status === status) && (nature === '全部性质' || item.nature === nature));
  const withRate = rows
    .map((item) => {
      const rate = safeRate(item.returns, sales[item.week]?.[item.product]);
      const key = `${item.product}::${item.issue}`;
      const history = trendWeeks.map((targetWeek) => issues
        .filter((row) => row.week === targetWeek && `${row.product}::${row.issue}` === key)
        .reduce((sum, row) => sum + row.returns, 0));
      const previousReturns = previousWeek
        ? issues.filter((row) => row.week === previousWeek && `${row.product}::${row.issue}` === key).reduce((sum, row) => sum + row.returns, 0)
        : 0;
      return {
        ...item,
        key,
        rate,
        history,
        previousReturns,
        delta: item.returns - previousReturns,
        activeWeeks: issueWeekCount[key]?.size ?? 1,
        cleanSummary: cleanIssueSummary(item.summary),
        trendLabel: classifyTrend(item, rate),
      };
    })
    .filter((item) => trend === '全部趋势' || item.trendLabel === trend)
    .sort((left, right) => {
      const leftPriority = Number(isHighFrequency(left.rate)) * 1000 + Math.max(0, left.delta) * 10 + left.returns;
      const rightPriority = Number(isHighFrequency(right.rate)) * 1000 + Math.max(0, right.delta) * 10 + right.returns;
      return rightPriority - leftPriority;
    });
  const uniqueTrendItems = Array.from(new Map(withRate.map((item) => [item.key, item])).values());
  const trendOptions = uniqueTrendItems.map((item) => ({ value: item.key, label: `${item.product} · ${item.issue}` }));
  const defaultTrendKeys = uniqueTrendItems.slice(0, 6).map((item) => item.key);
  const visibleSelectedTrendKeys = selectedTrendKeys.filter((key) => trendOptions.some((option) => option.value === key));
  const activeTrendKeys = visibleSelectedTrendKeys.length ? visibleSelectedTrendKeys : defaultTrendKeys;
  const trendChartData = trendWeeks.map((targetWeek) => activeTrendKeys.reduce<Record<string, string | number>>((result, key) => {
    result[key] = issues
      .filter((item) => item.week === targetWeek && `${item.product}::${item.issue}` === key)
      .reduce((sum, item) => sum + item.returns, 0);
    return result;
  }, { week: targetWeek, weekLabel: formatWeek(targetWeek) }));
  const fastestRising = [...withRate].filter((item) => item.delta > 0).sort((left, right) => right.delta - left.delta)[0];
  const longestRunning = [...withRate].sort((left, right) => right.activeWeeks - left.activeWeeks)[0];
  const highestRate = [...withRate].filter((item) => item.rate != null).sort((left, right) => (right.rate ?? 0) - (left.rate ?? 0))[0];
  const saveIssue = async (issue: TopIssue) => {
    try {
      const saved = backendOnline ? await saveTopIssue(issue) : issue;
      const next = issues.map((item) => item.id === issue.id ? saved : item);
      setIssues(next);
      setEditing(null);
      showToast(backendOnline ? '问题跟进信息已持久化保存' : '演示模式：修改仅在本页暂存');
    } catch {
      showToast('保存失败，请检查本地服务后重试', 'error');
    }
  };
  return <div className="light-page">
    <div className="workspace-panel search-panel issue-filters">
      <Select value={week} onChange={setWeek} options={WEEKS.map((value) => ({ value, label: `${value.slice(0, 4)} · ${formatWeek(value)}` }))} />
      <Select value={product} onChange={setProduct} options={['全部产品', ...PRODUCTS].map((value) => ({ value, label: value }))} />
      <Select value={nature} onChange={setNature} options={['全部性质', '本周TOP', '重点追踪'].map((value) => ({ value, label: value }))} />
      <Select value={status} onChange={setStatus} options={['全部状态', '新增上榜', '长期存在', '已解决', '搁置', '分析中'].map((value) => ({ value, label: value }))} />
      <Select value={trend} onChange={setTrend} options={['全部趋势', '高频问题', '长期问题', '普通问题'].map((value) => ({ value, label: value }))} />
      <span className="definition-chip">高频阈值：退率严格 &gt; 1.5%</span>
    </div>
    <div className="issue-stats">
      <StatBox label="本周需关注" value={withRate.length} color="blue" />
      <StatBox label="高频问题" value={withRate.filter((item) => item.trendLabel === '高频问题').length} color="red" />
      <StatBox label="本周已解决" value={withRate.filter((item) => item.status === '已解决').length} color="green" />
      <StatBox label="持续性问题" value={withRate.filter((item) => item.trendLabel === '长期问题').length} color="orange" />
    </div>
    {withRate.length ? <>
      <section className="workspace-panel issue-trend-board">
        <div className="issue-trend-head">
          <div>
            <span className="eyebrow">WHAT IS GETTING WORSE</span>
            <h2>问题走势一眼看懂</h2>
            <p>默认展示本周最需要关注的 6 个问题。线往上代表问题增多，优先安排分析和改善。</p>
          </div>
          <MultiSelect
            values={activeTrendKeys}
            onChange={setSelectedTrendKeys}
            options={trendOptions}
            unit="条趋势"
            selectAllLabel="展示全部问题"
            retainOneLabel="仅保留首要问题"
            retainValue={defaultTrendKeys[0]}
          />
        </div>
        <div className="issue-trend-layout">
          <article className="issue-overview-chart">
            <ResponsiveContainer width="100%" height={300}>
              <LineChart data={trendChartData} margin={{ top: 18, right: 18, left: -12, bottom: 4 }}>
                <CartesianGrid stroke="#e7edf5" strokeDasharray="4 4" vertical={false} />
                <XAxis dataKey="weekLabel" stroke="#7f8ca0" tick={{ fill: '#68768a', fontSize: 11 }} axisLine={false} tickLine={false} />
                <YAxis allowDecimals={false} stroke="#7f8ca0" tick={{ fill: '#68768a', fontSize: 11 }} axisLine={false} tickLine={false} />
                <Tooltip contentStyle={lightTooltipStyle} labelStyle={{ color: '#66758a', marginBottom: 5 }} />
                <Legend wrapperStyle={{ color: '#59677a', fontSize: 11, paddingTop: 8 }} formatter={(value) => String(value).replace('::', ' · ')} />
                {activeTrendKeys.map((key, index) => <Line key={key} type="monotone" dataKey={key} name={key.replace('::', ' · ')} stroke={issueTrendColors[index % issueTrendColors.length]} strokeWidth={3} dot={{ r: 3, strokeWidth: 2, fill: '#fff' }} activeDot={{ r: 6 }} connectNulls />)}
              </LineChart>
            </ResponsiveContainer>
          </article>
          <aside className="issue-insight-panel">
            <div className="issue-insight-title"><Activity size={18} /><div><strong>本周结论</strong><span>系统把数据翻译成行动提示</span></div></div>
            <IssueInsight
              tone="red"
              label="上升最快"
              title={fastestRising ? `${fastestRising.product} · ${fastestRising.issue}` : '暂无明显上升'}
              detail={fastestRising ? `比上周增加 ${fastestRising.delta} 件，建议优先确认新增原因` : '本周问题量没有高于上周'}
            />
            <IssueInsight
              tone="orange"
              label="持续最久"
              title={longestRunning ? `${longestRunning.product} · ${longestRunning.issue}` : '暂无持续问题'}
              detail={longestRunning ? `已在 ${longestRunning.activeWeeks} 个周次出现，需要明确关闭条件` : '当前没有跨周持续记录'}
            />
            <IssueInsight
              tone="blue"
              label="退率最高"
              title={highestRate ? `${highestRate.product} · ${highestRate.issue}` : '等待销量'}
              detail={highestRate ? `${percent(highestRate.rate)}，本周 ${highestRate.returns} 件` : '补齐销量后才能判断问题严重度'}
            />
          </aside>
        </div>
      </section>
      <div className="issue-list-heading">
        <div><h3>逐项跟进</h3><p>问题退率 = 本周该问题退货量 ÷ 该产品本周销量；无销量时百分比留白。</p></div>
        <span>{withRate.length} 个问题</span>
      </div>
      <div className="issue-list">{withRate.map((item) => <article className={`issue-card issue-card-readable ${item.status === '已解决' ? 'resolved' : ''}`} key={item.id}>
        <div className="issue-product">
          <span>{item.product}</span>
          <strong>{item.issue}</strong>
          <small>{item.nature} · 本周 {item.returns} 件</small>
        </div>
        <div className="issue-spark">
          <div><span>近 {trendWeeks.length} 周走势</span><strong className={item.delta > 0 ? 'trend-up' : item.delta < 0 ? 'trend-down' : 'trend-flat'}>{item.delta > 0 ? <TrendingUp size={14} /> : item.delta < 0 ? <TrendingDown size={14} /> : <Activity size={14} />}{formatIssueDelta(item.delta, item.previousReturns)}</strong></div>
          <IssueSparkline values={item.history} tone={item.delta > 0 ? 'up' : item.delta < 0 ? 'down' : 'flat'} />
        </div>
        <div className="issue-rate">
          <span>问题退率</span>
          <strong className={isHighFrequency(item.rate) ? 'danger-text' : ''}>{item.rate == null ? '' : percent(item.rate)}</strong>
          <TrendBadge value={item.trendLabel} />
        </div>
        <div className="issue-progress">
          <div><StatusBadge value={item.status} /><span title={item.cleanSummary}>{item.cleanSummary || '本周概述待补充'}</span></div>
          <small>改善 SN：{item.improvementSn || '待填写'}</small>
        </div>
        <button className="edit-button" onClick={() => setEditing(item)}><Pencil size={16} />编辑</button>
        {item.status === '已解决' && <div className="resolved-check"><Check size={18} /></div>}
      </article>)}</div>
    </> : <div className="workspace-panel empty-state">当前筛选条件下暂无 TOP 问题</div>}
    {editing && <IssueEditor issue={editing} onSave={saveIssue} onClose={() => setEditing(null)} />}
  </div>;
}

function cleanIssueSummary(value: string) {
  return value
    .replace(/!\[[^\]]*\]\([^)]+\)/g, '')
    .replace(/\[@([^\]]+)\]\([^)]+\)/g, '@$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function formatIssueDelta(delta: number, previous: number) {
  if (previous === 0 && delta > 0) return '本周新增';
  if (delta > 0) return `较上周 +${delta}`;
  if (delta < 0) return `较上周 ${delta}`;
  return '与上周持平';
}

function IssueSparkline({ values, tone }: { values: number[]; tone: 'up' | 'down' | 'flat' }) {
  const width = 150;
  const height = 42;
  const max = Math.max(...values, 1);
  const points = values.map((value, index) => {
    const x = values.length <= 1 ? width / 2 : (index / (values.length - 1)) * width;
    const y = height - 5 - (value / max) * (height - 10);
    return `${x},${y}`;
  }).join(' ');
  const color = tone === 'up' ? '#ef5b6b' : tone === 'down' ? '#1eae83' : '#7c8ca3';
  return <svg className="issue-sparkline" viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`趋势数据：${values.join('、')}`}>
    <line x1="0" y1={height - 5} x2={width} y2={height - 5} stroke="#e9eef5" strokeWidth="1" />
    <polyline points={points} fill="none" stroke={color} strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
    {points && <circle cx={Number(points.split(' ').at(-1)?.split(',')[0])} cy={Number(points.split(' ').at(-1)?.split(',')[1])} r="3.5" fill="#fff" stroke={color} strokeWidth="2.5" />}
  </svg>;
}

function IssueInsight({ tone, label, title, detail }: { tone: 'red' | 'orange' | 'blue'; label: string; title: string; detail: string }) {
  return <div className={`issue-insight issue-insight-${tone}`}><span>{label}</span><strong>{title}</strong><p>{detail}</p></div>;
}

function IssueEditor({ issue, onSave, onClose }: { issue: TopIssue; onSave: (issue: TopIssue) => void | Promise<void>; onClose: () => void }) {
  const [draft, setDraft] = useState(issue);
  return <div className="drawer-backdrop" onClick={onClose}><aside className="drawer" onClick={(event) => event.stopPropagation()}><div className="drawer-head"><div><span>编辑问题</span><h3>{draft.product} · {draft.issue}</h3></div><button onClick={onClose}><X /></button></div><label className="form-field"><span>问题状态</span><select value={draft.status} onChange={(event) => setDraft({ ...draft, status: event.target.value as TopIssue['status'] })}>{['新增上榜', '长期存在', '已解决', '搁置', '分析中'].map((value) => <option key={value}>{value}</option>)}</select></label><label className="form-field"><span>本周概述</span><textarea rows={5} value={draft.summary} onChange={(event) => setDraft({ ...draft, summary: event.target.value })} /></label><label className="form-field"><span>改善 SN</span><input value={draft.improvementSn} onChange={(event) => setDraft({ ...draft, improvementSn: event.target.value })} /></label><label className="form-field"><span>备注</span><textarea rows={3} value={draft.note} onChange={(event) => setDraft({ ...draft, note: event.target.value })} /></label><button className="primary-button full" onClick={() => onSave(draft)}><Save size={17} />保存修改</button></aside></div>;
}

function SalesPage({ records, week, setWeek, sales, setSales, productMappings, showToast, backendOnline }: { records: AfterSalesRecordDto[]; week: string; setWeek: (week: string) => void; sales: WeeklySales; setSales: (sales: WeeklySales) => void; productMappings: ProductMappingDto[]; showToast: ShowToast; backendOnline: boolean }) {
  const { products: PRODUCTS, rules, subModels } = useContext(ProductCatalogContext);
  const [selfOperatedDraft, setSelfOperatedDraft] = useState<Record<string, string>>(() => Object.fromEntries(PRODUCTS.map((product) => [product, ''])));
  const [selfOperatedBySubModelDraft, setSelfOperatedBySubModelDraft] = useState<Record<string, Record<string, number>>>({});
  const [popDraft, setPopDraft] = useState<Record<string, string>>(() => Object.fromEntries(PRODUCTS.map((product) => [product, ''])));
  const [popBySubModelDraft, setPopBySubModelDraft] = useState<Record<string, Record<string, number>>>({});
  const [previews, setPreviews] = useState<Record<string, WeeklySalesPreviewItem>>({});
  const [availableWeeks, setAvailableWeeks] = useState<string[]>(() => [...WEEKS].sort().reverse());
  const [loadingWeek, setLoadingWeek] = useState(false);
  const [uploadingChannel, setUploadingChannel] = useState<'self' | 'pop' | null>(null);
  const [uploadPreviews, setUploadPreviews] = useState<Partial<Record<'self' | 'pop', SalesUploadPreview>>>({});
  const selfUploadRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!backendOnline) return;
    let active = true;
    getQualityFilterOptions()
      .then((result) => {
        if (!active) return;
        const nextWeeks = Array.from(new Set([
          ...result.weeks,
          ...Object.keys(sales),
          latestCompletedIsoWeek(),
        ])).sort().reverse();
        setAvailableWeeks(nextWeeks);
        if (nextWeeks[0] && week !== nextWeeks[0]) changeWeek(nextWeeks[0]);
      })
      .catch(() => {
        if (!active) return;
        const nextWeeks = Array.from(new Set([
          ...WEEKS,
          ...Object.keys(sales),
          latestCompletedIsoWeek(),
        ])).sort().reverse();
        setAvailableWeeks(nextWeeks);
        if (nextWeeks[0] && week !== nextWeeks[0]) changeWeek(nextWeeks[0]);
      });
    return () => {
      active = false;
    };
  }, [backendOnline]);

  useEffect(() => {
    if (!backendOnline) return;
    let active = true;
    setLoadingWeek(true);
    getWeeklySales(week)
      .then((items) => {
        if (!active) return;
        setSelfOperatedDraft(Object.fromEntries(items.map((item) => [item.productId, item.selfOperatedQuantity?.toString() ?? ''])));
        setSelfOperatedBySubModelDraft(Object.fromEntries(
          items
            .filter((item) => item.selfOperatedBySubModel)
            .map((item) => [item.productId, item.selfOperatedBySubModel as Record<string, number>]),
        ));
        setPopDraft(Object.fromEntries(items.map((item) => [item.productId, item.popQuantity?.toString() ?? ''])));
        setPopBySubModelDraft(Object.fromEntries(
          items
            .filter((item) => item.popBySubModel)
            .map((item) => [item.productId, item.popBySubModel as Record<string, number>]),
        ));
        setPreviews(Object.fromEntries(items.map((item) => [item.productId, item])));
      })
      .catch(() => {
        if (active) setPreviews({});
      })
      .finally(() => {
        if (active) setLoadingWeek(false);
      });
    return () => {
      active = false;
    };
  }, [backendOnline, week]);

  const changeWeek = (next: string) => {
    setWeek(next);
    setSelfOperatedDraft(Object.fromEntries(PRODUCTS.map((product) => [product, ''])));
    setSelfOperatedBySubModelDraft({});
    setPopDraft(Object.fromEntries(PRODUCTS.map((product) => [product, ''])));
    setPopBySubModelDraft({});
    setUploadPreviews({});
  };
  const weekFilledCount = (targetWeek: string) => PRODUCTS.filter((product) => sales[targetWeek]?.[product] != null).length;
  const weekStatus = (targetWeek: string) => {
    const filled = weekFilledCount(targetWeek);
    if (filled === PRODUCTS.length) return '已录入';
    if (filled > 0) return `已录 ${filled}/${PRODUCTS.length}`;
    return '待补充';
  };
  const visibleWeeks = availableWeeks;
  const currentWeekIndex = availableWeeks.indexOf(week);
  const goToWeek = (offset: number) => {
    const target = availableWeeks[currentWeekIndex + offset];
    if (target) changeWeek(target);
  };
  const copyPrevious = async () => {
    const previous = previousWeekValue(week);
    if (!availableWeeks.includes(previous)) {
      showToast('当前已经是售后数据中的最早周次');
      return;
    }
    try {
      const previousItems = backendOnline ? await getWeeklySales(previous) : null;
      const values = previousItems
        ? Object.fromEntries(previousItems.map((item) => [item.productId, item.salesQuantity]))
        : sales[previous] ?? {};
      const hasSales = PRODUCTS.some((product) => values[product] != null);
      if (!hasSales) {
        showToast(`${formatWeek(previous)}销量尚未录入，无法复制`, 'info');
        return;
      }
      setSelfOperatedDraft(Object.fromEntries(PRODUCTS.map((product) => [product, values[product]?.toString() ?? ''])));
      setSelfOperatedBySubModelDraft(previousItems
        ? Object.fromEntries(
            previousItems
              .filter(
                (item) =>
                  item.selfOperatedBySubModel &&
                  item.salesQuantity === item.selfOperatedQuantity,
              )
              .map((item) => [item.productId, item.selfOperatedBySubModel as Record<string, number>]),
          )
        : {});
      setPopDraft(Object.fromEntries(PRODUCTS.map((product) => [product, '0'])));
      setPopBySubModelDraft(Object.fromEntries(PRODUCTS.map((product) => [
        product,
        Object.fromEntries((subModels[product] ?? []).map((value) => [value, 0])),
      ])));
      showToast(`已把${formatWeek(previous)}京东自营销量复制到本周，请确认后保存`);
    } catch {
      showToast('读取上一周销量失败，请稍后重试', 'error');
    }
  };
  const save = async (overrides?: {
    selfDraft?: Record<string, string>;
    selfBySubModelDraft?: Record<string, Record<string, number>>;
    popDraft?: Record<string, string>;
    popBySubModelDraft?: Record<string, Record<string, number>>;
    uploadPreview?: SalesUploadPreview;
    auto?: boolean;
  }) => {
    const effectiveSelfDraft = overrides?.selfDraft ?? selfOperatedDraft;
    const effectiveSelfBySubModelDraft = overrides?.selfBySubModelDraft ?? selfOperatedBySubModelDraft;
    const effectivePopDraft = overrides?.popDraft ?? popDraft;
    const effectivePopBySubModelDraft = overrides?.popBySubModelDraft ?? popBySubModelDraft;
    const incompleteImports = [
      ...Object.values(uploadPreviews),
      ...(overrides?.uploadPreview ? [overrides.uploadPreview] : []),
    ].filter((preview): preview is SalesUploadPreview => Boolean(preview?.incompleteProductIds.length));
    if (incompleteImports.length) {
      const products = [...new Set(incompleteImports.flatMap((preview) => preview.incompleteProductIds))];
      showToast(`${products.join('、')} 仍有 SKU 未确定子型号，请补充映射或上传包含商品名称的报表后再保存`, 'error');
      return false;
    }
    const breakdown = Object.fromEntries(PRODUCTS.map((product) => {
      const selfOperatedQuantity = !effectiveSelfDraft[product] ? null : Math.max(0, Number(effectiveSelfDraft[product]));
      return [product, {
        selfOperatedQuantity,
        selfOperatedBySubModel: effectiveSelfBySubModelDraft[product],
        popQuantity: null,
        popBySubModel: undefined,
        salesQuantity: selfOperatedQuantity,
      }];
    })) as Record<string, { selfOperatedQuantity: number | null; selfOperatedBySubModel?: Record<string, number>; popQuantity: number | null; popBySubModel?: Record<string, number>; salesQuantity: number | null }>;
    const nextWeek = Object.fromEntries(PRODUCTS.map((product) => [product, breakdown[product].salesQuantity]));
    try {
      if (backendOnline) {
        const saved = await saveWeeklySales(week, { items: PRODUCTS.map((productId) => ({ productId, ...breakdown[productId] })) });
        setPreviews(Object.fromEntries(saved.map((item) => [item.productId, item])));
      }
      setSelfOperatedDraft(effectiveSelfDraft);
      setSelfOperatedBySubModelDraft(effectiveSelfBySubModelDraft);
      setPopDraft(effectivePopDraft);
      setPopBySubModelDraft(effectivePopBySubModelDraft);
      setSales({ ...sales, [week]: nextWeek });
      setUploadPreviews({});
      showToast(backendOnline
        ? `${formatWeek(week)}销量${overrides?.auto ? '已自动保存' : '已保存'}，相关指标已重新计算`
        : '演示模式：上传数据已暂存');
      return true;
    } catch {
      showToast('销量保存失败，请检查输入和本地服务', 'error');
      return false;
    }
  };

  const parseUpload = async (file: File, channel: 'self' | 'pop') => {
    setUploadingChannel(channel);
    try {
      const XLSX = await import('xlsx');
      const workbook = XLSX.read(await file.arrayBuffer(), { type: 'array' });
      const firstSheet = workbook.Sheets[workbook.SheetNames[0]];
      const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(firstSheet, { defval: '' });
      if (!rows.length) throw new Error('文件中没有数据');
      const skuColumn = findSalesImportColumn(rows[0], SALES_SKU_COLUMNS);
      const quantityColumn = findSalesImportColumn(rows[0], SALES_QUANTITY_COLUMNS);
      const descriptionColumns = findSalesImportColumns(rows[0], SALES_DESCRIPTION_COLUMNS);
      if (!skuColumn || !quantityColumn) {
        throw new Error(`报表必须包含 SKU 列（如 SKU、商品SKU）和销量列（如 ${SALES_QUANTITY_COLUMNS[0]}、销量）`);
      }
      const currentMappings = backendOnline
        ? (await getProductMappings()).items
        : productMappings;
      const skuToProduct = new Map<string, string>();
      currentMappings
        .filter((mapping) => mapping.enabled && mapping.aliasType === 'sku')
        .forEach((mapping) => mapping.aliasValue.split(/[;；]/u).forEach((alias) => {
          const normalizedAlias = normalizeJdSku(alias);
          if (normalizedAlias) skuToProduct.set(normalizedAlias, mapping.productId);
        }));
      Object.entries(LEGACY_SALES_SKU_PRODUCT).forEach(([sku, productId]) => {
        const normalizedSku = normalizeJdSku(sku);
        if (!skuToProduct.has(normalizedSku)) skuToProduct.set(normalizedSku, productId);
      });
      PRODUCT_SUBMODEL_RULES.forEach((rule) => {
        rule.jdSelfOperatedSkus.forEach((sku) => {
          skuToProduct.set(normalizeJdSku(sku), rule.productId);
        });
      });
      if (!skuToProduct.size) throw new Error('系统映射表中还没有启用的 SKU 映射，请先到“映射管理”登记 SKU');

      const {
        quantitiesByProduct,
        quantitiesBySubModel,
        recognizedRowCount,
        unknownSkus,
        unmatchedSubModelSkus,
        incompleteProductIds,
      } = aggregateJdSalesImport(
        rows.map((row) => ({
          sku: row[skuColumn],
          quantity: row[quantityColumn],
          descriptions: descriptionColumns.map((column) => row[column]),
        })),
        PRODUCTS,
        skuToProduct,
        configuredSubModelRules(currentMappings),
      );
      if (!recognizedRowCount) throw new Error('报表中没有匹配到任何已启用 SKU，未修改当前销量草稿');
      const nextValues = Object.fromEntries(PRODUCTS.map((product) => [
        product,
        String(quantitiesByProduct[product] ?? 0),
      ]));
      if (channel === 'self') setSelfOperatedDraft(nextValues);
      else setPopDraft(nextValues);
      const nextSubModelValues = Object.fromEntries(
        PRODUCTS.map((product) => [product, quantitiesBySubModel[product]]),
      );
      if (channel === 'self') setSelfOperatedBySubModelDraft(nextSubModelValues);
      else setPopBySubModelDraft(nextSubModelValues);
      setUploadPreviews((current) => ({
        ...current,
        [channel]: {
          channel,
          fileName: file.name,
          rowCount: rows.length,
          recognizedRowCount,
          unknownSkus,
          unmatchedSubModelSkus,
          incompleteProductIds,
          quantitiesByProduct,
          quantitiesBySubModel,
        },
      }));
      if (unmatchedSubModelSkus.length) {
        showToast(`${channel === 'self' ? '自营' : 'POP'}已纳入当前 ${PRODUCTS.length} 款 ${recognizedRowCount}/${rows.length} 行，但有 ${unmatchedSubModelSkus.length} 个 SKU 未确定子型号，已保留其他匹配结果`, 'error');
      } else {
        const preview: SalesUploadPreview = {
          channel,
          fileName: file.name,
          rowCount: rows.length,
          recognizedRowCount,
          unknownSkus,
          unmatchedSubModelSkus,
          incompleteProductIds,
          quantitiesByProduct,
          quantitiesBySubModel,
        };
        const nextSelf = channel === 'self' ? nextValues : selfOperatedDraft;
        const nextSelfSub = channel === 'self' ? nextSubModelValues : selfOperatedBySubModelDraft;
        const nextPop = channel === 'pop' ? nextValues : popDraft;
        const nextPopSub = channel === 'pop' ? nextSubModelValues : popBySubModelDraft;
        await save({ selfDraft: nextSelf, selfBySubModelDraft: nextSelfSub, popDraft: nextPop, popBySubModelDraft: nextPopSub, uploadPreview: preview, auto: true });
      }
    } catch (error) {
      showToast(error instanceof Error ? error.message : '销量报表解析失败', 'error');
    } finally {
      setUploadingChannel(null);
    }
  };
  const totalForProduct = (product: string) => {
    const selfValue = !selfOperatedDraft[product] ? null : Number(selfOperatedDraft[product]);
    return selfValue;
  };
  const draftSubModelRows = (product: string) =>
    (subModels[product] ?? []).map((subModel) => {
      const saved = previews[product]?.subModelSales?.find(
        (item) => item.subModel === subModel,
      );
      const selfTotal = selfOperatedDraft[product] === '' ? null : Number(selfOperatedDraft[product]);
      const popTotal = popDraft[product] === '' ? null : Number(popDraft[product]);
      const selfValues = selfOperatedBySubModelDraft[product];
      const popValues = popBySubModelDraft[product];
      const jdSelfOperated = selfValues && Object.prototype.hasOwnProperty.call(selfValues, subModel)
        ? selfValues[subModel]
        : selfTotal === 0 ? 0 : null;
      const jdPop = popValues && Object.prototype.hasOwnProperty.call(popValues, subModel)
        ? popValues[subModel]
        : popTotal === 0 ? 0 : null;
      const tmall = saved?.tmall ?? null;
      const douyin = saved?.douyin ?? null;
      const values = [jdSelfOperated, tmall, douyin];
      return {
        subModel,
        variantType: rules.find(
          (rule) => rule.productId === product && rule.subModel === subModel,
        )?.variantType ?? '标准款',
        jdSelfOperated,
        jdPop,
        tmall,
        douyin,
        total: values.some((value) => value == null)
          ? null
          : values.reduce<number>((sum, value) => sum + Number(value), 0),
      };
    });
  return <div className="light-page">
    <div className="sales-hero workspace-panel">
      <div><span className="eyebrow">OMNI-CHANNEL SALES MAPPING</span><h2>周销量与子型号映射</h2><p>京东只使用自营销量，自营即京东全部销量；天猫/抖音按数据库物料与套装组件归集。</p></div>
    </div>
    <div className="sales-period-panel workspace-panel">
      <div className="sales-period-summary">
        <span>本次销量录入周次</span>
        <div><strong>{week.slice(0, 4)} 年第 {Number(week.slice(-2))} 周</strong><em className={weekFilledCount(week) === PRODUCTS.length ? 'saved' : ''}>{weekStatus(week)}</em></div>
        <p>{formatIsoWeekRange(week)} · 下方上传的京东自营报表会写入这一周，POP 不参与统计</p>
      </div>
      <div className="sales-period-controls">
        <div className="sales-week-picker">
          <button className="week-step-button" disabled={currentWeekIndex >= availableWeeks.length - 1} onClick={() => goToWeek(1)} title="更早一周"><ChevronLeft size={17} /></button>
          <Select value={week} onChange={changeWeek} options={visibleWeeks.map((value) => ({ value, label: `${value.slice(0, 4)} · ${formatWeek(value)}（${formatIsoWeekRange(value)}）· ${weekStatus(value)}` }))} />
          <button className="week-step-button" disabled={currentWeekIndex <= 0} onClick={() => goToWeek(-1)} title="更新一周"><ChevronRight size={17} /></button>
        </div>
        <div className="sales-period-buttons">
          <button className="ghost-button light" onClick={copyPrevious}><RefreshCw size={16} />复制上周</button>
          <button className="primary-button" disabled={loadingWeek} onClick={() => void save()}><Save size={16} />{loadingWeek ? '读取中' : `保存到${formatWeek(week)}`}</button>
        </div>
      </div>
    </div>
    <div className="sales-upload-grid">
      <article className="sales-upload-card workspace-panel self-operated">
        <div className="sales-upload-icon"><UploadCloud size={22} /></div>
        <div><span>STEP 1 · 京东自营</span><h3>上传自营销量报表</h3><p>读取 SKU 和销量列，自动归集到产品及对应标准款/联名款子型号。</p><small>支持 .xlsx / .xls</small><b className="upload-week-chip">写入 {formatWeek(week)} · {formatIsoWeekRange(week)}</b></div>
        <button className="primary-button" disabled={uploadingChannel != null} onClick={() => selfUploadRef.current?.click()}><UploadCloud size={16} />{uploadingChannel === 'self' ? '解析中' : '上传自营报表'}</button>
        <input ref={selfUploadRef} className="hidden-file-input" type="file" accept=".xlsx,.xls" onChange={(event) => { const file = event.target.files?.[0]; if (file) void parseUpload(file, 'self'); event.currentTarget.value = ''; }} />
      </article>
    </div>
    {uploadPreviews.self && <section className="sales-upload-preview workspace-panel">
      <div className="panel-heading"><div><Check size={20} /><div><h3>报表识别预览</h3><p>以下结果只更新当前周的输入草稿，点击“保存到{formatWeek(week)}”后才会写入云端。</p></div></div></div>
      <div className="sales-upload-preview-grid">{(['self'] as const).map((channel) => {
        const preview = uploadPreviews[channel];
        if (!preview) return null;
        return <div key={channel}><strong>{channel === 'self' ? '京东自营' : '京东POP'} · {preview.fileName}</strong><span>纳入当前 {PRODUCTS.length} 款：{preview.recognizedRowCount}/{preview.rowCount} 行</span><span>归集：{PRODUCTS.map((product) => `${product} ${preview.quantitiesByProduct[product] ?? 0}`).join(' · ')}</span>{preview.unknownSkus.length > 0 && <em>未纳入当前 {PRODUCTS.length} 款（其他商品或未登记 SKU）：{preview.unknownSkus.slice(0, 8).join('、')}{preview.unknownSkus.length > 8 ? ` 等 ${preview.unknownSkus.length} 个` : ''}</em>}{preview.unmatchedSubModelSkus.length > 0 && <em>已识别产品、但未确定子型号：{preview.unmatchedSubModelSkus.slice(0, 8).join('、')}{preview.unmatchedSubModelSkus.length > 8 ? ` 等 ${preview.unmatchedSubModelSkus.length} 个` : ''}；为避免误归到标准款，当前不允许保存。</em>}</div>;
      })}</div>
    </section>}
    <section className="sales-ledger workspace-panel">
      <div className="sales-ledger-heading"><div><strong>产品 / 子型号销量明细</strong><span>数字为 {formatWeek(week)}；“—”表示该渠道尚未形成可核验的子型号映射</span></div><em>标准款与联名款分列归集</em></div>
      <div className="sales-ledger-scroll"><table><thead><tr><th>产品 / 子型号</th><th>类型</th><th>京东自营（全部）</th><th>天猫</th><th>抖音</th><th>全平台合计</th></tr></thead><tbody>{PRODUCTS.flatMap((product) => {
        const rows = draftSubModelRows(product);
        const jdTotal = totalForProduct(product);
        const sumChannel = (channel: 'tmall' | 'douyin') => rows.some((row) => row[channel] == null) ? null : rows.reduce((sum, row) => sum + Number(row[channel]), 0);
        const tmallTotal = sumChannel('tmall');
        const douyinTotal = sumChannel('douyin');
        const allTotal = jdTotal == null || tmallTotal == null || douyinTotal == null ? null : jdTotal + tmallTotal + douyinTotal;
        return [
          <tr className="sales-ledger-product" key={`${product}-product`}><td><strong>{product}</strong>{product === 'K5' && week >= K5_HIDE_START_WEEK && <small>W38起停追 · 保留销量原始记录</small>}<small>{loadingWeek ? '正在读取' : previews[product]?.revision ? '已保存' : '待保存'}</small></td><td><span className="sales-type-tag all">全部</span></td><td><input aria-label={`${product} 京东自营销量`} type="number" min="0" step="1" disabled={loadingWeek} value={selfOperatedDraft[product]} placeholder="自营" onChange={(event) => { setSelfOperatedDraft({ ...selfOperatedDraft, [product]: event.target.value }); setSelfOperatedBySubModelDraft((current) => { const next = { ...current }; delete next[product]; return next; }); }} /></td><td>{tmallTotal?.toLocaleString() ?? '—'}</td><td>{douyinTotal?.toLocaleString() ?? '—'}</td><td><strong>{allTotal?.toLocaleString() ?? '—'}</strong></td></tr>,
          ...rows.map((row) => <tr className="sales-ledger-submodel" key={`${product}-${row.subModel}`}><td><span>{displaySubModelName(row.subModel)}</span></td><td><span className={`sales-type-tag ${row.variantType === '联名款' ? 'collab' : 'standard'}`}>{row.variantType}</span></td><td>{row.jdSelfOperated?.toLocaleString() ?? '—'}</td><td>{row.tmall?.toLocaleString() ?? '—'}</td><td>{row.douyin?.toLocaleString() ?? '—'}</td><td><strong>{row.total?.toLocaleString() ?? '—'}</strong></td></tr>),
        ];
      })}</tbody></table></div>
    </section>
    <div className="formula-note"><ShieldCheck size={20} /><div><strong>系统统一计算口径</strong><span>京东只使用自营销量，自营即京东全部销量，POP 不参与看板统计；具体子型号按京东 SKU、猫/抖物料号及套装组件统一映射。</span></div></div>
  </div>;
}

function DataManagement({ sources, syncJobs, records, week, setWeek, sales, setSales, productMappings, showToast, backendOnline, onRefresh }: { sources: SourceConfigDto[]; syncJobs: SyncJobDto[]; records: AfterSalesRecordDto[]; week: string; setWeek: (week: string) => void; sales: WeeklySales; setSales: (sales: WeeklySales) => void; productMappings: ProductMappingDto[]; showToast: ShowToast; backendOnline: boolean; onRefresh: () => Promise<void> }) {
  const [queuedSourceIds, setQueuedSourceIds] = useState<Set<string>>(
    () => new Set(),
  );
  const [activeSyncSourceId, setActiveSyncSourceId] = useState('');
  const [showSyncHistory, setShowSyncHistory] = useState(false);
  const scheduledSyncIdsRef = useRef<Set<string>>(new Set());
  const syncQueueRef = useRef<Promise<void>>(Promise.resolve());
  const syncingSourceIds = new Set([
    ...queuedSourceIds,
    ...(activeSyncSourceId ? [activeSyncSourceId] : []),
  ]);
  const hasFreshServerJob = (sourceId: string) =>
    syncJobs.some(
      (job) =>
        job.sourceId === sourceId &&
        job.status === 'running' &&
        Date.now() - new Date(job.startedAt).getTime() < 15 * 60 * 1000,
    );
  const visibleSyncJobs = [
    ...Array.from(syncingSourceIds)
      .filter((sourceId) => !hasFreshServerJob(sourceId))
      .map((sourceId): SyncJobDto => {
        const source = sources.find((item) => item.id === sourceId);
        return {
          id: `local-running-${sourceId}`,
          sourceId,
          sourceName: source?.name ?? sourceId,
          status: 'running',
          countsVerified: false,
          totalCount: 0,
          insertedCount: 0,
          updatedCount: 0,
          failedCount: 0,
          startedAt: new Date().toISOString(),
        };
      }),
    ...syncJobs,
  ];
  const sync = (id: string, name: string) => {
    if (!backendOnline) {
      showToast('云端服务未连接，暂时无法触发同步', 'error');
      return;
    }
    if (scheduledSyncIdsRef.current.has(id)) return;

    scheduledSyncIdsRef.current.add(id);
    setQueuedSourceIds((current) => new Set(current).add(id));
    const operation = syncQueueRef.current.then(async () => {
      setQueuedSourceIds((current) => {
        const next = new Set(current);
        next.delete(id);
        return next;
      });
      setActiveSyncSourceId(id);
      try {
        const job = await triggerSourceSync(id);
        await onRefresh();
        const skippedCount = syncJobSkippedCount(job);
        if (job.status !== 'succeeded' || (job.countsVerified === true && job.failedCount > 0)) {
          showToast(`${name}同步未完成：${job.errorSummary || `有 ${job.failedCount.toLocaleString()} 条数据失败`}`, 'error');
        } else if (skippedCount) {
          showToast(`${name}同步完成：更新 ${job.updatedCount.toLocaleString()} 条，跳过 ${skippedCount.toLocaleString()} 条缺少必要字段的源记录`, 'info');
        } else {
          showToast(`${name}同步完成：更新 ${job.updatedCount.toLocaleString()} 条`, 'success');
        }
      } catch (error) {
        await onRefresh().catch(() => undefined);
        showToast(`${name}同步失败：${getErrorMessage(error, '请联系管理员检查云端数据源配置')}`, 'error');
      } finally {
        scheduledSyncIdsRef.current.delete(id);
        setActiveSyncSourceId('');
      }
    });
    syncQueueRef.current = operation.then(
      () => undefined,
      () => undefined,
    );
  };
  const openSource = (sourceUrl: string) => {
    window.open(sourceUrl, '_blank', 'noopener,noreferrer');
  };
  return <div className="light-page management-page"><SectionTitle title="销量录入" subtitle="京东仅录入自营销量，自营即京东全部销量；系统按 SKU 自动归集到各子型号" /><SalesPage records={records} week={week} setWeek={setWeek} sales={sales} setSales={setSales} productMappings={productMappings} showToast={showToast} backendOnline={backendOnline} /><div className="management-divider"><span>其他数据源管理</span></div><SectionTitle title="数据源" subtitle="2026 手柄、B9 散热器、BS3 散热器、FS68 键盘各自同步，成功即呈现；失败仅保留该来源上次成功的数据。各表分别展示同步状态和数据新鲜度。" /><div className="source-grid">{sources.filter((source) => !HIDDEN_SOURCE_CARD_IDS.has(source.id)).map((source) => {
    const sourceUrl = DATA_SOURCE_URLS[source.id];
    const syncSourceId = source.id;
    const isQueued = queuedSourceIds.has(syncSourceId);
    const isActive = activeSyncSourceId === syncSourceId;
    const hasRunningJob = hasFreshServerJob(syncSourceId);
    const isSyncing = isQueued || isActive || hasRunningJob;
    const displayStatus = source.status;
    const isStaleRunningStatus = displayStatus === '同步中' && !isSyncing;
    const syncStatusText = isQueued
      ? '排队中'
      : isActive || hasRunningJob
        ? '同步中'
        : isStaleRunningStatus
          ? '待重试'
          : source.syncOutcome === 'failed' ? '拉取失败' : source.syncOutcome === 'partial' ? '成功（部分跳过）' : source.freshness === 'stale' ? '待核对新鲜度' : source.freshness === 'unknown' ? '新鲜度待确认' : '已同步';
    const sourceStatusClass = isSyncing
      ? 'status-running'
      : displayStatus === '异常' || isStaleRunningStatus || source.freshness !== 'current' || source.syncOutcome === 'partial'
        ? 'status-error'
        : 'status-ok';
    return <article
      className={`source-card workspace-panel ${sourceUrl ? 'source-card-link' : ''}`}
      key={source.id}
      role={sourceUrl ? 'link' : undefined}
      tabIndex={sourceUrl ? 0 : undefined}
      aria-label={sourceUrl ? `打开数据源：${source.name}` : undefined}
      onClick={sourceUrl ? () => openSource(sourceUrl) : undefined}
      onKeyDown={sourceUrl ? (event) => {
        if (event.target !== event.currentTarget) return;
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          openSource(sourceUrl);
        }
      } : undefined}
    ><div className="source-icon">{source.id === 'sheet' ? <BarChart3 /> : <Database />}</div><div className="source-main"><span>{source.type}</span><div className="source-title"><h3>{source.name}</h3>{sourceUrl && <ExternalLink size={14} aria-hidden="true" />}</div><div className="source-meta"><span><i className={sourceStatusClass} />{syncStatusText}</span><span>{source.records.toLocaleString()} 条</span><span>最近尝试：{source.lastAttemptAt ? new Date(source.lastAttemptAt).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false }) : '历史未记录'}</span><span>最近成功：{source.lastSuccessAt ? new Date(source.lastSuccessAt).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false }) : source.lastSync || '尚未成功同步'}</span><span>最新业务日期：{source.latestBusinessDate || '来源未提供'}</span><span>{source.expectedFrequency || '更新频率待确认'}</span><span>{source.freshnessMessage}</span>{source.lastErrorSummary && <span>最近失败原因：{source.lastErrorSummary}</span>}</div></div><button className="primary-button" disabled={isSyncing} onClick={(event) => { event.stopPropagation(); sync(syncSourceId, source.name); }}><RefreshCw size={16} className={isActive ? 'spin' : ''} />{isQueued ? '排队中' : isSyncing ? '同步中' : '立即同步'}</button></article>;
  })}</div><article className={`workspace-panel history-panel ${showSyncHistory ? 'history-panel-expanded' : ''}`}><div className="panel-heading"><div><Activity size={20} /><div><h3>最近同步记录</h3><p>数据运维操作留痕</p></div></div><button className="history-toggle" aria-expanded={showSyncHistory} onClick={() => setShowSyncHistory((current) => !current)}>{showSyncHistory ? '收起' : `展开${visibleSyncJobs.length ? `（${visibleSyncJobs.length}）` : ''}`}<ChevronDown size={15} /></button></div>{showSyncHistory && (visibleSyncJobs.length === 0 ? <div className="history-empty">暂无同步记录</div> : visibleSyncJobs.map((job) => {
    const isQueued = job.id.startsWith('local-running-') && queuedSourceIds.has(job.sourceId);
    const skippedCount = syncJobSkippedCount(job);
    const statusText = isQueued
      ? '排队中'
      : job.status === 'succeeded'
        ? (skippedCount ? '成功（部分跳过）' : '成功')
        : job.status === 'failed'
          ? '失败'
          : '进行中';
    return <div className={`history-row history-${job.status}`} key={job.id}><div className="history-check">{job.status === 'succeeded' ? <Check size={14} /> : job.status === 'failed' ? <CircleX size={14} /> : <RefreshCw size={14} className={isQueued ? '' : 'spin'} />}</div><div><strong>{job.sourceName} · {syncJobCountLabel(job)}</strong><span>{job.finishedAt ? new Date(job.finishedAt).toLocaleString('zh-CN', { hour12: false }) : statusText}</span>{job.status === 'succeeded' && skippedCount ? <small>更新 {job.updatedCount.toLocaleString()} 条，跳过 {skippedCount.toLocaleString()} 条缺少必要字段的源记录</small> : null}{job.status === 'failed' && job.errorSummary ? <small>{job.errorSummary}</small> : null}</div><em>{statusText}</em></div>;
  }))}</article></div>;
}

function ProductMappingPage({ backendOnline, showToast }: { backendOnline: boolean; showToast: ShowToast }) {
  const [items, setItems] = useState<ProductMappingDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    if (!backendOnline) return;
    let active = true;
    setLoading(true);
    getProductMappings()
      .then((result) => {
        if (active) setItems(result.items);
      })
      .catch((error: unknown) => {
        if (active) showToast(getErrorMessage(error, '读取映射表失败'), 'error');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [backendOnline]);

  const updateItem = (id: string, patch: Partial<ProductMappingDto>) => {
    setItems((current: ProductMappingDto[]) => current.map((item: ProductMappingDto) => (
      item.id === id ? { ...item, ...patch } : item
    )));
    setDirty(true);
  };

  const addItem = () => {
    const nextOrder = items.reduce((max: number, item: ProductMappingDto) => Math.max(max, item.displayOrder), 0) + 1;
    setItems((current: ProductMappingDto[]) => [...current, {
      id: `draft-${Date.now()}`,
      productId: '',
      productName: '',
      aliasType: 'model',
      aliasValue: '',
      variantType: '标准版',
      isStandardVariant: true,
      enabled: true,
      displayOrder: nextOrder,
      note: '',
    }]);
    setDirty(true);
  };

  const removeDraft = (id: string) => {
    if (!id.startsWith('draft-')) {
      showToast('已有映射不会在此页面直接删除，请使用停用保留历史数据', 'info');
      return;
    }
    setItems((current: ProductMappingDto[]) => current.filter((item: ProductMappingDto) => item.id !== id));
    setDirty(true);
  };

  const save = async () => {
    setSaving(true);
    try {
      const result = await saveProductMappings({
        items: items.map((item: ProductMappingDto) => ({
          ...item,
          id: item.id.startsWith('draft-') ? undefined : item.id,
        })),
      });
      setItems(result.items);
      setDirty(false);
      showToast('映射配置已保存；历史数据未被删除');
    } catch (error: unknown) {
      showToast(getErrorMessage(error, '映射保存失败，请检查填写内容'), 'error');
    } finally {
      setSaving(false);
    }
  };

  if (!backendOnline || loading) {
    return <div className="light-page"><div className="workspace-panel mapping-empty"><RefreshCw size={20} className={loading ? 'spin' : ''} /><strong>{backendOnline ? '正在读取云端映射配置' : '等待云端数据连接'}</strong><span>页面只读取现有映射，不会因打开页面而修改云端数据。</span></div></div>;
  }

  return <div className="light-page mapping-page">
    <div className="mapping-hero workspace-panel">
      <div><span className="eyebrow">PRODUCT MAPPING REGISTRY</span><h2>产品映射表</h2><p>独立维护商品型号、子型号与 SKU 到产品族的归一化关系，保存后才会影响后续统计口径。</p></div>
      <div className="mapping-actions"><button className="ghost-button light" onClick={addItem}><Plus size={16} />新增映射</button><button className="primary-button" disabled={!dirty || saving} onClick={() => void save()}><Save size={16} />{saving ? '保存中' : '保存映射'}</button></div>
    </div>
    <div className="mapping-safety"><ShieldCheck size={18} /><span><strong>云端数据保护</strong>当前页面加载为只读；只有点击“保存映射”才会提交变更。停用会保留历史数据，不会删除售后明细。</span><em>{items.length} 条映射</em></div>
    <div className="workspace-panel mapping-table-panel">
      <table><thead><tr><th>产品 ID</th><th>展示名称</th><th>映射类型</th><th>映射值</th><th>版本标签</th><th>标准款</th><th>启用</th><th>备注</th><th>操作</th></tr></thead><tbody>
        {items.map((item: ProductMappingDto) => <tr key={item.id}>
          <td><input value={item.productId} placeholder="F5PRO" onChange={(event) => updateItem(item.id, { productId: event.target.value })} /></td>
          <td><input value={item.productName} placeholder="F5PRO" onChange={(event) => updateItem(item.id, { productName: event.target.value })} /></td>
          <td><select value={item.aliasType} onChange={(event) => updateItem(item.id, { aliasType: event.target.value as ProductMappingDto['aliasType'] })}><option value="model">商品型号</option><option value="subModel">商品子型号</option><option value="sku">SKU</option></select></td>
          <td><input value={item.aliasValue} placeholder="请输入型号或 SKU" onChange={(event) => updateItem(item.id, { aliasValue: event.target.value })} /></td>
          <td><select value={item.variantType} onChange={(event) => updateItem(item.id, { variantType: event.target.value as ProductMappingDto['variantType'], isStandardVariant: event.target.value !== '联名款' })}><option>标准版</option><option>颜色款</option><option>其他标准款</option><option>联名款</option></select></td>
          <td><span className={`mapping-tag ${item.isStandardVariant ? 'standard' : 'non-standard'}`}>{item.isStandardVariant ? '计入' : '不计入'}</span></td>
          <td><label className="mapping-toggle"><input type="checkbox" checked={item.enabled} onChange={(event) => updateItem(item.id, { enabled: event.target.checked })} /><span /></label></td>
          <td><input value={item.note} placeholder="可选备注" onChange={(event) => updateItem(item.id, { note: event.target.value })} /></td>
          <td><button className="icon-button" title="移除未保存行" onClick={() => removeDraft(item.id)}><X size={15} /></button></td>
        </tr>)}
      </tbody></table>
      {items.length === 0 && <div className="mapping-empty"><Boxes size={24} /><strong>暂无映射配置</strong><span>新增一条映射后再保存。</span></div>}
    </div>
  </div>;
}

function StatBox({ label, value, color }: { label: string; value: number; color: string }) { return <div className={`stat-box ${color}`}><span>{label}</span><strong>{value}</strong></div>; }
function StatusBadge({ value }: { value: string }) { return <span className={`status-badge status-${value}`}>{value}</span>; }
function TrendBadge({ value }: { value: string }) { return <em className={`trend-badge trend-${value}`}>{value}</em>; }
function CategoryBadge({ value }: { value: string }) { return <span className="category-badge"><i style={{ background: categoryColors[value] ?? '#71809b' }} />{value}</span>; }

const darkTooltipStyle = {
  background: '#152238',
  border: '1px solid #395070',
  borderRadius: 10,
  color: '#f4f7ff',
  fontSize: 12,
  fontWeight: 600,
  boxShadow: '0 14px 40px rgba(0,0,0,.4)',
};
const darkTooltipItemStyle = { color: '#eef4ff', fontSize: 12, fontWeight: 600 };
const darkTooltipLabelStyle = { color: '#b9c8dd', fontSize: 11, marginBottom: 4 };
const chartCursorStyle = { fill: 'rgba(79,124,255,.08)' };
const chartAxisTick = { fill: '#aebbd0', fontSize: 11 };
const darkLegendStyle = { color: '#b9c8dd', fontSize: 11 };
const lightTooltipStyle = {
  background: '#fff',
  border: '1px solid #dce4ef',
  borderRadius: 9,
  color: '#344157',
  fontSize: 11,
  boxShadow: '0 12px 30px rgba(42,61,94,.14)',
};
const issueTrendColors = ['#4f7cff', '#ef5b6b', '#8b67df', '#19a77e', '#f0a43c', '#16a0cf', '#d56ab3', '#6f7d91'];

export default App;

