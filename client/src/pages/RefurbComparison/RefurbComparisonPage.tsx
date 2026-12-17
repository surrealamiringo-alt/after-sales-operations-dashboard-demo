import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { CircleAlert, RefreshCw, Search, Sparkles } from 'lucide-react';
import type {
  RefurbComparisonDto,
  RefurbComparisonIssueDto,
} from '@shared/api.interface';
import {
  getRefurbComparison,
  saveRefurbIssueMapping,
  triggerSourceSync,
} from '@/api';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { displaySubModelName } from '@/lib/product-display';
import RefurbComparisonTable from './RefurbComparisonTable';
import './refurb-comparison.css';

const pct = (value: number) =>
  `${(value * 100).toFixed(value >= 0.1 ? 1 : 2)}%`;
const integer = new Intl.NumberFormat('zh-CN');
export default function RefurbComparisonPage({
  backendOnline,
}: {
  backendOnline: boolean;
}) {
  const [data, setData] = useState<RefurbComparisonDto | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [week, setWeek] = useState('');
  const [product, setProduct] = useState('全部产品');
  const [sku, setSku] = useState('全部子型号');
  const [category, setCategory] = useState('全部类别');
  const [view, setView] = useState('all');
  const [keyword, setKeyword] = useState('');

  const requestData = useCallback(
    () =>
      getRefurbComparison({
        weeks: week || undefined,
        products: product === '全部产品' ? undefined : product,
        sku: sku === '全部子型号' ? undefined : sku,
        category,
      }),
    [week, product, sku, category],
  );

  const load = useCallback(async () => {
    if (!backendOnline) return;
    setLoading(true);
    setError('');
    try {
      setData(await requestData());
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '对照数据加载失败');
    } finally {
      setLoading(false);
    }
  }, [backendOnline, requestData]);

  const refresh = useCallback(async () => {
    if (!backendOnline) return;
    setLoading(true);
    setError('');
    try {
      await triggerSourceSync('refurb-sheet');
      setData(await requestData());
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '翻新明细同步失败');
    } finally {
      setLoading(false);
    }
  }, [backendOnline, requestData]);

  const saveIssueMapping = useCallback(
    async (row: RefurbComparisonIssueDto, targetLabels: string[]) => {
      const sourceLabel =
        row.refurbishmentDescriptions[0] ?? row.rawDescriptions[0];
      if (!sourceLabel) throw new Error('当前记录缺少可匹配的翻新问题标签');
      await saveRefurbIssueMapping({
        product: row.product,
        sourceLabel,
        targetLabels,
      });
      setData(await requestData());
    },
    [requestData],
  );

  useEffect(() => {
    void load();
  }, [load]);

  const subModelOptions = useMemo(() => {
    const byProduct = data?.filters.subModelsByProduct ?? {};
    if (product === '全部产品') return [];
    return Array.from(new Set(byProduct[product] ?? []));
  }, [data, product]);

  useEffect(() => {
    if (sku !== '全部子型号' && !subModelOptions.includes(sku)) {
      setSku('全部子型号');
    }
  }, [sku, subModelOptions]);

  const filteredRows = useMemo(() => {
    const query = keyword.trim().toLocaleLowerCase();
    return (data?.issues ?? []).filter((row) => {
      if (view === 'shared' && row.scope !== 'shared') return false;
      if (view === 'single' && row.scope === 'shared') return false;
      if (!query) return true;
      return [
        row.week,
        row.product,
        row.sku,
        row.variantType,
        row.issue,
        ...row.categories,
        ...row.rawDescriptions,
      ]
        .join(' ')
        .toLocaleLowerCase()
        .includes(query);
    });
  }, [data, keyword, view]);

  if (!backendOnline) {
    return (
      <StatePanel
        title="云端数据未连接"
        detail="连接恢复后即可读取翻新与售后真实数据。"
      />
    );
  }
  if (!data && loading) {
    return (
      <StatePanel
        loading
        title="正在生成周次问题对照表"
        detail="按周次、产品和标准问题整理两端数据。"
      />
    );
  }
  if (!data && error) {
    return (
      <StatePanel
        title="对照表加载失败"
        detail={error}
        action={<Button onClick={() => void load()}>重试</Button>}
      />
    );
  }

  return (
    <section className="refurb-page">
      <div className="refurb-toolbar">
        <div className="refurb-toolbar-title">
          <span>
            <Sparkles size={14} /> 周次问题对照
          </span>
          <strong>按时间和产品逐项核对翻新问题与售后反馈</strong>
        </div>
        <div className="refurb-filters">
          <Filter label="周次">
            <Select
              value={week || data?.filters.selectedWeeks[0] || ''}
              onValueChange={(value) => {
                setWeek(value);
                setSku('全部子型号');
              }}
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {data?.filters.availableWeeks
                  .slice()
                  .reverse()
                  .map((item) => (
                    <SelectItem key={item} value={item}>
                      {item}
                    </SelectItem>
                  ))}
              </SelectContent>
            </Select>
          </Filter>
          <Filter label="SPU（商品型号）">
            <Select
              value={product}
              onValueChange={(value) => {
                setProduct(value);
                setSku('全部子型号');
              }}
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="全部产品">全部产品</SelectItem>
                {data?.filters.availableProducts.map((item) => (
                  <SelectItem key={item} value={item}>
                    {item}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Filter>
          <Filter label="SKU（子型号）">
            <Select
              value={sku}
              onValueChange={setSku}
              disabled={product === '全部产品'}
            >
              <SelectTrigger>
                <SelectValue>
                  {sku === '全部子型号'
                    ? product === '全部产品'
                      ? '请先选择 SPU'
                      : sku
                    : displaySubModelName(sku)}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="全部子型号">
                  {product === '全部产品' ? '请先选择 SPU' : '全部子型号'}
                </SelectItem>
                {subModelOptions.map((item) => (
                  <SelectItem key={item} value={item}>
                    {displaySubModelName(item)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Filter>
          <Filter label="翻新类别">
            <Select value={category} onValueChange={setCategory}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="全部类别">全部类别</SelectItem>
                {data?.filters.availableCategories.map((item) => (
                  <SelectItem key={item} value={item}>
                    {item}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Filter>
          <Button
            variant="outline"
            size="icon"
            aria-label="同步翻新明细并刷新"
            onClick={() => void refresh()}
            disabled={loading}
          >
            <RefreshCw className={loading ? 'is-spinning' : ''} />
          </Button>
        </div>
      </div>

      {error && (
        <div className="refurb-inline-error">
          <CircleAlert size={16} />
          {error}
        </div>
      )}

      {data ? (
        <>
          <div className="refurb-summary">
            <Summary
              label="当前周次"
              value={data.filters.selectedWeeks[0] ?? '—'}
            />
            <Summary
              label="当前SKU"
              value={
                data.filters.selectedSku
                  ? displaySubModelName(data.filters.selectedSku)
                  : '全部子型号'
              }
            />
            <Summary
              label="翻新不良数量"
              value={integer.format(data.totals.refurbishmentQuantity)}
              tone="orange"
            />
            <Summary
              label="售后问题退换"
              value={integer.format(data.totals.afterSalesCases)}
              tone="teal"
            />
            <Summary
              label="描述归一覆盖"
              value={pct(data.totals.normalizedCoverage)}
            />
            <div className="refurb-legend" aria-label="关系颜色说明">
              <span>
                <i className="orange" />
                翻新端 {pct(data.composition['refurb-only'].share)}
              </span>
              <span>
                <i className="purple" />
                双端都有 {pct(data.composition.shared.share)}
              </span>
              <span>
                <i className="teal" />
                售后端 {pct(data.composition['after-sales-only'].share)}
              </span>
            </div>
          </div>

          <section className="refurb-table-card">
            <header className="refurb-table-tools">
              <div>
                <h2>周次 × 产品 × 问题明细</h2>
                <p>
                  按翻新不良率从高到低；售后退换率沿用周数据仪表盘的同期出库销量口径
                </p>
              </div>
              <div className="refurb-table-actions">
                <label className="refurb-search">
                  <Search size={15} />
                  <Input
                    value={keyword}
                    onChange={(event) => setKeyword(event.target.value)}
                    placeholder="搜索问题或原始描述"
                  />
                </label>
                <Select value={view} onValueChange={setView}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">全部问题</SelectItem>
                    <SelectItem value="shared">只看双端都有</SelectItem>
                    <SelectItem value="single">只看单端有记录</SelectItem>
                  </SelectContent>
                </Select>
                <span className="row-count">{filteredRows.length} 行</span>
              </div>
            </header>

            {filteredRows.length === 0 ? (
              <div className="refurb-empty">
                当前筛选没有可对照的问题记录。翻新数据未同步时，请先在“数据与销量管理”中同步翻新明细。
              </div>
            ) : (
              <RefurbComparisonTable
                rows={filteredRows}
                afterSalesIssues={data.filters.availableAfterSalesIssues}
                onSaveMapping={saveIssueMapping}
              />
            )}
          </section>

          <div className="refurb-footnote">
            <strong>匹配规则：</strong>同一周次 + 同一 SPU + 同一 SKU +
            归一化后的标准问题；未筛选 SKU 时，按周次 + SPU + 标准问题汇总。
            翻新指标直接使用维修周报分母；售后以问题退换数量除以同期出库销量，两端数量不直接相加。
          </div>
        </>
      ) : null}
    </section>
  );
}

function Filter({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="refurb-filter">
      <span>{label}</span>
      {children}
    </label>
  );
}

function Summary({
  label,
  value,
  tone,
}: {
  label: string;
  value: string;
  tone?: 'orange' | 'teal';
}) {
  return (
    <div className={`summary-item ${tone ?? ''}`}>
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

function StatePanel({
  title,
  detail,
  action,
  loading,
}: {
  title: string;
  detail: string;
  action?: ReactNode;
  loading?: boolean;
}) {
  return (
    <div className="refurb-state">
      {loading ? <RefreshCw className="is-spinning" /> : <CircleAlert />}
      <h2>{title}</h2>
      <p>{detail}</p>
      {action}
    </div>
  );
}
