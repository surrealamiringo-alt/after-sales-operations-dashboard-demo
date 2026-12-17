import type { ReturnRateTrendSeriesV2Dto } from '@shared/api.interface';
import { hasVisibleRateIncrease } from '@shared/return-rate-policy';

export type ReturnRateUpwardRisk = {
  key: string;
  label: string;
  variant: 'standard' | 'collaboration';
  sevenDayRate: number;
  thirtyDayRate: number;
  increase: number;
};

function isRate(value: number | null | undefined): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

export function getReturnRateUpwardRisks(
  sevenDaySeries: ReturnRateTrendSeriesV2Dto | undefined,
  thirtyDaySeries: ReturnRateTrendSeriesV2Dto | undefined,
  selectedWeek: string,
): ReturnRateUpwardRisk[] {
  if (!sevenDaySeries || !thirtyDaySeries) return [];

  const risks: ReturnRateUpwardRisk[] = [];
  const sevenDayStandard = sevenDaySeries.points.find(
    (point) => point.week === selectedWeek,
  )?.standardRate;
  const thirtyDayStandard = thirtyDaySeries.points.find(
    (point) => point.week === selectedWeek,
  )?.standardRate;

  if (
    isRate(sevenDayStandard) &&
    isRate(thirtyDayStandard) &&
    hasVisibleRateIncrease(sevenDayStandard, thirtyDayStandard)
  ) {
    risks.push({
      key: 'standard',
      label: '标准款',
      variant: 'standard',
      sevenDayRate: sevenDayStandard,
      thirtyDayRate: thirtyDayStandard,
      increase: sevenDayStandard - thirtyDayStandard,
    });
  }

  const thirtyDayCollaborations = new Map(
    thirtyDaySeries.collaborationVariants.map((item) => [item.subModel, item]),
  );
  sevenDaySeries.collaborationVariants.forEach((sevenDayItem) => {
    const thirtyDayItem = thirtyDayCollaborations.get(sevenDayItem.subModel);
    const sevenDayRate = sevenDayItem.points.find(
      (point) => point.week === selectedWeek,
    )?.returnRate;
    const thirtyDayRate = thirtyDayItem?.points.find(
      (point) => point.week === selectedWeek,
    )?.returnRate;
    if (
      !isRate(sevenDayRate) ||
      !isRate(thirtyDayRate) ||
      !hasVisibleRateIncrease(sevenDayRate, thirtyDayRate)
    ) {
      return;
    }
    risks.push({
      key: sevenDayItem.subModel,
      label: sevenDayItem.label,
      variant: 'collaboration',
      sevenDayRate,
      thirtyDayRate,
      increase: sevenDayRate - thirtyDayRate,
    });
  });

  return risks;
}
