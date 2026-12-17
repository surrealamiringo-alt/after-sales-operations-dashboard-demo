import type { ReturnRateTrendSeriesV2Dto } from '@shared/api.interface';
import {
  exceedsReturnRateThreshold,
  formatOfficialReturnRate,
  hasVisibleRateIncrease,
} from '@shared/return-rate-policy';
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
import { Button } from '@/components/ui/button';
import { displaySubModelName } from '@/lib/product-display';

import {
  visibleReturnRateVariants,
  type VariantVisibility,
} from './variant-visibility';
const COLORS = [
  '#4f7cff',
  '#b58cff',
  '#25cab4',
  '#ffb451',
  '#5cc8ff',
  '#ff7a88',
  '#d7e36d',
  '#f08ad0',
];

export default function ReturnRateTrendCard({
  series,
  comparisonSeries,
  selectedWeek,
  periodDays,
  visibility,
  onVisibilityChange,
}: {
  series: ReturnRateTrendSeriesV2Dto;
  comparisonSeries?: ReturnRateTrendSeriesV2Dto;
  selectedWeek: string;
  periodDays: 7 | 30;
  visibility: VariantVisibility;
  onVisibilityChange: (visibility: VariantVisibility) => void;
}) {
  const visible = visibleReturnRateVariants(series, visibility);
  const weeks = [...new Set(series.points.map((point) => point.week))].filter(
    (week) => week <= selectedWeek,
  );
  const points = weeks.map((week) => {
    const point: Record<string, string | number | null> = {
      week: `W${Number(week.slice(-2))}`,
    };
    visible.forEach((item, index) => {
      const rate = item.points.find((entry) => entry.week === week)?.returnRate;
      point[`rate${index}`] = rate == null ? null : rate * 100;
    });
    return point;
  });
  const currentRate = (key: string): number | null =>
    visible
      .find((item) => item.key === key)
      ?.points.find((point) => point.week === selectedWeek)?.returnRate ?? null;
  const overCount = visible.filter((item) =>
    exceedsReturnRateThreshold(currentRate(item.key), series.threshold),
  ).length;
  const differences = visible.flatMap((item) => {
    const comparison = comparisonSeries?.variants
      ?.find((entry) => entry.key === item.key)
      ?.points.find((point) => point.week === selectedWeek)?.returnRate;
    const current = currentRate(item.key);
    if (current == null || comparison == null) return [];
    const seven = periodDays === 7 ? current : comparison;
    const thirty = periodDays === 30 ? current : comparison;
    return hasVisibleRateIncrease(seven, thirty)
      ? [
          `${displaySubModelName(item.label)}（SKU ${item.skuCode}）高${formatOfficialReturnRate(seven - thirty).replace('%', '')}个百分点`,
        ]
      : [];
  });
  return (
    <article className="chart-card return-rate-chart-card">
      <div className="return-rate-card-head return-rate-v2-card-head">
        <div>
          <span>产品分组 · 原始SKU独立曲线</span>
          <h3>{series.label}</h3>
        </div>
        <strong>超红线 {overCount} 个SKU</strong>
      </div>
      {series.trackingStopped && (
        <p role="status">
          K5自2026-W38起停追；下方仅保留历史，不计入本期红线数量。
        </p>
      )}
      <div
        className="return-rate-variant-switch"
        role="group"
        aria-label={`${series.label}曲线筛选`}
      >
        <Button
          size="sm"
          variant={visibility.standard ? 'default' : 'outline'}
          aria-pressed={visibility.standard}
          disabled={!series.hasStandardData}
          onClick={() =>
            onVisibilityChange({
              ...visibility,
              standard: !visibility.standard,
            })
          }
        >
          标准款
        </Button>
        <Button
          size="sm"
          variant={visibility.collaboration ? 'default' : 'outline'}
          aria-pressed={visibility.collaboration}
          disabled={!series.hasCollaborationData}
          onClick={() =>
            onVisibilityChange({
              ...visibility,
              collaboration: !visibility.collaboration,
            })
          }
        >
          联名款
        </Button>
        <span className="return-rate-period-label">{periodDays}天口径</span>
      </div>
      <div className="return-rate-chart-legend" aria-label="曲线图例">
        {visible.map((item, index) => {
          const rate = currentRate(item.key);
          return (
            <div
              className={`return-rate-legend-item${exceedsReturnRateThreshold(rate, series.threshold) ? ' is-risk' : ''}`}
              key={item.key}
            >
              <i style={{ backgroundColor: COLORS[index % COLORS.length] }} />
              <span>
                {displaySubModelName(item.label)}
                <small>
                  {item.source === 'legacy'
                    ? ' · 旧快照原标签'
                    : ` · SKU ${item.skuCode}`}
                </small>
              </span>
              <strong>
                {rate == null ? '本周无数据' : formatOfficialReturnRate(rate)}
              </strong>
            </div>
          );
        })}
      </div>
      {differences.length > 0 && (
        <div className="return-rate-risk-alert" role="status">
          <div>
            <strong>本周7天口径高于30天口径</strong>
            <span>
              {differences.join('；')}
              。不同时间窗口的观察差异，不代表未来变化预测。
            </span>
          </div>
        </div>
      )}
      <ResponsiveContainer width="100%" height={300}>
        <LineChart data={points} margin={{ top: 28, right: 20, left: -8 }}>
          <CartesianGrid
            stroke="#2b3b56"
            strokeDasharray="4 4"
            vertical={false}
          />
          <XAxis dataKey="week" stroke="#71839f" fontSize={10} />
          <YAxis
            stroke="#71839f"
            fontSize={10}
            domain={[0, 'auto']}
            tickFormatter={(value: number) => `${value.toFixed(1)}%`}
          />
          <Tooltip
            formatter={(value: number) => formatOfficialReturnRate(Number(value) / 100)}
            contentStyle={{
              background: '#111d32',
              border: '1px solid #30405b',
              borderRadius: 10,
            }}
          />
          <ReferenceLine
            y={2.5}
            stroke="#ff5e6d"
            ifOverflow="extendDomain"
            label={{ value: '红线 2.50%', fill: '#ff7a88', fontSize: 10 }}
          />
          {visible.map((item, index) => (
            <Line
              key={item.key}
              type="monotone"
              dataKey={`rate${index}`}
              name={`${displaySubModelName(item.label)} · ${item.skuCode}`}
              stroke={COLORS[index % COLORS.length]}
              strokeWidth={3}
              connectNulls={false}
              dot={{ r: 3 }}
            />
          ))}
        </LineChart>
      </ResponsiveContainer>
      {!visible.length && (
        <div className="return-rate-chart-empty">当前筛选没有显示曲线</div>
      )}
    </article>
  );
}
