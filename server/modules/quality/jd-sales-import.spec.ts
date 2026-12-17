import { aggregateJdSalesImport } from '@shared/jd-sales-import';
import { normalizeJdSku } from '@shared/product-submodels';

describe('JD sales import aggregation', () => {
  const products = ['GPA6', 'GPA6PRO'] as const;

  it('maps both GPA6 Endfield SKUs even when Excel changes their number format', () => {
    const result = aggregateJdSalesImport(
      [
        { sku: '100800000041.0', quantity: '12' },
        { sku: '1.00800000042E+11', quantity: '7' },
      ],
      products,
      new Map(),
    );

    expect(result.quantitiesByProduct.GPA6).toBe(19);
    expect(result.quantitiesBySubModel.GPA6).toMatchObject({
      'K6终末地·诀': 12,
      'K6终末地·卡缪': 7,
    });
    expect(result.quantitiesBySubModel.GPA6).not.toHaveProperty('K6标准版');
    expect(result.incompleteProductIds).toEqual([]);
  });

  it('distinguishes an explicit zero row from a sub-model absent from the upload', () => {
    const result = aggregateJdSalesImport(
      [{ sku: '100800000041', quantity: 0 }],
      products,
      new Map(),
    );

    expect(result.quantitiesBySubModel.GPA6).toHaveProperty('K6终末地·诀', 0);
    expect(result.quantitiesBySubModel.GPA6).not.toHaveProperty('K6标准版');
  });

  it('uses product-scoped item-name keywords when a mapped SKU has no exact sub-model rule', () => {
    const skuToProduct = new Map([
      [normalizeJdSku('NEW-END-FIELD-SKU'), 'GPA6'],
    ]);
    const result = aggregateJdSalesImport(
      [
        {
          sku: 'NEW-END-FIELD-SKU',
          quantity: 5,
          descriptions: ['示例 K6 终末地 诀 联名手柄'],
        },
      ],
      products,
      skuToProduct,
    );

    expect(result.quantitiesBySubModel.GPA6['K6终末地·诀']).toBe(5);
    expect(result.incompleteProductIds).toEqual([]);
  });

  it('keeps matched sub-model quantities when another SKU is unresolved', () => {
    const skuToProduct = new Map([
      [normalizeJdSku('UNKNOWN-GPA6-SUITE'), 'GPA6'],
    ]);
    const result = aggregateJdSalesImport(
      [
        { sku: '100800000041', quantity: 9 },
        { sku: 'UNKNOWN-GPA6-SUITE', quantity: 4 },
      ],
      products,
      skuToProduct,
    );

    expect(result.quantitiesByProduct.GPA6).toBe(13);
    expect(result.quantitiesBySubModel.GPA6['K6终末地·诀']).toBe(9);
    expect(result.quantitiesBySubModel.GPA6).not.toHaveProperty('K6标准版');
    expect(result.incompleteProductIds).toEqual(['GPA6']);
    expect(result.unmatchedSubModelSkus).toEqual(['UNKNOWN-GPA6-SUITE']);
  });
});
