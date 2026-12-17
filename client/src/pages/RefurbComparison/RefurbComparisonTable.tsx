import { useMemo, useState } from 'react';
import { Check, ChevronDown, ChevronUp } from 'lucide-react';
import type { RefurbComparisonIssueDto } from '@shared/api.interface';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { displaySubModelName } from '@/lib/product-display';

const integer = new Intl.NumberFormat('zh-CN');
const pct = (value: number) =>
  `${(value * 100).toFixed(value >= 0.1 ? 1 : 2)}%`;

const scopeMeta = {
  'refurb-only': { label: '翻新检出', hint: '售后退换暂未出现' },
  shared: { label: '两端均有', hint: '同问题可联合排查' },
  'after-sales-only': { label: '售后反馈', hint: '翻新暂未检出' },
} as const;

type ProductGroup = {
  product: string;
  rows: RefurbComparisonIssueDto[];
};

type WeekGroup = {
  week: string;
  rowCount: number;
  products: ProductGroup[];
};

type RefurbComparisonTableProps = {
  rows: RefurbComparisonIssueDto[];
  afterSalesIssues: string[];
  onSaveMapping: (
    row: RefurbComparisonIssueDto,
    targetLabels: string[],
  ) => Promise<void>;
};

function compareRows(
  left: RefurbComparisonIssueDto,
  right: RefurbComparisonIssueDto,
) {
  return (
    right.week.localeCompare(left.week) ||
    left.product.localeCompare(right.product, 'zh-CN') ||
    (right.refurbishmentDefectRate ?? -1) -
      (left.refurbishmentDefectRate ?? -1) ||
    right.refurbishmentQuantity - left.refurbishmentQuantity ||
    left.issue.localeCompare(right.issue, 'zh-CN')
  );
}

function groupRows(rows: RefurbComparisonIssueDto[]): WeekGroup[] {
  const weeks = new Map<string, Map<string, RefurbComparisonIssueDto[]>>();
  [...rows].sort(compareRows).forEach((row) => {
    const products = weeks.get(row.week) ?? new Map();
    const productRows = products.get(row.product) ?? [];
    productRows.push(row);
    products.set(row.product, productRows);
    weeks.set(row.week, products);
  });
  return Array.from(weeks, ([week, products]) => {
    const productGroups = Array.from(products, ([product, productRows]) => ({
      product,
      rows: productRows,
    }));
    return {
      week,
      rowCount: productGroups.reduce(
        (sum, productGroup) => sum + productGroup.rows.length,
        0,
      ),
      products: productGroups,
    };
  });
}

function suggestionScore(source: string, target: string) {
  const compact = (value: string) =>
    value
      .normalize('NFKC')
      .toLocaleLowerCase('zh-CN')
      .replace(/问题|不良|异常|故障|缺陷|自动触发/gu, '')
      .replace(/[^\p{L}\p{N}]/gu, '');
  const sourceValue = compact(source);
  const targetValue = compact(target);
  if (sourceValue === targetValue) return 100;
  if (sourceValue.includes(targetValue) || targetValue.includes(sourceValue)) {
    return 50;
  }
  const sourceTokens = sourceValue.match(/[a-z]+\d+[a-z\d]*/giu) ?? [];
  return sourceTokens.some((token) => targetValue.includes(token)) ? 25 : 0;
}

export default function RefurbComparisonTable({
  rows,
  afterSalesIssues,
  onSaveMapping,
}: RefurbComparisonTableProps) {
  const [activeRow, setActiveRow] = useState<RefurbComparisonIssueDto | null>(
    null,
  );
  const [selectedTargetLabels, setSelectedTargetLabels] = useState<string[]>([]);
  const [customTargetLabel, setCustomTargetLabel] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [showZeroShareRows, setShowZeroShareRows] = useState(false);
  const zeroShareRowCount = useMemo(
    () =>
      rows.filter((row) => row.refurbishmentDefectShare === 0).length,
    [rows],
  );
  const visibleRows = useMemo(
    () =>
      showZeroShareRows
        ? rows
        : rows.filter((row) => row.refurbishmentDefectShare !== 0),
    [rows, showZeroShareRows],
  );
  const groups = useMemo(() => groupRows(visibleRows), [visibleRows]);
  const candidates = useMemo(() => {
    if (!activeRow) return afterSalesIssues;
    const source = activeRow.refurbishmentDescriptions[0] ?? activeRow.issue;
    return [...afterSalesIssues].sort(
      (left, right) =>
        suggestionScore(source, right) - suggestionScore(source, left) ||
        left.localeCompare(right, 'zh-CN'),
    );
  }, [activeRow, afterSalesIssues]);

  const openMapping = (row: RefurbComparisonIssueDto) => {
    const source = row.refurbishmentDescriptions[0] ?? row.issue;
    const sorted = [...afterSalesIssues].sort(
      (left, right) =>
        suggestionScore(source, right) - suggestionScore(source, left),
    );
    setActiveRow(row);
    setSelectedTargetLabels(sorted[0] ? [sorted[0]] : []);
    setCustomTargetLabel('');
    setError('');
  };

  const saveMapping = async () => {
    const targetLabels = Array.from(
      new Set([...selectedTargetLabels, customTargetLabel.trim()].filter(Boolean)),
    );
    if (!activeRow || !targetLabels.length) return;
    setSaving(true);
    setError('');
    try {
      await onSaveMapping(activeRow, targetLabels);
      setActiveRow(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '人工匹配保存失败');
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      {zeroShareRowCount > 0 && (
        <div className="refurb-zero-share-toggle">
          <div>
            <strong>
              {showZeroShareRows ? '已展开' : '已折叠'}翻新占比为 0 的问题
            </strong>
            <span>
              共 {zeroShareRowCount} 行
              {showZeroShareRows ? '，当前显示在明细中' : '，需要时可展开查看'}
            </span>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            data-ai-section-type="button"
            aria-expanded={showZeroShareRows}
            onClick={() => setShowZeroShareRows((current) => !current)}
          >
            {showZeroShareRows ? (
              <>
                <ChevronUp /> 收起
              </>
            ) : (
              <>
                <ChevronDown /> 展开查看
              </>
            )}
          </Button>
        </div>
      )}
      <div className="refurb-table-scroll">
        <table className="refurb-compare-table">
          <thead>
            <tr>
              <th className="week-col">周次</th>
              <th className="product-col">SPU</th>
              <th className="sku-col">SKU（子型号）</th>
              <th className="issue-col">标准问题 / 翻新类别 / 原始描述</th>
              <th className="source-col refurb-source">
                <span>翻新质检</span>
                <small>不良率 · 数量 · 占不良总数比</small>
              </th>
              <th className="source-col after-source">
                <span>售后退换</span>
                <small>问题退换 / 出库销量</small>
              </th>
              <th className="relation-col">对照结果</th>
            </tr>
          </thead>
          {groups.map((weekGroup) => (
            <tbody key={weekGroup.week}>
              {weekGroup.products.flatMap((productGroup, productIndex) =>
                productGroup.rows.map((row, rowIndex) => (
                  <tr
                    className={rowIndex === 0 ? 'product-group-start' : ''}
                    key={row.key}
                  >
                    {productIndex === 0 && rowIndex === 0 && (
                      <td className="week-cell" rowSpan={weekGroup.rowCount}>
                        <strong>
                          {weekGroup.week.replace(/^\d{4}-W/u, '')}周
                        </strong>
                        <small>{weekGroup.week.slice(0, 4)}</small>
                      </td>
                    )}
                    {rowIndex === 0 && (
                      <td
                        className="product-cell"
                        rowSpan={productGroup.rows.length}
                      >
                        <strong>{productGroup.product}</strong>
                        <small>{productGroup.rows.length} 个问题</small>
                      </td>
                    )}
                    <td className="sku-cell">
                      <strong>{row.sku ? displaySubModelName(row.sku) : '全部子型号'}</strong>
                      {row.sku && (
                        <span
                          className={`variant-chip ${row.variantType === '联名款' ? 'collaboration' : row.variantType === '标准款' ? 'standard' : 'unmapped'}`}
                        >
                          {row.variantType}
                        </span>
                      )}
                    </td>
                    <td>
                      <div className="issue-copy">
                        <strong>{row.issue}</strong>
                        {row.categories.length > 0 && (
                          <span className="category-list">
                            {row.categories.map((item) => (
                              <i key={item}>{item}</i>
                            ))}
                          </span>
                        )}
                        <small>
                          {row.rawDescriptions.slice(0, 3).join(' · ') || '—'}
                        </small>
                      </div>
                    </td>
                    <td>
                      <RefurbMetric row={row} />
                    </td>
                    <td>
                      <AfterSalesMetric row={row} />
                    </td>
                    <td>
                      <Relation row={row} onMap={() => openMapping(row)} />
                    </td>
                  </tr>
                )),
              )}
            </tbody>
          ))}
        </table>
      </div>

      <Dialog
        open={activeRow != null}
        onOpenChange={(open) => !open && setActiveRow(null)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>人工匹配售后标签</DialogTitle>
            <DialogDescription>
              将翻新质检使用的专业标签关联到用户售后反馈标签。保存后，相同产品下的同名翻新问题会自动合并。
            </DialogDescription>
          </DialogHeader>
          <label className="manual-mapping-field">
            <span>翻新质检标签（来源）</span>
            <strong>
              {activeRow?.refurbishmentDescriptions[0] ?? activeRow?.issue}
            </strong>
          </label>
          {candidates.length > 0 && (
            <label className="manual-mapping-field">
              <span>对应售后问题标签（目标）</span>
              <div className="manual-mapping-options">
                {candidates.map((candidate) => {
                  const selected = selectedTargetLabels.includes(candidate);
                  return <button type="button" key={candidate}
                    className={selected ? 'selected' : ''} aria-pressed={selected}
                    onClick={() => setSelectedTargetLabels((current) => selected
                      ? current.filter((item) => item !== candidate)
                      : [...current, candidate])}>
                    <Check size={14} />{candidate}
                  </button>;
                })}
              </div>
            </label>
          )}
          <label className="manual-mapping-field">
            <span>候选中没有？手动输入售后问题标签（可选）</span>
            <Input
              value={customTargetLabel}
              onChange={(event) => setCustomTargetLabel(event.target.value)}
              placeholder="输入后将优先使用此标签"
            />
          </label>
          {error && <p className="manual-mapping-error">{error}</p>}
          <DialogFooter>
            <Button variant="outline" onClick={() => setActiveRow(null)}>
              取消
            </Button>
            <Button
              disabled={
                (!customTargetLabel.trim() && !selectedTargetLabels.length) ||
                saving
              }
              onClick={() => void saveMapping()}
            >
              {saving ? '保存中' : '保存并重新匹配'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

function RefurbMetric({ row }: { row: RefurbComparisonIssueDto }) {
  const rate = row.refurbishmentDefectRate;
  return (
    <div className="source-metric refurb">
      <strong>{rate == null ? '—' : pct(rate)}</strong>
      <span>数量 {integer.format(row.refurbishmentQuantity)}</span>
      <small>
        占不良总数比{' '}
        {row.refurbishmentDefectShare == null
          ? '—'
          : pct(row.refurbishmentDefectShare)}
      </small>
      <i>
        <b
          style={{ width: `${Math.max(0, Math.min(100, (rate ?? 0) * 100))}%` }}
        />
      </i>
    </div>
  );
}

function AfterSalesMetric({ row }: { row: RefurbComparisonIssueDto }) {
  const rate = row.afterSalesRate;
  return (
    <div className="source-metric after">
      <strong>{rate == null ? '—' : pct(rate)}</strong>
      <span>问题退换 {integer.format(row.afterSalesCases)}</span>
      <small>
        出库销量{' '}
        {row.afterSalesSales == null
          ? '缺失'
          : integer.format(row.afterSalesSales)}
      </small>
      <i>
        <b
          style={{ width: `${Math.max(0, Math.min(100, (rate ?? 0) * 100))}%` }}
        />
      </i>
    </div>
  );
}

function Relation({
  row,
  onMap,
}: {
  row: RefurbComparisonIssueDto;
  onMap: () => void;
}) {
  const meta =
    row.scope === 'refurb-only' && row.issueMappingMethod === 'unmatched'
      ? { label: '待匹配', hint: '可人工关联售后标签' }
      : scopeMeta[row.scope];
  return (
    <div className={`relation relation-${row.scope}`}>
      <span>{meta.label}</span>
      <small>
        {row.issueMappingMethod === 'manual' ? '人工关联 · ' : ''}
        {meta.hint}
      </small>
      {row.scope === 'refurb-only' &&
        row.issueMappingMethod === 'unmatched' && (
          <Button variant="outline" onClick={onMap}>
            人工匹配
          </Button>
        )}
    </div>
  );
}
