/** Calendar dates are business dates in Asia/Shanghai, represented in UTC here. */
const DAY_MS = 86_400_000;
export const K5_TRACKING_STOP_WEEK = '2026-W38';
export const K5_TRACKING_STOP_DATE = '2026-09-14';

export function isoWeekMondayDate(week: string): Date {
  const [year, weekNumber] = week.split('-W').map(Number);
  const fourth = new Date(Date.UTC(year, 0, 4));
  fourth.setUTCDate(
    fourth.getUTCDate() - ((fourth.getUTCDay() + 6) % 7) + (weekNumber - 1) * 7,
  );
  return fourth;
}

function dateIsoWeek(date: Date): string {
  const thursday = new Date(date);
  thursday.setUTCDate(thursday.getUTCDate() + 4 - (thursday.getUTCDay() || 7));
  const year = thursday.getUTCFullYear();
  const number = Math.ceil(
    ((thursday.getTime() - Date.UTC(year, 0, 1)) / DAY_MS + 1) / 7,
  );
  return `${year}-W${String(number).padStart(2, '0')}`;
}

export function weeksIntersectingMonth(month: string): string[] {
  const [year, number] = month.split('-').map(Number);
  const first = new Date(Date.UTC(year, number - 1, 1));
  const end = Date.UTC(year, number, 1);
  const cursor = isoWeekMondayDate(dateIsoWeek(first));
  const weeks: string[] = [];
  while (cursor.getTime() < end) {
    weeks.push(dateIsoWeek(cursor));
    cursor.setUTCDate(cursor.getUTCDate() + 7);
  }
  return weeks;
}

export function weeksBetween(startWeek: string, endWeek: string): string[] {
  const cursor = isoWeekMondayDate(startWeek);
  const end = isoWeekMondayDate(endWeek);
  const weeks: string[] = [];
  while (cursor <= end) {
    weeks.push(dateIsoWeek(cursor));
    cursor.setUTCDate(cursor.getUTCDate() + 7);
  }
  return weeks;
}

export function isTrackedProductWeek(product: string, week: string): boolean {
  return product !== 'K5' || week < K5_TRACKING_STOP_WEEK;
}

export function isTrackedAfterSales(row: {
  product: string;
  week: string;
  date?: string;
}): boolean {
  if (row.product !== 'K5') return true;
  return row.date && /^\d{4}-\d{2}-\d{2}$/.test(row.date)
    ? row.date < K5_TRACKING_STOP_DATE
    : isTrackedProductWeek(row.product, row.week);
}

/** No rounding: a source week split between months always sums back to itself. */
export function weekMonthWeight(
  week: string,
  month: string,
  product?: string,
): number {
  const monday = isoWeekMondayDate(week);
  let days = 0;
  for (let index = 0; index < 7; index += 1) {
    const day = new Date(monday.getTime() + index * DAY_MS)
      .toISOString()
      .slice(0, 10);
    if (
      day.startsWith(month) &&
      (product !== 'K5' || day < K5_TRACKING_STOP_DATE)
    )
      days += 1;
  }
  return days / 7;
}

export function monthlyAllocatedSales(
  values: Record<string, Record<string, number | null>>,
  month: string,
  products: string[],
): number | null {
  const cells = weeksIntersectingMonth(month).flatMap((week: string) =>
    products.flatMap((product: string) => {
      const weight = weekMonthWeight(week, month, product);
      return weight > 0 ? [{ value: values[week]?.[product], weight }] : [];
    }),
  );
  if (
    !cells.length ||
    cells.some(
      ({ value }) => value == null || !Number.isFinite(value) || value < 0,
    )
  )
    return null;
  return cells.reduce(
    (sum, { value, weight }) => sum + Number(value) * weight,
    0,
  );
}
