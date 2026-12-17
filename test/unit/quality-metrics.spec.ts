import {
  compareRate,
  completedIsoWeeks,
  expandIsoWeekRange,
  formatIsoWeekRange,
  isoWeekEndingMonth,
  isHighFrequency,
  isQualityReturnExchange,
  isReturnExchangeRecord,
  latestAvailableCompletedWeek,
  latestCompletedMonth,
  latestCompletedIsoWeek,
  qualityReturnExchangeCount,
  ratioOfSums,
  safeRate,
} from '../../client/src/lib/quality-metrics';

const baseRecord = {
  id: '1',
  week: '2026-W31',
  month: '2026-08',
  date: '2026-08-01',
  product: 'F5PRO',
  productModel: '黑武士5Pro',
  orderNo: '1',
  sn: 'SN1',
  platform: '京东',
  productLine: '手柄线',
  returnReason: '摇杆不良',
  actualIssue: '摇杆偏移',
  sku: 'F5P',
  customerReason: '偏移',
  source: '飞书电子表格' as const,
};

describe('quality metrics', () => {
  test('quality returns and exchanges both count for standard variants', () => {
    expect(isQualityReturnExchange({ ...baseRecord, afterSalesType: '退货', returnCategory: '质量' })).toBe(true);
    expect(isQualityReturnExchange({ ...baseRecord, afterSalesType: '换货', returnCategory: '质量' })).toBe(true);
    expect(isQualityReturnExchange({ ...baseRecord, afterSalesType: '退货', returnCategory: '软件' })).toBe(false);
    expect(isQualityReturnExchange({ ...baseRecord, sku: '影之刃', afterSalesType: '退货', returnCategory: '质量' })).toBe(false);
    expect(isQualityReturnExchange({ ...baseRecord, sku: 'K6终末地·诀', afterSalesType: '退货', returnCategory: '质量' })).toBe(false);
  });

  test('recognizes returns and exchanges as issue records', () => {
    expect(isReturnExchangeRecord({ afterSalesType: '退货' })).toBe(true);
    expect(isReturnExchangeRecord({ afterSalesType: '换货' })).toBe(true);
    expect(isReturnExchangeRecord({ afterSalesType: '维修' })).toBe(false);
  });

  test('counts only quality return records', () => {
    const rows = [
      { ...baseRecord, afterSalesType: '退货' as const, returnCategory: '质量' },
      { ...baseRecord, id: '2', afterSalesType: '退货' as const, returnCategory: '软件' },
      { ...baseRecord, id: '3', afterSalesType: '换货' as const, returnCategory: '质量' },
      { ...baseRecord, id: '4', afterSalesType: '退货' as const, returnCategory: '质量' },
    ];
    expect(qualityReturnExchangeCount(rows)).toBe(3);
  });

  test('high frequency threshold is strictly greater than 1.5%', () => {
    expect(isHighFrequency(0.015)).toBe(false);
    expect(isHighFrequency(0.015001)).toBe(true);
  });

  test('uses ratio of sums and handles missing sales', () => {
    expect(ratioOfSums([{ returns: 10, sales: 100 }, { returns: 20, sales: 400 }])).toBe(0.06);
    expect(safeRate(12, null)).toBeNull();
    expect(compareRate(0.02, 0.01)).toBe(1);
  });

  test('formats ISO week as Monday to Sunday date range', () => {
    expect(formatIsoWeekRange('2026-W32')).toBe('08/03–08/09');
    expect(formatIsoWeekRange('2026-W33')).toBe('08/10–08/16');
  });

  test('expands an ISO week range even when its middle week has no data', () => {
    expect(expandIsoWeekRange('2026-W38', '2026-W40')).toEqual([
      '2026-W38',
      '2026-W39',
      '2026-W40',
    ]);
  });

  test('expands ISO week ranges across a year boundary in either direction', () => {
    const expectedWeeks = ['2026-W53', '2027-W01', '2027-W02'];
    expect(expandIsoWeekRange('2026-W53', '2027-W02')).toEqual(expectedWeeks);
    expect(expandIsoWeekRange('2027-W02', '2026-W53')).toEqual(expectedWeeks);
  });

  test('assigns weekly progress to the month containing the ISO-week Sunday', () => {
    expect(isoWeekEndingMonth('2026-W31')).toBe('2026-08');
    expect(isoWeekEndingMonth('2026-W32')).toBe('2026-08');
    expect(isoWeekEndingMonth('2026-W36')).toBe('2026-09');
  });

  test('uses the latest fully completed Shanghai ISO week for sales entry', () => {
    expect(latestCompletedIsoWeek(new Date('2026-08-27T04:00:00Z'))).toBe('2026-W34');
    expect(latestCompletedIsoWeek(new Date('2026-08-24T04:00:00Z'))).toBe('2026-W34');
    expect(latestCompletedIsoWeek(new Date('2026-08-23T04:00:00Z'))).toBe('2026-W33');
  });

  test('defaults to the latest available completed week when the current week has partial data', () => {
    expect(latestAvailableCompletedWeek(
      ['2026-W49', '2026-W48', '2026-W47'],
      new Date('2026-12-01T04:00:00Z'),
    )).toBe('2026-W48');
    expect(latestAvailableCompletedWeek(
      ['2026-W47', '2026-W49', '2026-W46'],
      new Date('2026-12-01T04:00:00Z'),
    )).toBe('2026-W47');
  });

  test('removes the current and future weeks from weekly dashboard options', () => {
    expect(completedIsoWeeks(
      ['2026-W50', '2026-W49', '2026-W48', '2026-W47'],
      new Date('2026-12-01T04:00:00Z'),
    )).toEqual(['2026-W48', '2026-W47']);
  });

  test('only includes a week after Shanghai Monday starts, including across New Year', () => {
    const weeks = ['2026-W49', '2026-W48', '2026-W47'];
    expect(latestAvailableCompletedWeek(weeks, new Date('2026-11-29T15:59:59Z'))).toBe('2026-W47');
    expect(latestAvailableCompletedWeek(weeks, new Date('2026-11-29T16:00:00Z'))).toBe('2026-W48');
    expect(latestAvailableCompletedWeek(
      ['2027-W01', '2026-W53', '2026-W52'],
      new Date('2027-01-03T16:00:00Z'),
    )).toBe('2026-W53');
  });

  test('does not default to an unfinished week when no completed data is available', () => {
    const now = new Date('2026-12-01T04:00:00Z');
    expect(latestAvailableCompletedWeek([], now)).toBeUndefined();
    expect(latestAvailableCompletedWeek(['2026-W49', '2026-W50'], now)).toBeUndefined();
  });

  test('uses the latest fully completed Shanghai calendar month', () => {
    expect(latestCompletedMonth(new Date('2026-10-28T04:00:00Z'))).toBe(
      '2026-09',
    );
    expect(latestCompletedMonth(new Date('2026-09-30T15:30:00Z'))).toBe(
      '2026-08',
    );
    expect(latestCompletedMonth(new Date('2026-12-31T16:30:00Z'))).toBe(
      '2026-12',
    );
  });

  test('handles ISO week years across New Year', () => {
    expect(latestCompletedIsoWeek(new Date('2027-01-04T04:00:00Z'))).toBe('2026-W53');
  });
});
