import type { ReturnRateTrendSeriesV2Dto } from '@shared/api.interface';
import { getReturnRateUpwardRisks } from '../../client/src/pages/ReturnRate/return-rate-risk';

function series(
  standardRate: number | null,
  collaborations: Array<{ subModel: string; rate: number | null }>,
): ReturnRateTrendSeriesV2Dto {
  return {
    key: 'product:GPA6',
    product: 'GPA6',
    label: '八爪鱼6',
    subModel: '',
    threshold: 0.025,
    hasStandardData: standardRate != null,
    hasCollaborationData: collaborations.length > 0,
    points: [
      {
        week: '2026-W43',
        standardRate,
        collaborationRate: null,
        standardSkuCount: standardRate == null ? 0 : 1,
        collaborationSkuCount: collaborations.length,
      },
    ],
    collaborationVariants: collaborations.map((item) => ({
      subModel: item.subModel,
      label: item.subModel,
      points: [
        {
          week: '2026-W43',
          returnRate: item.rate,
          skuCount: item.rate == null ? 0 : 1,
        },
      ],
    })),
  };
}

describe('getReturnRateUpwardRisks', () => {
  it('flags standard and each collaboration model independently', () => {
    const risks = getReturnRateUpwardRisks(
      series(0.04, [
        { subModel: '联名A', rate: 0.06 },
        { subModel: '联名B', rate: 0.02 },
      ]),
      series(0.03, [
        { subModel: '联名A', rate: 0.05 },
        { subModel: '联名B', rate: 0.03 },
      ]),
      '2026-W43',
    );

    expect(risks.map((risk) => risk.key)).toEqual(['standard', '联名A']);
    expect(risks[0]?.increase).toBeCloseTo(0.01);
    expect(risks[1]?.increase).toBeCloseTo(0.01);
  });

  it('does not warn for equal, lower, missing, or different-week values', () => {
    expect(
      getReturnRateUpwardRisks(
        series(0.03, [{ subModel: '联名A', rate: null }]),
        series(0.03, [{ subModel: '联名A', rate: 0.02 }]),
        '2026-W43',
      ),
    ).toEqual([]);
    expect(
      getReturnRateUpwardRisks(series(0.05, []), series(0.03, []), '2026-W44'),
    ).toEqual([]);
  });
});
