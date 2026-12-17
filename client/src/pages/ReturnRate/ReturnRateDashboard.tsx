import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  CircleAlert,
  Database,
  Gauge,
  Layers3,
  PackageSearch,
  TrendingDown,
  UploadCloud,
} from 'lucide-react';
import {
  CartesianGrid,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type {
  ReturnRateDimension,
  ReturnRateImportRowInput,
  ReturnRatePeriodDays,
  ReturnRateSnapshotDto,
  ReturnRateTrendSeriesV2Dto,
  ReturnRateTrendDto,
} from '@shared/api.interface';
import { RETURN_RATE_CUTOVER_WEEK } from '@shared/api.interface';
import {
  getReturnRateSnapshot,
  getReturnRateTrend,
  importReturnRatePeriod,
} from '@client/src/api';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  displayProductName,
  displaySubModelName,
} from '@client/src/lib/product-display';
import { parseReturnRateFilePreview } from './return-rate-import';
import ReturnRateTrendCard from './ReturnRateTrendCard';
import { visibleReturnRateVariants, type VariantVisibility } from './variant-visibility';
import { exceedsReturnRateThreshold, formatOfficialReturnRate } from '@shared/return-rate-policy';
import './return-rate-dashboard.css';

type ToastType = 'success' | 'error' | 'info';

interface ReturnRateDashboardProps {
  backendOnline: boolean;
  productNames?: ReadonlyMap<string, string>;
  navigateToData: () => void;
  showToast: (message: string, type?: ToastType) => void;
}

interface PendingReturnRateUpload {
  fileName: string;
  periodDays: ReturnRatePeriodDays;
  rows: ReturnRateImportRowInput[];
  exportedAt: Date | null;
  detectedWeek: string | null;
  targetWeek: string;
}

const ALL_PRODUCTS = '全部产品';
const ALL_SUBMODELS = '全部子型号';
const HIDDEN_RETURN_RATE_PRODUCTS = new Set(['L1', 'L2', 'LU1', 'LU2']);

function isVisibleReturnRateProduct(product: string): boolean {
  return !HIDDEN_RETURN_RATE_PRODUCTS.has(product.trim().toUpperCase());
}

function percent(value: number | null | undefined): string {
  return value == null ? '--' : formatOfficialReturnRate(value);
}

function weekLabel(week: string): string {
  const [year, weekNumber] = week.split('-W');
  return `${year}年 · 第${Number(weekNumber)}周`;
}

function weekDateRange(week: string): string {
  const [yearText, weekText] = week.split('-W');
  const year = Number(yearText);
  const weekNumber = Number(weekText);
  const januaryFourth = new Date(Date.UTC(year, 0, 4));
  const januaryFourthDay = januaryFourth.getUTCDay() || 7;
  const monday = new Date(januaryFourth);
  monday.setUTCDate(
    januaryFourth.getUTCDate() - januaryFourthDay + 1 + (weekNumber - 1) * 7,
  );
  const sunday = new Date(monday);
  sunday.setUTCDate(monday.getUTCDate() + 6);
  return `${monday.getUTCMonth() + 1}月${monday.getUTCDate()}日—${sunday.getUTCMonth() + 1}月${sunday.getUTCDate()}日`;
}

function exportedAtLabel(date: Date): string {
  const shanghai = new Date(date.getTime() + 8 * 60 * 60 * 1000);
  const pad = (value: number): string => String(value).padStart(2, '0');
  return `${shanghai.getUTCFullYear()}-${pad(shanghai.getUTCMonth() + 1)}-${pad(shanghai.getUTCDate())} ${pad(shanghai.getUTCHours())}:${pad(shanghai.getUTCMinutes())}`;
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
  const day = target.getUTCDay() || 7;
  target.setUTCDate(target.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(target.getUTCFullYear(), 0, 1));
  const weekNumber = Math.ceil(
    ((target.getTime() - yearStart.getTime()) / 86400000 + 1) / 7,
  );
  return `${target.getUTCFullYear()}-W${String(weekNumber).padStart(2, '0')}`;
}

function weeksFromCutover(): string[] {
  const currentWeek = isoWeek(new Date());
  let [yearText, numberText] = RETURN_RATE_CUTOVER_WEEK.split('-W');
  let year = Number(yearText);
  let weekNumber = Number(numberText);
  const previousWeek =
    weekNumber > 1
      ? `${year}-W${String(weekNumber - 1).padStart(2, '0')}`
      : `${year - 1}-W52`;
  const weeks: string[] = [previousWeek, RETURN_RATE_CUTOVER_WEEK];
  while (weeks.at(-1)! < currentWeek && weeks.length < 160) {
    weekNumber += 1;
    if (weekNumber > 53) {
      year += 1;
      weekNumber = 1;
    }
    weeks.push(`${year}-W${String(weekNumber).padStart(2, '0')}`);
  }
  return weeks;
}

const LegacyTrend = ({
  dashboard,
  selectedWeek,
}: {
  dashboard: ReturnRateTrendDto;
  selectedWeek: string;
}) => (
  <section className="section-block return-rate-legacy-section">
    <div className="return-rate-section-heading">
      <div>
        <span>HISTORICAL VIEW</span>
        <h2>42周及以前 · 标准版品退率周趋势</h2>
        <p>
          沿用原有口径，仅纳入 SKU=标准版 的记录，不与新版7天/30天文件混算。
        </p>
      </div>
      <div className="return-rate-history-badge">历史逻辑已锁定</div>
    </div>
    <div className="return-rate-chart-grid">
      {dashboard.series
        .filter((series) => isVisibleReturnRateProduct(series.product))
        .map((series: ReturnRateTrendDto['series'][number]) => {
        const points = series.points
          .filter((point) => point.week <= selectedWeek)
          .map((point) => ({
            ...point,
            weekLabel: `W${Number(point.week.slice(-2))}`,
            ratePercent:
              point.rate == null ? null : Number((point.rate * 100).toFixed(3)),
          }));
        const latest = [...points]
          .reverse()
          .find((point) => point.ratePercent != null);
        const thresholdPercent =
          series.threshold == null ? null : series.threshold * 100;
        return (
          <article
            className="chart-card return-rate-chart-card"
            key={series.product}
          >
            <div className="return-rate-card-head">
              <div>
                <span>STANDARD EDITION</span>
                <h3>{series.product}</h3>
              </div>
              <div>
                <small>截至所选周</small>
                <strong>{percent(latest?.rate ?? null)}</strong>
              </div>
            </div>
            <ResponsiveContainer width="100%" height={300}>
              <LineChart
                data={points}
                margin={{ top: 28, right: 20, left: -8 }}
              >
                <CartesianGrid
                  stroke="#2b3b56"
                  strokeDasharray="4 4"
                  vertical={false}
                />
                <XAxis dataKey="weekLabel" stroke="#71839f" fontSize={10} />
                <YAxis
                  stroke="#71839f"
                  fontSize={10}
                  tickFormatter={(value: number) => `${value.toFixed(1)}%`}
                />
                <Tooltip
                  formatter={(value: number) => `${Number(value).toFixed(2)}%`}
                  contentStyle={{
                    background: '#111d32',
                    border: '1px solid #30405b',
                    borderRadius: 10,
                  }}
                />
                {thresholdPercent != null && (
                  <ReferenceLine
                    y={thresholdPercent}
                    stroke="#ff5e6d"
                    label={{
                      value: `红线 ${thresholdPercent.toFixed(2)}%`,
                      fill: '#ff7a88',
                      fontSize: 10,
                    }}
                  />
                )}
                <Line
                  type="monotone"
                  dataKey="ratePercent"
                  name="标准版品退率"
                  stroke="#4f7cff"
                  strokeWidth={3}
                  connectNulls={false}
                />
              </LineChart>
            </ResponsiveContainer>
          </article>
        );
        })}
    </div>
  </section>
);

const ReturnRateDashboard: React.FC<ReturnRateDashboardProps> = ({
  backendOnline,
  productNames,
  navigateToData,
  showToast,
}) => {
  const [visibilityByKey, setVisibilityByKey] = useState<Record<string, VariantVisibility>>({});
  const [legacyDashboard, setLegacyDashboard] =
    useState<ReturnRateTrendDto | null>(null);
  const [snapshot, setSnapshot] = useState<ReturnRateSnapshotDto | null>(null);
  const [comparisonSnapshot, setComparisonSnapshot] =
    useState<ReturnRateSnapshotDto | null>(null);
  const [selectedWeek, setSelectedWeek] = useState<string>(
    RETURN_RATE_CUTOVER_WEEK,
  );
  const initialWeekResolved = useRef(false);
  const [periodDays, setPeriodDays] = useState<ReturnRatePeriodDays>(30);
  const [dimension, setDimension] = useState<ReturnRateDimension>('spu');
  const [product, setProduct] = useState<string>(ALL_PRODUCTS);
  const [subModel, setSubModel] = useState<string>(ALL_SUBMODELS);
  const [legacyProduct, setLegacyProduct] = useState<string>('');
  const [loading, setLoading] = useState<boolean>(false);
  const [uploading, setUploading] = useState<ReturnRatePeriodDays | null>(null);
  const [pendingUpload, setPendingUpload] =
    useState<PendingReturnRateUpload | null>(null);
  const [refreshVersion, setRefreshVersion] = useState<number>(0);
  const sevenDayInput = useRef<HTMLInputElement>(null);
  const thirtyDayInput = useRef<HTMLInputElement>(null);
  const isLegacy = selectedWeek < RETURN_RATE_CUTOVER_WEEK;

  useEffect(() => {
    if (!backendOnline) return;
    let active = true;
    getReturnRateTrend({ products: legacyProduct || undefined })
      .then((result: ReturnRateTrendDto) => {
        if (!active) return;
        setLegacyDashboard(result);
      })
      .catch(() => {
        if (active) setLegacyDashboard(null);
      });
    return () => {
      active = false;
    };
  }, [backendOnline, legacyProduct]);

  useEffect(() => {
    if (!backendOnline || isLegacy) return;
    let active = true;
    setLoading(true);
    const commonParams = {
      week: selectedWeek,
      dimension,
      product: product === ALL_PRODUCTS ? undefined : product,
      subModel: subModel === ALL_SUBMODELS ? undefined : subModel,
    };
    Promise.all([
      getReturnRateSnapshot({ ...commonParams, periodDays }),
      getReturnRateSnapshot({
        ...commonParams,
        periodDays: periodDays === 7 ? 30 : 7,
      }).catch(() => null),
    ])
      .then(([result, comparison]) => {
        if (!active) return;
        if (!initialWeekResolved.current) {
          const latestImport = result.imports
            .filter((item) => item.records > 0)
            .sort((left, right) => right.week.localeCompare(left.week))[0];
          if (latestImport) {
            setSelectedWeek(latestImport.week);
            if (!result.imports.some((item) => item.week === latestImport.week && item.periodDays === periodDays)) {
              setPeriodDays(latestImport.periodDays);
            }
          }
          initialWeekResolved.current = true;
        }
        setSnapshot(result);
        setComparisonSnapshot(comparison);
      })
      .catch(() => {
        if (!active) return;
        setSnapshot(null);
        setComparisonSnapshot(null);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [
    backendOnline,
    dimension,
    isLegacy,
    periodDays,
    product,
    refreshVersion,
    selectedWeek,
    subModel,
  ]);

  const weekOptions = useMemo<string[]>(() => {
    const legacyWeeks = legacyDashboard?.availableWeeks ?? [];
    const uploadWeeks = snapshot?.filters.availableWeeks ?? [];
    return Array.from(
      new Set([...legacyWeeks, ...weeksFromCutover(), ...uploadWeeks]),
    ).sort((left: string, right: string) => right.localeCompare(left));
  }, [legacyDashboard?.availableWeeks, snapshot?.filters.availableWeeks]);

  const productOptions = (
    isLegacy
      ? (legacyDashboard?.availableProducts ?? [])
      : (snapshot?.filters.availableProducts ?? [])
  ).filter(isVisibleReturnRateProduct);
  const subModelOptions = useMemo<string[]>(() => {
    const byProduct = snapshot?.filters.subModelsByProduct ?? {};
    if (product !== ALL_PRODUCTS) return byProduct[product] ?? [];
    return Array.from(
      new Set(
        Object.entries(byProduct)
          .filter(([productId]) => isVisibleReturnRateProduct(productId))
          .flatMap(([, subModels]) => subModels),
      ),
    ).sort();
  }, [product, snapshot?.filters.subModelsByProduct]);
  const trendSeries = (snapshot?.series ?? []).filter(
    (series) =>
      isVisibleReturnRateProduct(series.product) &&
      isVisibleReturnRateProduct(series.label),
  );
  const visibilityFor = (key: string): VariantVisibility => visibilityByKey[key] ?? { standard: true, collaboration: true };
  const overThresholdCount = trendSeries.reduce((sum, series) => sum + visibleReturnRateVariants(series, visibilityFor(series.key))
    .filter((item) => exceedsReturnRateThreshold(item.points.find((point) => point.week === selectedWeek)?.returnRate, series.threshold)).length, 0);
  const comparisonSeriesByKey = useMemo(
    () =>
      new Map(
        (comparisonSnapshot?.series ?? []).map((series) => [
          series.key,
          series,
        ]),
      ),
    [comparisonSnapshot?.series],
  );

  const handleUploadSelection = async (
    file: File | undefined,
    uploadPeriod: ReturnRatePeriodDays,
  ): Promise<void> => {
    if (!file) return;
    setUploading(uploadPeriod);
    try {
      const preview = await parseReturnRateFilePreview(file, uploadPeriod);
      const detectedWeek = preview.detectedWeek;
      setPendingUpload({
        fileName: file.name,
        periodDays: uploadPeriod,
        rows: preview.rows,
        exportedAt: preview.exportedAt,
        detectedWeek,
        // The dashboard week is the source of truth for an upload. The
        // workbook's created date is only used as a review hint below; it
        // must never silently move the data to another week.
        targetWeek:
          selectedWeek >= RETURN_RATE_CUTOVER_WEEK ? selectedWeek : '',
      });
    } catch (error) {
      showToast(
        error instanceof Error ? error.message : '品退率文件解析失败',
        'error',
      );
    } finally {
      setUploading(null);
      if (sevenDayInput.current) sevenDayInput.current.value = '';
      if (thirtyDayInput.current) thirtyDayInput.current.value = '';
    }
  };

  const confirmUpload = async (): Promise<void> => {
    if (!pendingUpload?.targetWeek) return;
    const upload = pendingUpload;
    setUploading(upload.periodDays);
    try {
      const result = await importReturnRatePeriod({
        week: upload.targetWeek,
        periodDays: upload.periodDays,
        fileName: upload.fileName,
        rows: upload.rows,
      });
      const ignoredMessage = result.unmappedSkuCodes.length
        ? `；${result.unmappedSkuCodes.length}个SKU未映射`
        : '';
      showToast(
        `${weekLabel(upload.targetWeek)} ${upload.periodDays}天口径已保存${result.importedRows}条${ignoredMessage}`,
        result.unmappedSkuCodes.length ? 'info' : 'success',
      );
      setPendingUpload(null);
      setSelectedWeek(upload.targetWeek);
      setPeriodDays(upload.periodDays);
      setRefreshVersion((current: number) => current + 1);
    } catch (error) {
      showToast(
        error instanceof Error ? error.message : '品退率文件导入失败',
        'error',
      );
    } finally {
      setUploading(null);
    }
  };

  if (!backendOnline) {
    return (
      <div className="return-rate-empty-state">
        <Database size={32} />
        <strong>后端服务尚未连接</strong>
        <span>连接恢复后即可读取历史品退率和每周上传文件。</span>
      </div>
    );
  }

  return (
    <div className="return-rate-dashboard-v2">
      <div className="return-rate-v2-toolbar">
        <div className="return-rate-toolbar-copy">
          <TrendingDown size={20} />
          <div>
            <strong>京东品退率</strong>
            <span>43周起按产品分组查看原始SKU独立曲线；历史周保留旧快照</span>
          </div>
        </div>
        <div className="return-rate-filter-grid">
          <Select
            value={selectedWeek}
            onValueChange={(week) => {
              initialWeekResolved.current = true;
              setSelectedWeek(week);
            }}
          >
            <SelectTrigger className="return-rate-select">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {weekOptions.map((week: string) => (
                <SelectItem value={week} key={week}>
                  {weekLabel(week)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select
            value={isLegacy ? legacyProduct : product}
            onValueChange={(value: string) => {
              if (isLegacy) {
                setLegacyProduct(value);
                return;
              }
              setProduct(value);
              setSubModel(ALL_SUBMODELS);
            }}
          >
            <SelectTrigger className="return-rate-select">
              <SelectValue placeholder={ALL_PRODUCTS} />
            </SelectTrigger>
            <SelectContent>
              {!isLegacy && (
                <SelectItem value={ALL_PRODUCTS}>{ALL_PRODUCTS}</SelectItem>
              )}
              {productOptions.map((value: string) => (
                <SelectItem value={value} key={value}>
                  {isLegacy ? value : productNames?.get(value) ?? displayProductName(value)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {!isLegacy && dimension === 'sku' && (
            <Select value={subModel} onValueChange={setSubModel}>
              <SelectTrigger className="return-rate-select">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL_SUBMODELS}>{ALL_SUBMODELS}</SelectItem>
                {subModelOptions.map((value: string) => (
                  <SelectItem value={value} key={value}>
                    {displaySubModelName(value)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </div>
      </div>

      {isLegacy ? (
        legacyDashboard?.series.length ? (
          <LegacyTrend
            dashboard={legacyDashboard}
            selectedWeek={selectedWeek}
          />
        ) : (
          <div className="return-rate-empty-state">
            <TrendingDown size={32} />
            <strong>尚未同步历史品退率</strong>
            <Button onClick={navigateToData}>前往数据管理</Button>
          </div>
        )
      ) : (
        <>
          <div className="return-rate-mode-bar">
            <div className="return-rate-mode-group">
              <span>统计周期</span>
              {([7, 30] as ReturnRatePeriodDays[]).map(
                (value: ReturnRatePeriodDays) => (
                  <Button
                    key={value}
                    variant={periodDays === value ? 'default' : 'outline'}
                    size="sm"
                    onClick={() => setPeriodDays(value)}
                  >
                    {value}天
                  </Button>
                ),
              )}
            </div>
            <div className="return-rate-mode-group">
              <span>统计维度</span>
              {(['spu', 'sku'] as ReturnRateDimension[]).map(
                (value: ReturnRateDimension) => (
                  <Button
                    key={value}
                    variant={dimension === value ? 'default' : 'outline'}
                    size="sm"
                    onClick={() => {
                      setDimension(value);
                      setSubModel(ALL_SUBMODELS);
                    }}
                  >
                    {value === 'spu'
                      ? '按产品分组'
                      : '按原始SKU'}
                  </Button>
                ),
              )}
            </div>
            <div className="return-rate-upload-actions">
              <input
                ref={sevenDayInput}
                type="file"
                accept=".xlsx,.xls,.csv"
                hidden
                onChange={(event: React.ChangeEvent<HTMLInputElement>) =>
                  void handleUploadSelection(event.target.files?.[0], 7)
                }
              />
              <input
                ref={thirtyDayInput}
                type="file"
                accept=".xlsx,.xls,.csv"
                hidden
                onChange={(event: React.ChangeEvent<HTMLInputElement>) =>
                  void handleUploadSelection(event.target.files?.[0], 30)
                }
              />
              <Button
                variant="outline"
                size="sm"
                disabled={uploading != null || isLegacy}
                onClick={() => sevenDayInput.current?.click()}
              >
                <UploadCloud />
                {uploading === 7 ? '导入中' : '上传7天表'}
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={uploading != null || isLegacy}
                onClick={() => thirtyDayInput.current?.click()}
              >
                <UploadCloud />
                {uploading === 30 ? '导入中' : '上传30天表'}
              </Button>
              <span className="return-rate-upload-hint">
                上传数据将登记到当前选中的周次；文件生成日期仅用于核对
              </span>
            </div>
          </div>

          <div
            className="return-rate-kpi-grid"
            data-ai-section-type="card-stat"
          >
            <div>
              <Activity />
              <span>当前周次</span>
              <strong>{weekLabel(selectedWeek)}</strong>
            </div>
            <div>
              <PackageSearch />
              <span>SKU数量</span>
              <strong>{snapshot?.totals.skus ?? 0}</strong>
            </div>
            <div>
              <Layers3 />
              <span>产品型号数量</span>
              <strong>{snapshot?.totals.spus ?? 0}</strong>
            </div>
            <div>
              <CircleAlert />
              <span>超红线原始SKU数（当前可见）</span>
              <strong>{loading ? '—' : overThresholdCount}</strong>
            </div>
          </div>

          <section className="section-block">
            <div className="return-rate-section-heading">
              <div>
                <span>{dimension.toLocaleUpperCase()} RETURN RATE</span>
                <h2>{periodDays}天口径 · 产品型号品退率周趋势</h2>
                <p>
                  标准款及联名款的原始SKU分别展示；红线数量随下方曲线开关同步变化，缺失周留白。
                </p>
              </div>
              <div className="return-rate-count-badge">
                {trendSeries.length}张趋势图
              </div>
            </div>
            {loading ? (
              <div className="return-rate-empty-state">正在读取品退率数据…</div>
            ) : trendSeries.length === 0 ? (
              <div className="return-rate-empty-state">
                <UploadCloud size={32} />
                <strong>当前周次还没有{periodDays}天口径数据</strong>
                <span>
                  请上传京东后台导出的表格；重复上传只覆盖当前周次和当前口径。
                </span>
              </div>
            ) : (
              <div className="return-rate-chart-grid">
                {trendSeries.map((series) => (
                  <ReturnRateTrendCard
                    key={`${series.key}:${periodDays}`}
                    series={series}
                    comparisonSeries={comparisonSeriesByKey.get(series.key)}
                    selectedWeek={selectedWeek}
                    periodDays={periodDays}
                    visibility={visibilityFor(series.key)}
                    onVisibilityChange={(value) => setVisibilityByKey((current) => ({ ...current, [series.key]: value }))}
                  />
                ))}
              </div>
            )}
          </section>
          <div className="return-rate-formula-note">
            <Gauge size={18} />
            <div className="return-rate-formula-copy">
              <strong>统计口径</strong>
              <span>
                京东自营后台直接导出的官方品退率；不使用本系统售后数量与周销量重算
              </span>
              <span>
                官方周期：7天为T-8至T-2，30天为T-31至T-2；分子及7天分母的完整定义待官方说明核验。
              </span>
              <span>
                页面读取京东导出的品退率，不用本系统的周退换货与周销量重新计算；
                产品只用于分组；每个原始SKU独立展示，不平均、不合成跨款式SPU率。
              </span>
              <span>
                新数据从{weekLabel(RETURN_RATE_CUTOVER_WEEK)}开始生效；42周及以前始终读取旧快照，不会被后续上传或同步覆盖。
              </span>
            </div>
          </div>
        </>
      )}
      <Dialog
        open={pendingUpload != null}
        onOpenChange={(open) => {
          if (!open && uploading == null) setPendingUpload(null);
        }}
      >
        <DialogContent className="return-rate-upload-dialog">
          <DialogHeader>
            <DialogTitle>确认上传归属周</DialogTitle>
            <DialogDescription>
              文件目前只完成解析，点击“确认写入”后才会保存到当前选中的周次。
            </DialogDescription>
          </DialogHeader>
          {pendingUpload && (
            <>
              <dl className="return-rate-upload-summary">
                <div>
                  <dt>文件</dt>
                  <dd>{pendingUpload.fileName}</dd>
                </div>
                <div>
                  <dt>统计口径</dt>
                  <dd>{pendingUpload.periodDays}天</dd>
                </div>
                <div>
                  <dt>有效数据</dt>
                  <dd>{pendingUpload.rows.length}条</dd>
                </div>
                <div>
                  <dt>报表生成时间</dt>
                  <dd>
                    {pendingUpload.exportedAt
                      ? exportedAtLabel(pendingUpload.exportedAt)
                      : '文件未提供'}
                  </dd>
                </div>
              </dl>
              {pendingUpload.detectedWeek ? (
                <div
                  className={`return-rate-week-detection ${
                    pendingUpload.detectedWeek < RETURN_RATE_CUTOVER_WEEK
                      ? 'is-error'
                      : 'is-success'
                  }`}
                >
                  <CircleAlert size={18} />
                  <span>
                    {pendingUpload.detectedWeek < RETURN_RATE_CUTOVER_WEEK
                      ? `识别到${weekLabel(pendingUpload.detectedWeek)}。42周及以前保留旧版数据，不能通过新版上传。`
                      : `文件生成时间对应${weekLabel(pendingUpload.detectedWeek)}（${weekDateRange(pendingUpload.detectedWeek)}），仅供核对；实际将按当前选中的周次写入。`}
                  </span>
                </div>
              ) : (
                <div className="return-rate-week-detection is-warning">
                  <CircleAlert size={18} />
                  <span>
                    文件没有可识别的生成日期，请根据下方日期范围选择归属周。
                  </span>
                </div>
              )}
              <label className="return-rate-upload-week-field">
                <span>本次数据写入周次（跟随当前选择）</span>
                <Select
                  value={pendingUpload.targetWeek}
                  onValueChange={(targetWeek) =>
                    setPendingUpload((current) =>
                      current ? { ...current, targetWeek } : current,
                    )
                  }
                  disabled
                >
                  <SelectTrigger className="return-rate-upload-week-select">
                    <SelectValue placeholder="请选择归属周" />
                  </SelectTrigger>
                  <SelectContent>
                    {weekOptions
                      .filter((week) => week >= RETURN_RATE_CUTOVER_WEEK)
                      .map((week) => (
                        <SelectItem value={week} key={week}>
                          {weekLabel(week)} · {weekDateRange(week)}
                        </SelectItem>
                      ))}
                  </SelectContent>
                </Select>
              </label>
              {pendingUpload.detectedWeek &&
                pendingUpload.targetWeek &&
                pendingUpload.detectedWeek !== pendingUpload.targetWeek && (
                  <p className="return-rate-upload-mismatch">
                    文件生成日期与当前选择的周次不同；确认后仍会写入当前选择的周次。
                  </p>
                )}
              <p className="return-rate-upload-replace-note">
                确认后会替换所选周次的{pendingUpload.periodDays}
                天口径数据；其他口径及其他历史周不受影响。
              </p>
            </>
          )}
          <DialogFooter>
            <Button
              variant="outline"
              disabled={uploading != null}
              onClick={() => setPendingUpload(null)}
            >
              取消
            </Button>
            <Button
              disabled={
                !pendingUpload?.targetWeek ||
                uploading != null ||
                (pendingUpload.detectedWeek != null &&
                  pendingUpload.detectedWeek < RETURN_RATE_CUTOVER_WEEK)
              }
              onClick={() => void confirmUpload()}
            >
              {uploading != null ? '写入中…' : '确认写入'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default ReturnRateDashboard;
