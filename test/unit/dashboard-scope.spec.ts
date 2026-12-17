import {
  isTrackedAfterSales,
  isTrackedProductWeek,
  monthlyAllocatedSales,
  weekMonthWeight,
  weeksIntersectingMonth,
  weeksBetween,
} from '../../shared/quality-scope';
import {
  exceedsReturnRateThreshold,
  formatOfficialReturnRate,
  hasVisibleRateIncrease,
} from '../../shared/return-rate-policy';

describe('monthly allocation and product tracking', () => {
  it('allocates both edges of November and conserves each source week', () => {
    expect(weekMonthWeight('2026-W44', '2026-10') * 700).toBe(600);
    expect(weekMonthWeight('2026-W44', '2026-11') * 700).toBe(100);
    expect(weekMonthWeight('2026-W49', '2026-11') * 700).toBe(100);
    expect(weekMonthWeight('2026-W49', '2026-12') * 700).toBe(600);
    const weeks = weeksIntersectingMonth('2026-11');
    expect(weeks).toEqual([
      '2026-W44',
      '2026-W45',
      '2026-W46',
      '2026-W47',
      '2026-W48',
      '2026-W49',
    ]);
    const values = Object.fromEntries(
      weeks.map((week) => [week, { F5PRO: 700 }]),
    );
    expect(monthlyAllocatedSales(values, '2026-11', ['F5PRO'])).toBe(3000);
  });

  it('covers ISO years, cross-year splits and leap day without rounding', () => {
    expect(weeksBetween('2026-W41', '2026-W44')).toEqual([
      '2026-W41',
      '2026-W42',
      '2026-W43',
      '2026-W44',
    ]);
    expect(weekMonthWeight('2020-W53', '2020-12') * 700).toBe(400);
    expect(weekMonthWeight('2020-W53', '2021-01') * 700).toBe(300);
    expect(weeksIntersectingMonth('2021-01')[0]).toBe('2020-W53');
    const weeks = weeksIntersectingMonth('2024-02');
    const days = weeks.reduce(
      (sum, week) => sum + weekMonthWeight(week, '2024-02') * 7,
      0,
    );
    expect(days).toBe(29);
    expect(
      weekMonthWeight('2024-W09', '2024-02') +
        weekMonthWeight('2024-W09', '2024-03'),
    ).toBe(1);
  });

  it('propagates missing and negative denominator cells and preserves confirmed zero', () => {
    const weeks = weeksIntersectingMonth('2026-11');
    const values: Record<
      string,
      Record<string, number | null>
    > = Object.fromEntries(weeks.map((week) => [week, { F5PRO: 0 }]));
    expect(monthlyAllocatedSales(values, '2026-11', ['F5PRO'])).toBe(0);
    values['2026-W49'].F5PRO = -5;
    expect(monthlyAllocatedSales(values, '2026-11', ['F5PRO'])).toBeNull();
    expect(values['2026-W49'].F5PRO).toBe(-5);
    values['2026-W49'].F5PRO = null;
    expect(monthlyAllocatedSales(values, '2026-11', ['F5PRO'])).toBeNull();
  });

  it('retains K5 through W37 and allocates only active days in boundary month', () => {
    expect(isTrackedProductWeek('K5', '2026-W37')).toBe(true);
    expect(isTrackedProductWeek('K5', '2026-W38')).toBe(false);
    expect(
      isTrackedAfterSales({
        product: 'K5',
        week: '2026-W38',
        date: '2026-09-14',
      }),
    ).toBe(false);
    const weeks = weeksIntersectingMonth('2026-09');
    const values = Object.fromEntries(weeks.map((week) => [week, { K5: 700 }]));
    expect(monthlyAllocatedSales(values, '2026-09', ['K5'])).toBe(1300);
    expect(monthlyAllocatedSales(values, '2026-11', ['K5'])).toBeNull();
  });
});

describe('return-rate display precision', () => {
  it('does not count equal or visually equal redline rates', () => {
    expect(exceedsReturnRateThreshold(0.025)).toBe(false);
    expect(exceedsReturnRateThreshold(0.0250000000001)).toBe(false);
    expect(exceedsReturnRateThreshold(0.0251)).toBe(true);
    expect(formatOfficialReturnRate(0.0250000000001)).toBe('2.50%');
    expect(formatOfficialReturnRate(0.0251)).toBe('2.51%');
  });

  it('does not produce a difference warning rounded to 0.00 percentage points', () => {
    expect(hasVisibleRateIncrease(0.030000000001, 0.03)).toBe(false);
    expect(hasVisibleRateIncrease(0.03004, 0.03)).toBe(false);
    expect(hasVisibleRateIncrease(0.0301, 0.03)).toBe(true);
  });
});
