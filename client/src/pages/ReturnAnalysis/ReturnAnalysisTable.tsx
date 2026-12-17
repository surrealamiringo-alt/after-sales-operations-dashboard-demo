import React, { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, DatabaseZap } from 'lucide-react';
import type { AfterSalesPageDto, AfterSalesRecordDto } from '@shared/api.interface';
import { getAfterSalesRecords } from '@/api';
import type { ReturnAnalysisFilters, ReturnAnalysisPath } from './types';

interface ReturnAnalysisTableProps {
  filters: ReturnAnalysisFilters;
  path: ReturnAnalysisPath;
}

function ReturnAnalysisTable({ filters, path }: ReturnAnalysisTableProps) {
  const [page, setPage] = useState<number>(1);
  const [result, setResult] = useState<AfterSalesPageDto | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string>('');
  const filterKey = JSON.stringify(filters);
  const pathKey = JSON.stringify(path);

  useEffect(() => {
    setPage(1);
  }, [filterKey, pathKey]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    void getAfterSalesRecords({
      page,
      pageSize: 20,
      weeks: filters.weeks.join(','),
      products: filters.products.join(','),
      platforms: filters.platforms.join(','),
      afterSalesTypes: filters.afterSalesTypes.join(','),
      returnCategory: path.category || undefined,
      returnReason: path.reason || undefined,
      actualIssue: path.actualIssue || undefined,
      sortBy: 'date',
      sortOrder: 'desc',
    })
      .then((data: AfterSalesPageDto) => {
        if (active) setResult(data);
      })
      .catch(() => {
        if (active) setError('明细读取失败，请稍后重试。');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [filterKey, filters, page, path, pathKey]);

  const items: AfterSalesRecordDto[] = result?.items ?? [];

  return (
    <section className="return-detail-panel">
      <div className="return-detail-head">
        <div>
          <span>DETAIL VERIFICATION</span>
          <h3>对应售后明细</h3>
          <p>点击任一级后，这里只保留对应记录，方便逐条核对口径。</p>
        </div>
        <div className="return-detail-total">
          <DatabaseZap size={17} />
          <span>当前路径</span>
          <strong>{(result?.total ?? 0).toLocaleString('zh-CN')} 条</strong>
        </div>
      </div>

      {loading ? (
        <div className="return-table-state">正在读取明细…</div>
      ) : error ? (
        <div className="return-table-state error">{error}</div>
      ) : items.length === 0 ? (
        <div className="return-table-state">当前路径没有明细记录</div>
      ) : (
        <div className="return-table-wrap">
          <table>
            <thead>
              <tr>
                <th>时间</th>
                <th>售后类型</th>
                <th>产品</th>
                <th>商品型号</th>
                <th>订单号</th>
                <th>SN码</th>
                <th>平台</th>
                <th>退货类型（客服）</th>
                <th>退货原因</th>
                <th>实际备注</th>
                <th>客户退因</th>
              </tr>
            </thead>
            <tbody>
              {items.map((row: AfterSalesRecordDto) => (
                <tr key={row.id}>
                  <td>{row.date}</td>
                  <td>
                    <span className="return-type-tag">{row.afterSalesType}</span>
                  </td>
                  <td><strong>{row.product}</strong></td>
                  <td>{row.productModel || '—'}</td>
                  <td className="return-mono">{row.orderNo || '—'}</td>
                  <td className="return-mono">{row.sn || '—'}</td>
                  <td>{row.platform}</td>
                  <td>{row.returnCategory || '未分类'}</td>
                  <td className="return-long-copy">{row.returnReason || '—'}</td>
                  <td className="return-long-copy">{row.actualIssue || '—'}</td>
                  <td className="return-long-copy customer-reason-cell">
                    {row.customerReason || '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="return-detail-footer">
        <span>
          第 {result?.page ?? page} / {result?.totalPages ?? 1} 页
        </span>
        <div>
          <button
            type="button"
            disabled={page <= 1 || loading}
            onClick={() => setPage((value: number) => Math.max(1, value - 1))}
          >
            <ChevronLeft size={14} />上一页
          </button>
          <button
            type="button"
            disabled={page >= (result?.totalPages ?? 1) || loading}
            onClick={() => setPage((value: number) => value + 1)}
          >
            下一页<ChevronRight size={14} />
          </button>
        </div>
      </div>
    </section>
  );
}

export { ReturnAnalysisTable };
