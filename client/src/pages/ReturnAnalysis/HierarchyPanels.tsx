import React from 'react';
import { ChevronRight, CircleDot, MousePointerClick } from 'lucide-react';
import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from 'recharts';
import type {
  ReturnHierarchyCategoryDto,
  ReturnHierarchyNodeDto,
  ReturnHierarchyReasonDto,
} from '@shared/api.interface';

const HIERARCHY_COLORS = [
  '#5f87ff',
  '#31c9a6',
  '#ffb454',
  '#b08cff',
  '#ff7182',
  '#5fc3ff',
  '#96d45f',
  '#8f9db5',
];

interface HierarchyPanelsProps {
  categories: ReturnHierarchyCategoryDto[];
  selectedCategory: string;
  selectedReason: string;
  selectedIssue: string;
  onCategorySelect: (value: string) => void;
  onReasonSelect: (value: string) => void;
  onIssueSelect: (value: string) => void;
}

function formatPercent(value: number | null): string {
  return value == null ? '—' : `${(value * 100).toFixed(2)}%`;
}

function NodeMetrics({ node }: { node: ReturnHierarchyNodeDto }) {
  return (
    <div className="hierarchy-node-metrics">
      <span>
        <strong>{node.count.toLocaleString('zh-CN')}</strong> 条
      </span>
      <span>
        构成占比 <strong>{formatPercent(node.share)}</strong>
      </span>
      <span>
        问题退率 <strong>{formatPercent(node.issueRate)}</strong>
      </span>
    </div>
  );
}

function LevelHeader({
  level,
  title,
  description,
}: {
  level: string;
  title: string;
  description: string;
}) {
  return (
    <div className="hierarchy-level-head">
      <span>{level}</span>
      <div>
        <h3>{title}</h3>
        <p>{description}</p>
      </div>
    </div>
  );
}

function HierarchyPanels({
  categories,
  selectedCategory,
  selectedReason,
  selectedIssue,
  onCategorySelect,
  onReasonSelect,
  onIssueSelect,
}: HierarchyPanelsProps) {
  const activeCategory =
    categories.find(
      (category: ReturnHierarchyCategoryDto) =>
        category.name === selectedCategory,
    ) ?? categories[0];
  const reasons: ReturnHierarchyReasonDto[] = activeCategory?.reasons ?? [];
  const activeReason =
    reasons.find(
      (reason: ReturnHierarchyReasonDto) => reason.name === selectedReason,
    ) ?? reasons[0];
  const actualIssues: ReturnHierarchyNodeDto[] =
    activeReason?.actualIssues ?? [];

  if (!categories.length) {
    return (
      <div className="return-empty-state">
        <CircleDot size={28} />
        <strong>当前筛选范围没有售后记录</strong>
        <span>请扩大周次、产品或售后类型范围后重试。</span>
      </div>
    );
  }

  return (
    <div className="hierarchy-grid">
      <section className="hierarchy-panel hierarchy-category-panel">
        <LevelHeader
          level="01"
          title="退货类型（客服）"
          description="先看质量、软件、无理由等一级构成"
        />
        <div className="hierarchy-donut">
          <ResponsiveContainer width="100%" height={210}>
            <PieChart>
              <Pie
                data={categories}
                dataKey="count"
                nameKey="name"
                cx="50%"
                cy="50%"
                innerRadius={58}
                outerRadius={86}
                paddingAngle={2}
                stroke="none"
              >
                {categories.map(
                  (category: ReturnHierarchyCategoryDto, index: number) => (
                    <Cell
                      key={category.name}
                      fill={HIERARCHY_COLORS[index % HIERARCHY_COLORS.length]}
                      opacity={
                        activeCategory?.name === category.name ? 1 : 0.48
                      }
                      onClick={() => onCategorySelect(category.name)}
                      className="hierarchy-chart-slice"
                    />
                  ),
                )}
              </Pie>
              <Tooltip
                formatter={(value: number | string) => [
                  `${Number(value).toLocaleString('zh-CN')} 条`,
                  '问题数量',
                ]}
              />
            </PieChart>
          </ResponsiveContainer>
          <div className="hierarchy-donut-center">
            <strong>{activeCategory?.count.toLocaleString('zh-CN')}</strong>
            <span>{activeCategory?.name}</span>
          </div>
        </div>
        <div className="hierarchy-category-list">
          {categories.map(
            (category: ReturnHierarchyCategoryDto, index: number) => (
              <button
                type="button"
                key={category.name}
                className={
                  activeCategory?.name === category.name ? 'active' : ''
                }
                onClick={() => onCategorySelect(category.name)}
              >
                <i
                  style={{
                    background:
                      HIERARCHY_COLORS[index % HIERARCHY_COLORS.length],
                  }}
                />
                <span>{category.name}</span>
                <strong>{formatPercent(category.share)}</strong>
                <ChevronRight size={14} />
              </button>
            ),
          )}
        </div>
      </section>

      <section className="hierarchy-panel">
        <LevelHeader
          level="02"
          title="退货原因"
          description={`已进入「${activeCategory?.name}」`}
        />
        <div className="hierarchy-ranked-list">
          {reasons.map((reason: ReturnHierarchyReasonDto) => (
            <button
              type="button"
              key={reason.name}
              className={activeReason?.name === reason.name ? 'active' : ''}
              onClick={() => onReasonSelect(reason.name)}
            >
              <div className="hierarchy-node-title">
                <span title={reason.name}>{reason.name}</span>
                <ChevronRight size={15} />
              </div>
              <div className="hierarchy-progress-track">
                <i style={{ width: `${Math.max(2, reason.share * 100)}%` }} />
              </div>
              <NodeMetrics node={reason} />
            </button>
          ))}
        </div>
      </section>

      <section className="hierarchy-panel hierarchy-issue-panel">
        <LevelHeader
          level="03"
          title="实际备注"
          description={`已进入「${activeReason?.name}」`}
        />
        <div className="hierarchy-issue-list">
          {actualIssues.map((issue: ReturnHierarchyNodeDto) => (
            <button
              type="button"
              key={issue.name}
              className={selectedIssue === issue.name ? 'active' : ''}
              onClick={() => onIssueSelect(issue.name)}
            >
              <div className="hierarchy-issue-title">
                <MousePointerClick size={14} />
                <span>{issue.name}</span>
              </div>
              <NodeMetrics node={issue} />
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}

export { HierarchyPanels };
