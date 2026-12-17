/** Compare at the same 0.01 percentage-point precision shown to users. */
export function displayedRateUnits(rate: number): number {
  return Math.round((rate + Number.EPSILON) * 10_000);
}

export function formatOfficialReturnRate(rate: number): string {
  return `${(displayedRateUnits(rate) / 100).toFixed(2)}%`;
}

export function exceedsReturnRateThreshold(
  rate: number | null | undefined,
  threshold = 0.025,
): boolean {
  return (
    rate != null &&
    Number.isFinite(rate) &&
    displayedRateUnits(rate) > displayedRateUnits(threshold)
  );
}

export function hasVisibleRateIncrease(
  sevenDay: number,
  thirtyDay: number,
): boolean {
  return Math.round((sevenDay - thirtyDay + Number.EPSILON) * 10_000) > 0;
}
