import type { TicketRecordDto } from '@shared/api.interface';
import { parseDate } from './feishu-cli.adapter';

export const TICKET_SOURCE = {
  baseToken: 'demoResource',
  tableId: 'demoRef1045',
  name: '工单记录系统 · 工单表格',
  url: '#demo?table=demoRef1045',
};

function text(value: unknown): string {
  if (value == null) return '';
  if (Array.isArray(value)) return value.map(text).filter(Boolean).join('、');
  if (typeof value === 'object') {
    const item = value as Record<string, unknown>;
    return text(item.text ?? item.name ?? item.value ?? item.link);
  }
  return String(value).trim();
}

export function mapTicketSourceRecord(id: string, fields: Record<string, unknown>): TicketRecordDto | null {
  const created = parseDate(text(fields['登记时间']));
  if (!created) return null;
  return {
    id,
    bugCode: text(fields['工单编号']),
    product: text(fields['项目']) || '未填写项目',
    primaryIssue: text(fields['一级分类（负责人处理项）']),
    secondaryIssue: text(fields['二级分类（负责人处理项）']),
    tertiaryIssue: '',
    source: TICKET_SOURCE.name,
    status: text(fields['问题状态（负责人处理项）']),
    followUpStatus: '',
    owner: text(fields['负责人']),
    handler: text(fields['负责人']),
    detail: text(fields['问题详情']),
    followUpRecord: text(fields['跟进记录（负责人处理项）']),
    createdAt: created.toISOString(),
    // The new table has no close-time field. A resolved status is not a date.
    closedAt: null,
    closeDays: null,
    detailUrl: `${TICKET_SOURCE.url}&record=${encodeURIComponent(id)}`,
  };
}

export function isResolvedTicketStatus(status: string): boolean {
  return ['已解决', '已解决/待解散', '已解决/准备解散'].includes(status);
}
