import { useEffect, useState } from 'react';
import { getPostImprovementIssueOptions, getPostImprovementReturns, getQualityFilterOptions } from '../../api';
import type { PostImprovementReturnsDto } from '@shared/api.interface';
import './PostImprovementReturnsPage.css';

export function PostImprovementReturnsPage({ backendOnline }: { backendOnline: boolean }) {
  const [products, setProducts] = useState<string[]>([]);
  const [product, setProduct] = useState('');
  const [issues, setIssues] = useState<string[]>([]);
  const [issue, setIssue] = useState('');
  const [improvementWeek, setImprovementWeek] = useState('');
  const [search, setSearch] = useState<{ product: string; issue: string; improvementWeek: string } | null>(null);
  const [page, setPage] = useState(1);
  const [result, setResult] = useState<PostImprovementReturnsDto | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!backendOnline) return;
    let active = true;
    getQualityFilterOptions()
      .then((data) => { if (active) setProducts(data.products); })
      .catch(() => { if (active) setError('产品选项读取失败，请刷新后重试'); });
    return () => { active = false; };
  }, [backendOnline]);

  useEffect(() => {
    setIssue('');
    setIssues([]);
    setSearch(null);
    setResult(null);
    if (!product) return;
    let active = true;
    getPostImprovementIssueOptions(product)
      .then((items) => { if (active) setIssues(items); })
      .catch(() => { if (active) setError('问题选项读取失败，请重试'); });
    return () => { active = false; };
  }, [product]);

  useEffect(() => {
    if (!search) return;
    let active = true;
    setLoading(true);
    setError('');
    getPostImprovementReturns({ ...search, page, pageSize: 20 })
      .then((data) => { if (active) setResult(data); })
      .catch(() => { if (active) setError('查询失败，请稍后重试'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [search, page]);

  const searchReturns = () => {
    if (!product || !issue) {
      setError('请先选择产品和问题');
      return;
    }
    const value = improvementWeek.replace(/\s+/g, '').toUpperCase();
    const isWeek = /^(?:20)?\d{2}(?:0[1-9]|[1-4]\d|5[0-3])$/.test(value);
    const isSn = /^.{4}\d{2}(?:0[1-9]|[1-4]\d|5[0-3])\d+$/.test(value);
    if (!isWeek && !isSn) {
      setError('请输入改善年周（如 2645）或完整 SN');
      return;
    }
    setPage(1);
    setResult(null);
    setSearch({ product, issue, improvementWeek: value });
  };

  return <div className="post-improvement-page">
    <div className="post-improvement-intro">
      <span>POST-IMPROVEMENT RETURNS</span>
      <h2>改善后退货追踪</h2>
<p>按产品和实际问题，查找生产批次或 SN 序号晚于改善 SN 的退货，覆盖当前已有的全部售后数据。</p>
    </div>
    <div className="post-improvement-filters">
      <label>产品
        <select value={product} onChange={(event) => setProduct(event.target.value)} disabled={!backendOnline}>
          <option value="">选择产品</option>
          {products.map((item) => <option key={item} value={item}>{item}</option>)}
        </select>
      </label>
      <label>问题（实际备注）
        <select value={issue} onChange={(event) => { setIssue(event.target.value); setSearch(null); setResult(null); }} disabled={!product}>
          <option value="">选择问题</option>
          {issues.map((item) => <option key={item} value={item}>{item}</option>)}
        </select>
      </label>
<label>改善 SN / 年周
<input inputMode="text" maxLength={30} value={improvementWeek}
          onChange={(event) => { setImprovementWeek(event.target.value); setSearch(null); setResult(null); }}
onKeyDown={(event) => { if (event.key === 'Enter') searchReturns(); }} placeholder="如 2645 或完整 SN" />
      </label>
      <button type="button" onClick={searchReturns} disabled={loading || !backendOnline}>检索</button>
    </div>
<p className="post-improvement-rule">输入 2645 表示 SN 中的 2026 年第 45 周；输入完整 SN 时，同一生产周还会比较末尾序号。符合“生产年周或序号大于输入值”的记录才展示，售后发生周不参与筛选。SN 会高亮显示。</p>
    {error && <div className="post-improvement-error" role="alert">{error}</div>}
    {loading && <div className="post-improvement-empty">正在检索售后原声记录…</div>}
    {!loading && result && <>
      <div className="post-improvement-scope">{result.product} · {result.issue} · SN 生产批次晚于 {result.cutoffWeek} · 售后数据截至 {result.latestWeek ?? '暂无数据'}</div>
      <div className="post-improvement-metrics">
        <div><strong>{result.afterBatchReturns}</strong><span>改善批次后退货</span></div>
        <div><strong>{result.totalReturns}</strong><span>已有数据中该问题退货</span></div>
        <div><strong>{result.earlierBatchReturns}</strong><span>改善前及同批次 SN</span></div>
        <div><strong>{result.unknownBatchReturns}</strong><span>SN 无法判断</span></div>
      </div>
      {result.weeklyCounts.length > 0 && <div className="post-improvement-weeks">
        <span>改善批次后退货周分布</span>
        {result.weeklyCounts.map((item) => <span key={item.week}>{item.week} <strong>{item.count}</strong></span>)}
      </div>}
      <div className="post-improvement-table-wrap">
        {result.items.length === 0 ? <div className="post-improvement-empty">没有找到改善批次后的该问题退货记录</div> : <table>
          <thead><tr><th>时间</th><th>售后类型</th><th>商品型号</th><th>订单号</th><th>SN码</th><th>平台</th><th>退货类型（客服）</th><th>退货原因</th><th>实际备注</th><th>SKU</th><th>客户退因</th></tr></thead>
<tbody>{result.items.map((row) => <tr key={row.id}><td>{row.date}</td><td>{row.afterSalesType}</td><td>{row.productModel || row.product}</td><td>{row.orderNo}</td><td className="post-improvement-sn-highlight">{row.sn || '—'}</td><td>{row.platform}</td><td>{row.returnCategory}</td><td>{row.returnReason || '—'}</td><td>{row.actualIssue || '—'}</td><td>{row.sku || '—'}</td><td className="post-improvement-voice">{row.customerReason || '—'}</td></tr>)}</tbody>
        </table>}
      </div>
      <div className="post-improvement-pagination">
        <span>第 {result.page} / {result.totalPages} 页，每页 20 条</span>
        <div><button disabled={page <= 1} onClick={() => setPage((value) => value - 1)}>上一页</button><button disabled={page >= result.totalPages} onClick={() => setPage((value) => value + 1)}>下一页</button></div>
      </div>
    </>}
  </div>;
}
