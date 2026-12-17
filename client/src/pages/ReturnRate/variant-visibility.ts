import type { ReturnRateTrendSeriesV2Dto } from '@shared/api.interface';

export interface VariantVisibility {
  standard: boolean;
  collaboration: boolean;
}

export function visibleReturnRateVariants(
  series: ReturnRateTrendSeriesV2Dto,
  visibility: VariantVisibility,
) {
  return (series.variants ?? []).filter((item) =>
    item.variantType === '联名款'
      ? visibility.collaboration
      : visibility.standard,
  );
}
