import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  ChevronRight,
  Filter,
  RefreshCw,
  RotateCcw,
  ShoppingBag,
  Tags,
} from 'lucide-react';
import type {
  QualityFilterOptionsDto,
  ReturnHierarchyAnalysisDto,
  ReturnHierarchyCategoryDto,
  ReturnHierarchyNodeDto,
  ReturnHierarchyReasonDto,
} from '@shared/api.interface';
import {
  getQualityFilterOptions,
  getReturnHierarchyAnalysis,
} from '@/api';
import { HierarchyPanels } from './HierarchyPanels';
import { MultiSelectFilter } from './MultiSelectFilter';
import { ReturnAnalysisTable } from './ReturnAnalysisTable';
import type { ReturnAnalysisFilters, ReturnAnalysisPath } from './types';
import './ReturnAnalysisPage.css';

interface ReturnAnalysisPageProps {
  backendOnline: boolean;
}

function formatPercent(value: number | null): string {
  return value == null ? '—' : `${(value * 100).toFixed(2)}%`;
}

function formatWeek(week: string): string {
  return `${week} · 第${Number(week.slice(-2))}周`;
}

function createDefaultFilters(
  options: QualityFilterOptionsDto,
): ReturnAnalysisFilters {
  const platforms = options.platforms.filter((platform: string) =>
    ['京东', '抖音', '天猫'].includes(platform),
  );
  const afterSalesTypes = options.afterSalesTypes.includes('退货')
    ? ['退货']
    : options.afterSalesTypes.slice(0, 1);
  return {
    weeks: options.weeks.slice(0, 4),
    products: [...options.products],
    platforms: platforms.includes('京东') ? ['京东'] : platforms.slice(0, 1),
    afterSalesTypes,
  };
}

function ReturnAnalysisPage({ backendOnline }: ReturnAnalysisPageProps) {
  const [options, setOptions] = useState<QualityFilterOptionsDto | null>(null);
  const [draftFilters, setDraftFilters] =
    useState<ReturnAnalysisFilters | null>(null);
  const [filters, setFilters] = useState<ReturnAnalysisFilters | null>(null);
  const [analysis, setAnalysis] =
    useState<ReturnHierarchyAnalysisDto | null>(null);
  const [path, setPath] = useState<ReturnAnalysisPath>({
    category: '',
    reason: '',
    actualIssue: '',
  });
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string>('');

  useEffect(() => {
    if (!backendOnline) return;
    let active = true;
    void getQualityFilterOptions()
      .then((data: QualityFilterOptionsDto) => {
        if (!active) return;
        const initialFilters = createDefaultFilters(data);
        setOptions(data);
        setDraftFilters(initialFilters);
        setFilters(initialFilters);
      })
      .catch(() => {
        if (active) setError('筛选项读取失败，请确认本地服务已启动。');
      });
    return () => {
      active = false;
    };
  }, [backendOnline]);

  useEffect(() => {
    if (!filters) return;
    let active = true;
    setLoading(true);
    setError('');
    void getReturnHierarchyAnalysis({
      weeks: filters.weeks.join(','),
      products: filters.products.join(','),
      platforms: filters.platforms.join(','),
      afterSalesTypes: filters.afterSalesTypes.join(','),
    })
      .then((data: ReturnHierarchyAnalysisDto) => {
        if (!active) return;
        setAnalysis(data);
        const firstCategory = data.categories[0];
        setPath({
          category: firstCategory?.name ?? '',
          reason: firstCategory?.reasons[0]?.name ?? '',
          actualIssue: '',
        });
      })
      .catch(() => {
        if (active) setError('分级分析读取失败，请稍后重试。');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [filters]);

  const selectedNode = useMemo<ReturnHierarchyNodeDto | null>(() => {
    if (!analysis) return null;
    const category = analysis.categories.find(
      (item: ReturnHierarchyCategoryDto) => item.name === path.category,
    );
    const reason = category?.reasons.find(
      (item: ReturnHierarchyReasonDto) => item.name === path.reason,
    );
    const issue = reason?.actualIssues.find(
      (item: ReturnHierarchyNodeDto) => item.name === path.actualIssue,
    );
    return issue ?? reason ?? category ?? null;
  }, [analysis, path]);

  const updateDraft = (
    key: keyof ReturnAnalysisFilters,
    value: string[],
  ): void => {
    setDraftFilters((current: ReturnAnalysisFilters | null) =>
      current ? { ...current, [key]: value } : current,
    );
  };

  const applyFilters = (): void => {
    if (!draftFilters) return;
    setFilters({
      weeks: [...draftFilters.weeks],
      products: [...draftFilters.products],
      platforms: [...draftFilters.platforms],
      afterSalesTypes: [...draftFilters.afterSalesTypes],
    });
  };

  const resetFilters = (): void => {
    if (!options) return;
    const defaults = createDefaultFilters(options);
    setDraftFilters(defaults);
    setFilters(defaults);
  };

  const selectCategory = (value: string): void => {
    const category = analysis?.categories.find(
      (item: ReturnHierarchyCategoryDto) => item.name === value,
    );
    setPath({
      category: value,
      reason: category?.reasons[0]?.name ?? '',
      actualIssue: '',
    });
  };

  const selectReason = (value: string): void => {
    setPath((current: ReturnAnalysisPath) => ({
      category: current.category,
      reason: value,
      actualIssue: '',
    }));
  };

  const selectIssue = (value: string): void => {
    setPath((current: ReturnAnalysisPath) => ({
      ...current,
      actualIssue: current.actualIssue === value ? '' : value,
    }));
  };

  if (!backendOnline) {
    return (
      <div className="return-analysis-page">
        <div className="return-empty-state error">
          <AlertTriangle size={30} />
          <strong>本地数据服务尚未连接</strong>
          <span>页面不会使用演示数据，请先启动本地后端。</span>
        </div>
      </div>
    );
  }

  return (
    <div className="return-analysis-page">
      <section className="return-filter-panel">
        <div className="return-filter-intro">
          <span><Filter size={15} />分析范围</span>
          <strong>先筛选，再按三级路径追到原始明细</strong>
          <small>默认最近 4 周、全部产品、京东平台、退货记录</small>
        </div>
        {draftFilters && options ? (
          <div className="return-filter-controls">
            <MultiSelectFilter
              label="周次"
              options={options.weeks}
              value={draftFilters.weeks}
              onChange={(value: string[]) => updateDraft('weeks', value)}
              formatOption={formatWeek}
            />
            <MultiSelectFilter
              label="产品"
              options={options.products}
              value={draftFilters.products}
              onChange={(value: string[]) => updateDraft('products', value)}
            />
            <MultiSelectFilter
              label="平台"
              options={options.platforms.filter((item: string) =>
                ['京东', '抖音', '天猫'].includes(item),
              )}
              value={draftFilters.platforms}
              onChange={(value: string[]) => updateDraft('platforms', value)}
            />
            <MultiSelectFilter
              label="售后类型"
              options={options.afterSalesTypes}
              value={draftFilters.afterSalesTypes}
              onChange={(value: string[]) =>
                updateDraft('afterSalesTypes', value)
              }
            />
            <div className="return-filter-actions">
              <button type="button" className="secondary" onClick={resetFilters}>
                <RotateCcw size={14} />恢复默认
              </button>
              <button type="button" className="primary" onClick={applyFilters}>
                <RefreshCw size={14} />应用筛选
              </button>
            </div>
          </div>
        ) : null}
      </section>

      {error ? (
        <div className="return-error-strip">
          <AlertTriangle size={16} />{error}
        </div>
      ) : null}

      {analysis && filters ? (
        <>
          <section className="return-scope-strip">
            <div>
              <CheckCircle2 size={16} />
              <strong>当前口径</strong>
              <span>{filters.weeks.length} 个周次</span>
              <span>{filters.products.length} 个产品</span>
              <span>{filters.platforms.join('、')}</span>
              <span>{filters.afterSalesTypes.join('、')}</span>
            </div>
            <p>{analysis.salesSource.message}</p>
          </section>

          <section className="return-kpi-grid">
            <div>
              <span><Tags size={15} />问题数量</span>
              <strong>{analysis.summary.recordCount.toLocaleString('zh-CN')}</strong>
              <small>当前筛选命中的售后记录</small>
            </div>
            <div>
              <span><ShoppingBag size={15} />同期销量</span>
              <strong>
                {analysis.summary.sales == null
                  ? '—'
                  : analysis.summary.sales.toLocaleString('zh-CN')}
              </strong>
              <small>{analysis.salesSource.label}</small>
            </div>
            <div>
              <span><BarChart3 size={15} />整体问题退率</span>
              <strong>{formatPercent(analysis.summary.issueRate)}</strong>
              <small>问题数量 ÷ 当前筛选销量</small>
            </div>
            <div className="active-path-kpi">
              <span>当前路径</span>
              <strong>{selectedNode?.count.toLocaleString('zh-CN') ?? '—'}</strong>
              <small>
                {path.actualIssue || path.reason || path.category || '全部记录'}
                {' · '}问题退率 {formatPercent(selectedNode?.issueRate ?? null)}
              </small>
            </div>
          </section>

          <section className="return-path-bar">
            <button type="button" onClick={() => setPath({ category: '', reason: '', actualIssue: '' })}>
              全部记录
            </button>
            {path.category ? <><ChevronRight size={14} /><strong>{path.category}</strong></> : null}
            {path.reason ? <><ChevronRight size={14} /><strong>{path.reason}</strong></> : null}
            {path.actualIssue ? <><ChevronRight size={14} /><strong>{path.actualIssue}</strong></> : null}
            <span>点击任一节点联动下方明细</span>
          </section>

          {loading ? (
            <div className="return-loading-state">正在计算分级结构…</div>
          ) : (
            <HierarchyPanels
              categories={analysis.categories}
              selectedCategory={path.category}
              selectedReason={path.reason}
              selectedIssue={path.actualIssue}
              onCategorySelect={selectCategory}
              onReasonSelect={selectReason}
              onIssueSelect={selectIssue}
            />
          )}

          <ReturnAnalysisTable filters={filters} path={path} />
        </>
      ) : loading ? (
        <div className="return-loading-state">正在加载真实数据…</div>
      ) : null}
    </div>
  );
}

export default ReturnAnalysisPage;
