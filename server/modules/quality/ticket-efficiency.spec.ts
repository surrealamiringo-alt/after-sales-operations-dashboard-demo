import type { TicketRecordDto } from '@shared/api.interface';
import {
  buildTicketEfficiencyDashboard,
  ticketIsoWeek,
} from './ticket-efficiency';

function ticket(
  id: string,
  createdAt: string,
  closedAt: string | null,
  product: string,
  status = closedAt ? '已解决' : '跟进中',
): TicketRecordDto {
  const closeDays = closedAt
    ? Math.round(
        (new Date(closedAt).getTime() - new Date(createdAt).getTime()) /
          86_400_000,
      )
    : null;
  return {
    id,
    bugCode: id,
    product,
    primaryIssue: '软件',
    secondaryIssue: '连接异常',
    tertiaryIssue: '',
    source: '客服端',
    status,
    followUpStatus: '',
    owner: '',
    handler: '',
    detail: '',
    followUpRecord: '',
    createdAt,
    closedAt,
    closeDays,
    detailUrl: `https://example.test/${id}`,
  };
}

describe('ticket efficiency metrics', () => {
  it('uses Asia/Shanghai business dates for ISO week boundaries', () => {
    expect(ticketIsoWeek('2026-11-15T16:00:00.000Z')).toBe('2026-W47');
  });

  it('defaults to the latest week with ticket activity', () => {
    const dashboard = buildTicketEfficiencyDashboard(
      {
        records: [ticket('A', '2026-11-15T16:00:00.000Z', null, '产品A')],
        totalRows: 1,
      },
      undefined,
      new Date('2026-11-24T04:00:00.000Z'),
    );
    expect(dashboard.overview.week).toBe('2026-W47');
  });

  it('calculates weekly flow, backlog and ranking as of the selected week', () => {
    const records = [
      ticket('A', '2026-11-15T16:00:00.000Z', null, '八爪鱼6系列'),
      ticket(
        'B',
        '2026-11-09T16:00:00.000Z',
        '2026-11-17T16:00:00.000Z',
        '黑武士5PRO',
      ),
      ticket('C', '2026-10-19T16:00:00.000Z', null, '黑武士5PRO'),
    ];
    const dashboard = buildTicketEfficiencyDashboard(
      { records, totalRows: records.length },
      '2026-W47',
      new Date('2026-11-20T04:00:00.000Z'),
    );

    expect(dashboard.overview).toMatchObject({
      newCount: 1,
      closedCount: 1,
      netChange: 0,
      openCount: 2,
      closeRate: 1,
      overallCloseRate: 0.3333,
      avgCloseDays: 8,
      p90CloseDays: 8,
      within7dCloseRate: 0,
      over7dOpenCount: 1,
      over14dOpenCount: 1,
      over30dOpenCount: 1,
    });
    expect(dashboard).not.toHaveProperty('openTickets');
    expect(dashboard).not.toHaveProperty('closedTickets');
    expect(dashboard.source.url).toContain('table=demoRef1045');
    expect(dashboard.source.url).not.toContain('view=');
    expect(dashboard.productRanking).toHaveLength(2);
    expect(dashboard.productRanking[0].efficiencyScore).toBeGreaterThanOrEqual(
      dashboard.productRanking[1].efficiencyScore,
    );
  });

  it('reports status/close-time conflicts without treating them as closed', () => {
    const records = [
      ticket('A', '2026-11-15T16:00:00.000Z', null, '八爪鱼6系列', '已解决'),
    ];
    const dashboard = buildTicketEfficiencyDashboard(
      { records, totalRows: 1 },
      '2026-W47',
      new Date('2026-11-20T04:00:00.000Z'),
    );
    expect(dashboard.overview.statusConflictCount).toBe(1);
    expect(dashboard.overview.openCount).toBe(1);
  });

  it('keeps historical close rate and ranking at the selected week end', () => {
    const records = [
      ticket('A', '2026-10-19T16:00:00.000Z', '2026-10-22T16:00:00.000Z', '产品A'),
      ticket('B', '2026-10-20T16:00:00.000Z', '2026-11-02T16:00:00.000Z', '产品B'),
      ticket('C', '2026-11-09T16:00:00.000Z', null, '未来产品'),
    ];
    const dashboard = buildTicketEfficiencyDashboard(
      { records, totalRows: 3 },
      '2026-W43',
      new Date('2026-11-24T04:00:00.000Z'),
    );
    expect(dashboard.overview.overallCloseRate).toBe(0.5);
    expect(dashboard.overview.openCount).toBe(1);
    expect(dashboard.productRanking.map((row) => row.product)).not.toContain('未来产品');
    expect(dashboard.overview.closedCount).toBe(1);
  });

  it('leaves close-time metrics blank for the new source and separates empty statuses', () => {
    const records = [
      ticket('new-resolved', '2026-12-07T00:00:00+08:00', null, '八爪鱼6系列', '已解决/待解散'),
      ticket('new-open', '2026-12-08T00:00:00+08:00', null, '冰原狼4', '排查中'),
      ticket('new-empty', '2026-12-09T00:00:00+08:00', null, '冰原狼4', ''),
    ];
    const result = buildTicketEfficiencyDashboard({ records, totalRows: 3, closeTimeAvailable: false }, '2026-W50', new Date('2026-12-14T06:00:00Z'));
    expect(result.overview).toMatchObject({ newCount: 3, closedCount: null, netChange: null, openCount: 1, closeRate: null, overallCloseRate: null, avgCloseDays: null });
    expect(result.source).toMatchObject({ closeTimeAvailable: false, resolvedStatusRecords: 1, unclassifiedStatusRecords: 1 });
    expect(result.productRanking.every((item) => item.efficiencyScore === null && item.rank === null)).toBe(true);
    expect(result.trend.every((item) => item.closedCount === null && item.openCount === null)).toBe(true);
  });
});
