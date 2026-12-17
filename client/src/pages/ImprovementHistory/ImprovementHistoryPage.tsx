import { useEffect, useMemo, useState } from 'react';
import { isAxiosError } from 'axios';
import { ChevronDown, Plus, Save, X } from 'lucide-react';
import type {
  ImprovementHistoryDto, ImprovementHistoryInput, ImprovementHistoryOptionsDto,
  ImprovementScopeDto,
} from '@shared/api.interface';
import { parseImprovementSn } from '@shared/improvement-history';
import {
  getImprovementHistories, getImprovementHistoryOptions,
  saveImprovementHistory, restoreImprovementHistory,
} from '../../api';
import { displaySubModelName } from '../../lib/product-display';
import './ImprovementHistoryPage.css';

const KINDS = ['结构变更', '改善物料', '验证物料', '包材变更', '固件变更'];
const scopeKey = (s: Pick<ImprovementScopeDto, 'product' | 'sku'>) => JSON.stringify([s.product, s.sku]);
const blank = (): ImprovementHistoryInput => ({
  kind: '结构变更', action: '', issues: [], scopes: [], mode: 'sn', enabled: true, note: '',
});
function errorText(error: unknown) {
  if (isAxiosError(error)) {
    const data = error.response?.data as { message?: string | string[]; error_message?: string; error?: { message?: string } };
    const message = data?.error_message ?? data?.message ?? data?.error?.message;
    if (message) return Array.isArray(message) ? message.join('，') : message;
  }
  return error instanceof Error ? error.message : '操作失败，请稍后重试';
}

function HistoryMultiSelect({ label, values, options, onChange, allLabel }: {
  label: string; values: string[]; options: Array<{ value: string; label: string }>;
  onChange: (v: string[]) => void; allLabel: string;
}) {
  const all = options.length > 0 && options.every((o) => values.includes(o.value));
  return <details className="multi-select-wrap ih-multiselect">
    <summary aria-label={label}><span>{!values.length ? '请选择' + label :
      all ? allLabel : values.length === 1 ? options.find((o) => o.value === values[0])?.label :
        '已选 ' + values.length + ' 项'}</span><ChevronDown size={15} /></summary>
    <div className="multi-select-menu">
      <button type="button" className="multi-select-all"
        onClick={() => onChange(all ? [] : options.map((o) => o.value))}>{all ? '清空选择' : '全选'}</button>
      {!options.length && <span className="ih-muted">请先选择产品</span>}
      {options.map((option) => <label key={option.value} className="multi-select-option">
        <input type="checkbox" checked={values.includes(option.value)}
          onChange={() => onChange(values.includes(option.value)
            ? values.filter((v) => v !== option.value) : [...values, option.value])} />
        <span>{option.label}</span>
      </label>)}
    </div>
  </details>;
}

export default function ImprovementHistoryPage({ backendOnline }: { backendOnline: boolean }) {
  const [options, setOptions] = useState<ImprovementHistoryOptionsDto | null>(null);
  const [histories, setHistories] = useState<ImprovementHistoryDto[]>([]);
  const [draft, setDraft] = useState<ImprovementHistoryInput | null>(null);
  const [editing, setEditing] = useState<ImprovementHistoryDto | null>(null);
  const [products, setProducts] = useState<string[]>([]);
  const [keyword, setKeyword] = useState('');
  const [problemSearch, setProblemSearch] = useState('');
  const [reason, setReason] = useState('');
  const [expandedId, setExpandedId] = useState('');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [revision, setRevision] = useState<Record<string, number>>({});

  const refresh = async () => {
    const [records, catalog] = await Promise.all([getImprovementHistories(), getImprovementHistoryOptions()]);
    setHistories(records); setOptions(catalog);
    return records;
  };
  useEffect(() => {
    if (!backendOnline) { setLoading(false); return; }
    let active = true;
    setLoading(true);
    Promise.all([getImprovementHistories(), getImprovementHistoryOptions()])
      .then(([records, catalog]) => {
        if (!active) return;
        setHistories(records); setOptions(catalog);
        const id = sessionStorage.getItem('quality-improvement-history-id');
        if (id) { setExpandedId(id); sessionStorage.removeItem('quality-improvement-history-id'); }
      })
      .catch((e: unknown) => { if (active) setError(errorText(e)); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [backendOnline]);

  const selectedSkuKeys = draft?.scopes.map(scopeKey) ?? [];
  const skuOptions = (options?.skus ?? []).filter((s) => products.includes(s.product));
  const availableIssues = useMemo(() => [...new Set(
    (options?.issueOptions ?? []).filter((s) =>
      draft?.scopes.some((scope) => scope.product === s.product && scope.sku === s.sku))
      .flatMap((s) => s.issues),
  )].sort((a, b) => a.localeCompare(b, 'zh-CN')), [options, draft?.scopes]);
  const matches = problemSearch.trim() ? availableIssues.filter((s) =>
    s.toLocaleLowerCase().includes(problemSearch.trim().toLocaleLowerCase()) && !draft?.issues.includes(s)) : [];
  const visible = histories.filter((h) => !keyword.trim() ||
    [h.action, h.kind, h.note, ...h.issues, ...h.scopes.flatMap((s) =>
      [s.product, s.sku, s.startSn])].join(' ').toLowerCase().includes(keyword.trim().toLowerCase()));

  const startEdit = (row?: ImprovementHistoryDto) => {
    setError(''); setMessage(''); setReason(''); setProblemSearch('');
    setEditing(row ?? null);
    setDraft(row ? structuredClone(row) : blank());
    setProducts(row ? [...new Set(row.scopes.map((s) => s.product))] : []);
  };
  const selectProducts = (next: string[]) => {
    if (!draft) return;
    setProducts(next);
    const retained = draft.scopes.filter((s) => next.includes(s.product));
    const newProducts = next.filter((p) => !products.includes(p));
    const added = (options?.skus ?? []).filter((s) => newProducts.includes(s.product))
      .map((s) => ({ ...s, startSn: '', endSn: '' }));
    const scopes = [...retained, ...added];
    const tags = new Set((options?.issueOptions ?? []).filter((s) =>
      scopes.some((scope) => scopeKey(scope) === scopeKey(s))).flatMap((s) => s.issues));
    setDraft({ ...draft, scopes, issues: draft.issues.filter((i) => tags.has(i)) });
    setProblemSearch('');
  };
  const selectSkus = (keys: string[]) => {
    if (!draft) return;
    const scopes = skuOptions.filter((s) => keys.includes(scopeKey(s))).map((s) =>
      draft.scopes.find((v) => scopeKey(v) === scopeKey(s)) ?? { ...s, startSn: '', endSn: '' });
    const tags = new Set((options?.issueOptions ?? []).filter((s) =>
      scopes.some((scope) => scopeKey(scope) === scopeKey(s))).flatMap((s) => s.issues));
    setDraft({ ...draft, scopes, issues: draft.issues.filter((i) => tags.has(i)) });
    setProblemSearch('');
  };
  const changeScope = (index: number, patch: Partial<ImprovementScopeDto>) => {
    if (draft) setDraft({ ...draft, scopes: draft.scopes.map((s, i) => i === index ? { ...s, ...patch } : s) });
  };
  const save = async () => {
    if (!draft || busy) return;
    setBusy(true); setError(''); setMessage('');
    try {
      const record = await saveImprovementHistory({
        ...draft, expectedRevision: editing?.revision, reason,
      }, editing?.id);
      await refresh(); setDraft(null); setEditing(null); setExpandedId(record.id);
      setMessage('改善履历已保存，周仪表盘将按最新规则高亮 SN');
    } catch (e) { setError(errorText(e)); }
    finally { setBusy(false); }
  };
  const restore = async (row: ImprovementHistoryDto) => {
    const target = revision[row.id];
    if (!target || target === row.revision) return;
    const restoreReason = window.prompt('请输入恢复历史版本的原因');
    if (!restoreReason?.trim()) return;
    setBusy(true); setError('');
    try {
      await restoreImprovementHistory(row.id, row.revision, target, restoreReason.trim());
      await refresh(); setMessage('历史版本已恢复，原修改记录保留');
    } catch (e) { setError(errorText(e)); }
    finally { setBusy(false); }
  };
  const disabled = !backendOnline || busy || !draft?.action.trim() || !draft.scopes.length ||
    (draft.enabled && (!draft.issues.length || draft.scopes.some((s) =>
      !parseImprovementSn(s.startSn) || (draft.mode === 'range' && !parseImprovementSn(s.endSn))))) ||
    (!!editing && !reason.trim());

  return <div className="ih-page">
    <header className="ih-header"><div><span>IMPROVEMENT HISTORY</span><h2>改善履历管理</h2></div>
      {!draft && <button className="primary-button" disabled={!options || busy}
        onClick={() => startEdit()}><Plus size={16} />新增履历</button>}</header>
    {!backendOnline && <div className="ih-error">服务未连接，恢复连接后可录入和查看履历</div>}
    {error && <div className="ih-error" role="alert">{error}</div>}
    {message && <div className="ih-success" role="status">{message}</div>}
    {loading && <div className="ih-empty">正在加载改善履历…</div>}
    {draft && options && <section className="ih-form">
      <div className="ih-row-between"><h3>{editing ? '更正改善履历' : '手动新增履历'}</h3>
        <button className="ghost-button" disabled={busy} onClick={() => setDraft(null)}><X size={16} />返回列表</button></div>
      <fieldset disabled={busy} className="ih-fieldset">
      <div className="ih-grid-two">
        <div className="ih-field"><label>产品（SPU）</label><HistoryMultiSelect label="产品"
          values={products} options={options.products.map((p) => ({ value: p, label: p }))}
          onChange={selectProducts} allLabel="全部产品" /></div>
        <div className="ih-field"><label>款式（SKU）</label><HistoryMultiSelect label="款式"
          values={selectedSkuKeys} options={skuOptions.map((s) => ({
            value: scopeKey(s), label: s.product + ' · ' + displaySubModelName(s.sku),
          }))} onChange={selectSkus} allLabel="全部款式（标准款+联名款）" /></div>
      </div>
      <div className="ih-grid-three">
        <label className="ih-field">改善类型<select value={draft.kind}
          onChange={(e) => setDraft({ ...draft, kind: e.target.value })}>
          {KINDS.map((kind) => <option key={kind}>{kind}</option>)}</select></label>
        <label className="ih-field">改善事件<textarea rows={1} value={draft.action} maxLength={2000}
          onChange={(e) => setDraft({ ...draft, action: e.target.value })} placeholder="填写工厂采取的改善动作" /></label>
        <div className="ih-field ih-issues"><label htmlFor="ih-problem-search">改善问题</label>
          <input id="ih-problem-search" type="search" value={problemSearch}
            onChange={(e) => setProblemSearch(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') setProblemSearch('');
              if (e.key === 'Enter' && !e.nativeEvent.isComposing && matches[0]) {
                e.preventDefault(); setDraft({ ...draft, issues: [...draft.issues, matches[0]] }); setProblemSearch('');
              }
            }} placeholder="搜索实际备注标签" />
          {problemSearch.trim() && <div className="ih-suggestions">
            {matches.length ? matches.slice(0, 30).map((issue) => <button key={issue} type="button"
              onClick={() => { setDraft({ ...draft, issues: [...draft.issues, issue] }); setProblemSearch(''); }}>
              {issue}</button>) : <span>未找到匹配标签</span>}</div>}
          {!!draft.issues.length && <div className="ih-tags">{draft.issues.map((issue) =>
            <button key={issue} type="button" className="ih-tag" aria-label={'移除' + issue}
              onClick={() => setDraft({ ...draft, issues: draft.issues.filter((v) => v !== issue) })}>
              {issue}<X size={12} /></button>)}</div>}
          {editing && draft.issues.some((issue) => !availableIssues.includes(issue)) &&
            <span className="ih-muted">已保留历史标签</span>}
        </div>
      </div>
      <div className="ih-grid-two">
        <label className="ih-field">生效方式<select value={draft.mode}
          onChange={(e) => setDraft({ ...draft, mode: e.target.value as ImprovementHistoryInput['mode'] })}>
          <option value="sn">SN 首台起（含本台）</option>
          <option value="week">整周起（以导入 SN 解析周数）</option>
          <option value="range">指定 SN 区间（含首尾）</option>
        </select></label>
        <label className="ih-check"><input type="checkbox" checked={draft.enabled}
          onChange={(e) => setDraft({ ...draft, enabled: e.target.checked })} />启用改善后异常追踪</label>
      </div>
      <div className="ih-scope-list">
        {!draft.scopes.length && <span className="ih-muted">选择产品和款式后填写对应导入 SN</span>}
        {draft.scopes.map((s, i) => {
          const parsed = parseImprovementSn(s.startSn);
          return <div className="ih-scope" key={scopeKey(s)}>
            <strong>{s.product} · {displaySubModelName(s.sku)}</strong>
            <div className="ih-grid-two">
              <label className="ih-field">导入 SN<input value={s.startSn} maxLength={30} placeholder="输入完整 SN"
                onChange={(e) => changeScope(i, { startSn: e.target.value })} /></label>
              <label className="ih-field">导入周数<input readOnly
                value={parsed ? parsed.year + ' 年第 ' + String(parsed.week).padStart(2, '0') + ' 周' : ''}
                placeholder="输入 SN 后自动生成" /></label>
            </div>
            {s.startSn.trim() && !parsed && <span className="ih-error">SN 格式或生产周无效，请核对完整 SN</span>}
            {draft.mode === 'range' && <label className="ih-field">结束 SN（含本台）
              <input value={s.endSn} onChange={(e) => changeScope(i, { endSn: e.target.value })}
                placeholder="输入同前缀的结束 SN" maxLength={30} /></label>}
          </div>;
        })}
      </div>
      <label className="ih-field">备注<textarea rows={2} value={draft.note} maxLength={4000}
        onChange={(e) => setDraft({ ...draft, note: e.target.value })} placeholder="选填" /></label>
      {editing && <label className="ih-field">更正原因<input value={reason} maxLength={500}
        onChange={(e) => setReason(e.target.value)} placeholder="说明更正原因，原版本会保留" /></label>}
      <div className="ih-row-between ih-form-footer"><span className="ih-muted">
        首台 SN 含本台，跨前缀不比较流水号</span>
        <button className="primary-button" disabled={disabled} onClick={() => void save()}>
          <Save size={16} />{busy ? '正在保存…' : '保存履历'}</button></div>
      </fieldset>
    </section>}
    {!draft && !loading && <section className="ih-list">
      <div className="ih-row-between"><input className="ih-search" type="search" value={keyword}
        onChange={(e) => setKeyword(e.target.value)} placeholder="搜索产品、款式、问题、改善事件或 SN" />
        <span className="ih-muted">{visible.length} 条改善履历</span></div>
      {!visible.length && <div className="ih-empty">{keyword ? '没有匹配的改善履历' : '暂无改善履历，点击“新增履历”开始录入'}</div>}
      {visible.map((row) => <article key={row.id} className="ih-entry">
        <div className="ih-row-between"><div className="ih-entry-title"><span className="ih-kind">{row.kind}</span>
          <h3>{row.action}</h3><span className="ih-muted">{row.enabled ? '追踪中' : '仅存档'}</span></div>
          <div className="ih-actions"><button className="ghost-button" onClick={() => setExpandedId(expandedId === row.id ? '' : row.id)}>
            {expandedId === row.id ? '收起' : '查看履历'}</button><button className="ghost-button" disabled={busy}
              onClick={() => startEdit(row)}>更正</button></div></div>
        <div className="ih-tags">{row.issues.map((issue) => <span className="ih-tag" key={issue}>{issue}</span>)}</div>
        {row.scopes.map((s) => <div key={scopeKey(s)} className="ih-scope-summary">
          <strong>{s.product} · {displaySubModelName(s.sku)}</strong>
          <span className="ih-sn">{s.startSn || '未填 SN'}{row.mode === 'range' ? ' 至 ' + s.endSn : ' 起'}</span>
          <span className="ih-muted">{parseImprovementSn(s.startSn)?.productionWeek ?? ''}</span>
        </div>)}
        {expandedId === row.id && <div className="ih-revisions">
          {row.note && <p>{row.note}</p>}
          <span className="ih-muted">当前版本 {row.revision} · {row.mode === 'sn' ? 'SN 首台起（含本台）' :
            row.mode === 'range' ? '指定区间' : '整周生效'}</span>
          {row.history.map((v) => <div key={v.revision} className="ih-revision">
            <b>版本 {v.revision}</b><span>{v.reason}</span>
            <time>{new Date(v.savedAt).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false })}</time>
            <span>{v.value.action}</span>
            <span className="ih-sn">{v.value.scopes.map((s) => s.product + ' · ' +
              displaySubModelName(s.sku) + ' ' + s.startSn + (v.value.mode === 'range' ? '～' + s.endSn : '')).join('；')}</span>
          </div>)}
          {row.history.length > 1 && <div className="ih-actions">
            <select aria-label="选择恢复的历史版本" value={revision[row.id] ?? ''}
              onChange={(e) => setRevision({ ...revision, [row.id]: Number(e.target.value) })}>
              <option value="">选择历史版本</option>{row.history.filter((v) => v.revision !== row.revision)
                .map((v) => <option key={v.revision} value={v.revision}>版本 {v.revision} · {v.reason}</option>)}
            </select><button className="ghost-button" disabled={busy || !revision[row.id]}
              onClick={() => void restore(row)}>恢复此版本</button>
          </div>}
        </div>}
      </article>)}
    </section>}
  </div>;
}
