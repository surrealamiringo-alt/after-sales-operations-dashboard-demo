import React, { useEffect, useMemo, useRef, useState } from 'react';
import html2canvas from 'html2canvas';
import { ExternalLink, ImageDown, RefreshCw, Send, X } from 'lucide-react';
import type { TicketEfficiencyDashboardDto } from '@shared/api.interface';

import { getTicketEfficiencyDashboard, publishTicketEfficiencyBrief } from '../../api';
import './TicketEfficiencyPage.css';

type TicketEfficiencyPageProps = {
  showToast?: (message: string, type?: 'success' | 'error' | 'info') => void;
};

function formatDays(value: number | null) {
  return value == null ? '—' : `${value} 天`;
}

function formatPercent(value: number | null) {
  return value == null ? '—' : `${(value * 100).toFixed(1)}%`;
}

function displayDate(value: string | null) {
  if (!value) return '—';
  const parts = new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date(value));
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((item) => item.type === type)?.value ?? '';
  return `${part('year')}-${part('month')}-${part('day')}`;
}

function errorMessage(error: unknown, fallback: string) {
  const response = error as {
    response?: {
      data?: {
        error?: { message?: string; fieldErrors?: Record<string, string[]> };
      };
    };
  };
  const fieldError = Object.values(
    response.response?.data?.error?.fieldErrors ?? {},
  ).flat()[0];
  return response.response?.data?.error?.message || fieldError ||
    (error instanceof Error ? error.message : fallback);
}

export default function TicketEfficiencyPage({
  showToast,
}: TicketEfficiencyPageProps) {
  const [dashboard, setDashboard] = useState<TicketEfficiencyDashboardDto | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [week, setWeek] = useState('');
  const [product, setProduct] = useState('全部产品');
  const [loading, setLoading] = useState(true);
  const [publishing, setPublishing] = useState(false);
  const [chatId, setChatId] = useState<string | null>(null);
  const [showPublish, setShowPublish] = useState(false);
  const reportRef = useRef<HTMLDivElement>(null);

  const load = async (targetWeek?: string) => {
    setLoading(true);
    setLoadError(null);
    try {
      const result = await getTicketEfficiencyDashboard(targetWeek || week || undefined);
      if (
        !result?.overview ||
        !Array.isArray(result.trend) ||
        !Array.isArray(result.productRanking) ||
        !Array.isArray(result.products) ||
        !result.source?.url
      ) {
        throw new Error('工单效率接口返回格式异常，请检查本地服务');
      }
      setDashboard(result);
      if (!week) setWeek(result.overview.week);
    } catch (error) {
      const message = errorMessage(error, '工单效率数据读取失败');
      setLoadError(message);
      showToast?.(message, 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
    // The dashboard should use the latest source snapshot on first entry only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const visibleProducts = useMemo(
    () =>
      (dashboard?.productRanking ?? []).filter(
        (item) => product === '全部产品' || item.product === product,
      ),
    [dashboard, product],
  );

  const downloadBriefImage = async () => {
    if (!reportRef.current) return;
    const canvas = await html2canvas(reportRef.current, {
      backgroundColor: '#0d1728',
      scale: 2,
      useCORS: true,
    });
    const link = document.createElement('a');
    link.download = `工单效率周报-${dashboard?.overview.week ?? 'latest'}.png`;
    link.href = canvas.toDataURL('image/png');
    link.click();
    showToast?.('快报图片已生成', 'success');
  };

  const publishBrief = async () => {
    if (!chatId || !reportRef.current) return;
    setPublishing(true);
    try {
      const canvas = await html2canvas(reportRef.current, {
        backgroundColor: '#0d1728',
        scale: 2,
        useCORS: true,
      });
      await publishTicketEfficiencyBrief({
        chatId,
        imageDataUrl: canvas.toDataURL('image/png'),
        week: dashboard?.overview.week ?? week,
      });
      setShowPublish(false);
      showToast?.('工单效率快报已发送到群聊', 'success');
    } catch (error) {
      showToast?.(errorMessage(error, '群消息发送失败'), 'error');
    } finally {
      setPublishing(false);
    }
  };

  const overview = dashboard?.overview;
  const hasCloseTime = dashboard?.source.closeTimeAvailable !== false;
  const metrics = overview
    ? [
        ['本周新增', overview.newCount, '件'],
        ['本周关闭', overview.closedCount ?? '—', '件'],
        ['净变化', overview.netChange == null ? '—' : overview.netChange > 0 ? `+${overview.netChange}` : overview.netChange, '件'],
        [hasCloseTime ? '当前未关闭' : '当前状态未解决（已登记范围）', overview.openCount, '件'],
        ['总体关闭率', formatPercent(overview.overallCloseRate), ''],
        ['平均关闭周期', formatDays(overview.avgCloseDays), ''],
        ['中位关闭周期', formatDays(overview.medianCloseDays), ''],
        ['P90关闭周期', formatDays(overview.p90CloseDays), ''],
        ['未关闭 >7天', overview.over7dOpenCount, '件'],
        ['未关闭 >30天', overview.over30dOpenCount, '件'],
      ]
    : [];

  return (
    <div className="ticket-efficiency-page">
      <div className="ticket-efficiency-toolbar">
        <div>
          <p>聚焦新增、关闭、积压和关闭周期；具体问题请到飞书工单表查看。</p>
        </div>
        <div className="ticket-actions">
          <select value={week} onChange={(event) => { setWeek(event.target.value); void load(event.target.value); }}>
            {(dashboard?.trend ?? []).map((item) => <option key={item.week} value={item.week}>{item.week}</option>)}
          </select>
          <select value={product} onChange={(event) => setProduct(event.target.value)}>
            <option value="全部产品">全部产品</option>
            {(dashboard?.products ?? []).map((item) => <option key={item} value={item}>{item}</option>)}
          </select>
          <button className="ticket-ghost-button" onClick={() => void load(week)} disabled={loading}><RefreshCw size={15} />刷新</button>
          {dashboard?.source.url && <a className="ticket-ghost-button ticket-source-link" href={dashboard.source.url} target="_blank" rel="noreferrer">查看飞书工单 <ExternalLink size={15} /></a>}
          <button className="ticket-ghost-button" onClick={() => void downloadBriefImage()} disabled={!dashboard}><ImageDown size={15} />导出图片</button>
          <button className="ticket-primary-button" onClick={() => setShowPublish(true)} disabled title="演示环境不提供群聊"><Send size={15} />推送群聊</button>
        </div>
      </div>

      {loadError && <div className="ticket-efficiency-empty" role="alert">{loadError} <button className="ticket-ghost-button" onClick={() => void load(week)}>重试</button></div>}

      <div ref={reportRef} className="ticket-report-canvas">
        {dashboard?.source.note && <div className="ticket-source-note" role="status"><strong>{dashboard.source.name}</strong><p>{dashboard.source.note}</p><span>状态未填写 {dashboard.source.unclassifiedStatusRecords ?? 0} 条 · 状态已解决 {dashboard.source.resolvedStatusRecords ?? 0} 条 · 缺少登记时间跳过 {dashboard.source.skippedRecords ?? 0} 条</span></div>}
        <div className="ticket-report-heading">
          <div><span>售后运营系统 · 工单效率周报</span><strong>{overview?.week ?? '加载中'}</strong></div>
          <small>{overview ? `${overview.weekStart} 至 ${overview.weekEnd}` : '正在读取数据'}</small>
        </div>

        <section className="ticket-section">
          <div className="ticket-section-heading"><div><span>01</span><h2>效率总览</h2></div><em>{dashboard?.source.records ?? 0} 条工单</em></div>
          {loading ? <div className="ticket-loading">正在读取飞书工单数据…</div> : <div className="ticket-metric-grid">{metrics.map(([label, value, unit]) => <div className="ticket-metric-card" key={String(label)}><span>{label}</span><strong>{value}<small>{unit}</small></strong></div>)}</div>}
          {overview && <div className="ticket-health-row"><span>{hasCloseTime ? '数据质量冲突' : '状态未填写'} <b>{hasCloseTime ? overview.statusConflictCount : dashboard?.source.unclassifiedStatusRecords ?? 0}</b> 条</span><span>最新新增 <b>{displayDate(dashboard?.source.latestCreatedAt ?? null)}</b></span><span>最新关闭 <b>{hasCloseTime ? displayDate(dashboard?.source.latestClosedAt ?? null) : '缺少关闭时间'}</b></span></div>}
        </section>

        <section className="ticket-section">
          <div className="ticket-section-heading"><div><span>02</span><h2>{hasCloseTime ? '产品效率排行榜' : '项目工单汇总'}</h2></div><em>{hasCloseTime ? '效率分 = 吞吐 40% + 7天关闭 25% + 积压健康 25% + 速度 10%' : '按源表项目统计；缺少关闭时间，效率分不计算'}</em></div>
          <div className="ticket-ranking-table"><table><thead><tr><th>排名</th><th>{hasCloseTime ? '产品' : '项目'}</th><th>效率分</th><th>本周新增</th><th>本周关闭</th><th>{hasCloseTime ? '当前积压' : '当前未解决'}</th><th>关单/新增</th><th>中位周期</th><th>超14天未关闭</th></tr></thead><tbody>{visibleProducts.map((item) => <tr key={item.product}><td><span className={`ticket-rank rank-${item.rank}`}>{item.rank ?? '—'}</span></td><td><strong>{item.product}</strong></td><td><strong>{item.efficiencyScore ?? '—'}</strong></td><td>{item.newCount}</td><td>{item.closedCount ?? '—'}</td><td className={item.openCount > 0 ? 'is-warning' : ''}>{item.openCount}</td><td>{formatPercent(item.closeRate)}</td><td>{formatDays(item.medianCloseDays)}</td><td className={item.over14dOpenCount > 0 ? 'is-danger' : ''}>{item.over14dOpenCount}</td></tr>)}</tbody></table></div>
        </section>
      </div>

      {showPublish && <div className="ticket-modal-backdrop" onClick={() => setShowPublish(false)}><div className="ticket-modal" onClick={(event) => event.stopPropagation()}><button className="ticket-modal-close" aria-label="关闭群推送弹窗" onClick={() => setShowPublish(false)}><X size={18} /></button><h3>推送工单效率快报</h3><p>搜索并选择目标群聊。售后运营看板机器人需要已加入该群，并具备发送消息权限。</p><button disabled onClick={() => setChatId(null)}>演示环境不提供群聊</button><button className="ticket-primary-button wide" onClick={() => void publishBrief()} disabled={!chatId || publishing}>{publishing ? '发送中…' : '确认发送图片'}</button></div></div>}
    </div>
  );
}
