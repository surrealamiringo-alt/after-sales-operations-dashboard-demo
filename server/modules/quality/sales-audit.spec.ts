import { canonicalSubModel, catalogSubModelRules, configuredSubModelRules, findJdSubModelRule } from '@shared/product-submodels';
import { DEFAULT_PRODUCT_MAPPINGS } from '@shared/api.interface';
import { aggregateJdSalesImport } from '@shared/jd-sales-import';
describe('sales scope audit', () => {
  it.each([
    ['GPA6PRO', 'GPA 6 Pro', 'K6Pro'],
    ['GPA6PRO', '八爪鱼6Pro标准版', 'K6Pro'],
    ['FP4', '冰原狼4 影之刃零联名款', 'FP4影之刃零'],
    ['FP4', '冰原狼4 -极地白', 'FP4极地白'],
  ])('normalizes %s/%s without losing the original row', (product, alias, expected) => {
    expect(canonicalSubModel(product, alias)).toBe(expected);
  });
  it('merges duplicate configured labels and excludes POP registry entries', () => {
    const mappings = DEFAULT_PRODUCT_MAPPINGS.map((m) => ({...m}));
    const rules = catalogSubModelRules(mappings);
    expect(new Set(rules.map((r) => JSON.stringify([r.productId,r.subModel]))).size).toBe(rules.length);
    expect(configuredSubModelRules(mappings).every((r) => r.jdSelfOperatedSkus.every((sku) => !sku.startsWith('102')))).toBe(true);
  });
  it('rejects POP even when a legacy upload map still supplies a product', () => {
    const result = aggregateJdSalesImport([{sku:'10280000000065',quantity:5}],['GPA6PRO'],new Map([['10280000000065','GPA6PRO']]));
    expect(result.recognizedRowCount).toBe(0);
    expect(findJdSubModelRule('10280000000065')).toBeUndefined();
  });
});
