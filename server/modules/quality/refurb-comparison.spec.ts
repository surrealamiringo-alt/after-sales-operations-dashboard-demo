import {
  classifyIssueScope,
  normalizeComparisonIssue,
  normalizeComparisonIssues,
  normalizeRefurbIssue,
} from './refurb-comparison';
import { QualityService } from './quality.service';

describe('refurbishment and after-sales issue normalization', () => {
  it('一个翻新问题可人工匹配多个售后标签', () => {
    const mappings = [
      { id: 'm1', product: 'FP4', sourceLabel: '外观不良', targetLabel: '外观脏污', enabled: true, note: '' },
      { id: 'm2', product: 'FP4', sourceLabel: '外观不良', targetLabel: '外观瑕疵', enabled: true, note: '' },
    ];
    expect(normalizeComparisonIssues('外观不良', 'FP4', mappings)).toEqual([
      { canonical: '外观脏污', mapped: true, manual: true },
      { canonical: '外观损伤', mapped: true, manual: true },
    ]);
  });
  it.each([
    ['不开机', '无法开机'],
    ['无法正常开机：5只', '无法开机'],
    ['上壳磕碰刮花 2个', '外观损伤'],
    ['摇杆漂移', '摇杆偏移'],
    ['摇杆顿挫', '摇杆卡涩'],
    ['LTRT异响', '扳机异响'],
    ['L3R3自动触发', 'L3R3不良'],
    ['L3R3不良', 'L3R3不良'],
  ])('normalizes %s to %s', (raw, canonical) => {
    expect(normalizeRefurbIssue(raw)).toEqual({ canonical, mapped: true });
  });

  it('keeps distinct joystick issue families separate', () => {
    expect(normalizeRefurbIssue('摇杆异响').canonical).toBe('摇杆异响');
    expect(normalizeRefurbIssue('摇杆偏移').canonical).toBe('摇杆偏移');
    expect(normalizeRefurbIssue('摇杆卡涩').canonical).toBe('摇杆卡涩');
  });

  it('preserves an unknown description and marks it for mapping', () => {
    expect(normalizeRefurbIssue('特殊复现问题：3只')).toEqual({
      canonical: '特殊复现问题',
      mapped: false,
    });
  });

  it('classifies the three source relationships', () => {
    expect(classifyIssueScope(true, false)).toBe('refurb-only');
    expect(classifyIssueScope(true, true)).toBe('shared');
    expect(classifyIssueScope(false, true)).toBe('after-sales-only');
  });

  it('uses a product-scoped manual mapping for unmatched professional labels', () => {
    expect(
      normalizeComparisonIssue('摇杆中心值偏离', 'FP4', [
        {
          id: 'mapping-1',
          product: 'FP4',
          sourceLabel: '摇杆中心值偏离',
          targetLabel: '摇杆漂移',
          enabled: true,
          note: '',
        },
      ]),
    ).toEqual({ canonical: '摇杆偏移', mapped: true, manual: true });
  });
});

describe('refurbishment comparison table aggregation', () => {
  it('groups a single week and sorts by refurbishment defect rate', async () => {
    const baseAfterSales = {
      month: '2026-10',
      date: '2026-10-12',
      afterSalesType: '退货' as const,
      product: 'P1',
      productModel: 'P1',
      orderNo: '',
      sn: '',
      platform: '京东',
      productLine: '',
      returnCategory: '质量',
      returnReason: '',
      sku: '',
      customerReason: '',
      source: '飞书电子表格' as const,
    };
    const data = {
      warehouseSales: { 抖音: {}, 天猫: {} },
      warehouseSalesSyncedAt: null,
      productMappings: [],
      issueMappings: [],
      sales: {},
      refurbishmentRecords: [
        {
          id: 'r1',
          week: '2026-W42',
          date: '2026-10-12',
          product: 'P1',
          productModel: 'P1',
          sku: 'P1',
          category: '功能',
          issue: '不开机',
          normalizedIssue: '无法开机',
          quantity: 3,
          totalInput: 10,
          totalDefects: 4,
          defectRate: null,
          defectShare: null,
          note: '',
        },
        {
          id: 'r2',
          week: '2026-W42',
          date: '2026-10-12',
          product: 'P1',
          productModel: 'P1',
          sku: 'P1',
          category: '操控',
          issue: '摇杆漂移',
          normalizedIssue: '摇杆偏移',
          quantity: 1,
          totalInput: 10,
          totalDefects: 4,
          defectRate: null,
          defectShare: null,
          note: '',
        },
        {
          id: 'r3',
          week: '2026-W42',
          date: '2026-10-12',
          product: 'P2',
          productModel: 'P2',
          sku: 'P2',
          category: '功能',
          issue: '无法充电',
          normalizedIssue: '无法充电',
          quantity: 9,
          totalInput: 10,
          totalDefects: 10,
          defectRate: null,
          defectShare: null,
          note: '',
        },
      ],
      records: [
        {
          ...baseAfterSales,
          id: 'a1',
          week: '2026-W42',
          actualIssue: '无法正常开机',
        },
        {
          ...baseAfterSales,
          id: 'a2',
          week: '2026-W42',
          actualIssue: '不开机',
        },
        {
          ...baseAfterSales,
          id: 'a3',
          week: '2026-W42',
          actualIssue: '充不进电',
        },
      ],
    };
    const service = new QualityService(
      { read: () => data } as never,
      {} as never,
    );
    const result = await service.getRefurbComparison({
      weeks: ['2026-W41', '2026-W42'],
      products: ['P1', 'P2'],
    });
    const shared = result.issues.find((row) => row.issue === '无法开机');
    const refurbOnly = result.issues.find((row) => row.issue === '摇杆偏移');
    const afterOnly = result.issues.find((row) => row.issue === '无法充电');

    expect(shared).toMatchObject({
      week: '2026-W42',
      product: 'P1',
      scope: 'shared',
      refurbishmentQuantity: 3,
      refurbishmentDefectRate: 0.75,
      refurbishmentDefectShare: 0.3,
      afterSalesCases: 2,
      refurbishmentShare: 0.75,
      afterSalesShare: 2 / 3,
    });
    expect(result.filters.selectedWeeks).toEqual(['2026-W42']);
    expect(result.issues[0]?.issue).toBe('无法开机');
    expect(result.issues.map((row) => row.product)).toEqual([
      'P1',
      'P1',
      'P1',
      'P2',
    ]);
    expect(refurbOnly).toMatchObject({
      scope: 'refurb-only',
      refurbishmentShare: 0.25,
    });
    expect(afterOnly).toMatchObject({
      scope: 'after-sales-only',
      afterSalesShare: 1 / 3,
    });
    expect(
      Object.values(result.composition).reduce(
        (sum, item) => sum + item.share,
        0,
      ),
    ).toBeCloseTo(1);
  });

  it('matches the weekly dashboard product scope until a SKU is selected', async () => {
    const baseAfterSales = {
      month: '2026-10',
      date: '2026-10-12',
      afterSalesType: '退货' as const,
      product: 'F5PRO',
      productModel: 'F5PRO',
      orderNo: '',
      sn: '',
      platform: '京东',
      productLine: '',
      returnCategory: '质量',
      returnReason: '',
      sku: 'F5P',
      customerReason: '',
      source: '飞书电子表格' as const,
    };
    const week = '2026-W42';
    const data = {
      productMappings: [],
      issueMappings: [],
      refurbishmentRecords: [
        {
          id: 'r1',
          week,
          date: '2026-10-12',
          product: 'F5PRO',
          productModel: 'F5PRO',
          sku: 'F5P',
          category: '功能',
          issue: '不开机',
          normalizedIssue: '无法开机',
          quantity: 2,
          totalInput: 40,
          totalDefects: 8,
          defectRate: 0.25,
          defectShare: 0.05,
          note: '',
        },
      ],
      records: [
        { ...baseAfterSales, id: 'a1', week, actualIssue: '不开机' },
        { ...baseAfterSales, id: 'a2', week, actualIssue: '无法正常开机' },
        {
          ...baseAfterSales,
          id: 'a3',
          week,
          sku: 'F5PRO-OTHER',
          actualIssue: '不开机',
        },
      ],
      sales: { [week]: { F5PRO: 200 } },
      salesBreakdown: {
        [week]: {
          F5PRO: {
            selfOperatedQuantity: 150,
            selfOperatedBySubModel: { F5P: 100 },
            popQuantity: 50,
            popBySubModel: { F5P: 0 },
          },
        },
      },
      warehouseSales: {
        抖音: { [week]: { F5PRO: 50 } },
        天猫: { [week]: { F5PRO: 50 } },
      },
      warehouseSubModelSales: {
        抖音: { [week]: { F5PRO: { F5P: 20 } } },
        天猫: { [week]: { F5PRO: { F5P: 30 } } },
      },
      warehouseSalesSyncedAt: '2026-10-19T04:00:00.000Z',
      revisions: { warehouseCaliber: { physicalOutbound: 1 } },
      sources: [],
    };
    const service = new QualityService(
      { read: () => data } as never,
      {} as never,
    );

    const productResult = await service.getRefurbComparison({ weeks: [week] });
    expect(productResult.issues[0]).toMatchObject({
      product: 'F5PRO',
      sku: '',
      scope: 'shared',
      afterSalesCases: 3,
      afterSalesSales: 250,
      afterSalesRate: 3 / 250,
    });

    const skuResult = await service.getRefurbComparison({
      weeks: [week],
      sku: 'F5P',
    });
    expect(skuResult.issues[0]).toMatchObject({
      product: 'F5PRO',
      sku: 'F5P',
      afterSalesCases: 2,
      afterSalesSales: 150,
      afterSalesRate: 2 / 150,
    });
  });

  it('defaults to the latest available week even when only refurbishment has data', async () => {
    const data = {
      warehouseSales: { 抖音: {}, 天猫: {} },
      warehouseSalesSyncedAt: null,
      productMappings: [],
      issueMappings: [],
      sales: {},
      refurbishmentRecords: [
        {
          id: 'r42',
          week: '2026-W42',
          date: '2026-10-12',
          product: 'F5PRO',
          productModel: 'F5PRO',
          sku: 'F5P',
          category: '功能',
          issue: '不开机',
          normalizedIssue: '无法开机',
          quantity: 2,
          totalInput: 40,
          totalDefects: 8,
          defectRate: 0.25,
          defectShare: 0.05,
          note: '',
        },
        {
          id: 'r43',
          week: '2026-W43',
          date: '2026-10-19',
          product: 'GPA6PRO',
          productModel: 'GPA6PRO',
          sku: 'GPA6PRO',
          category: '功能',
          issue: '不开机',
          normalizedIssue: '无法开机',
          quantity: 1,
          totalInput: 20,
          totalDefects: 4,
          defectRate: 0.25,
          defectShare: 0.05,
          note: '',
        },
      ],
      records: [
        {
          id: 'a42',
          week: '2026-W42',
          month: '2026-10',
          date: '2026-10-12',
          afterSalesType: '退货' as const,
          product: 'F5PRO',
          productModel: 'F5PRO',
          orderNo: '',
          sn: '',
          platform: '京东',
          productLine: '',
          returnCategory: '质量',
          returnReason: '',
          actualIssue: '不开机',
          sku: 'F5P',
          customerReason: '',
          source: '飞书电子表格' as const,
        },
      ],
    };
    const service = new QualityService(
      { read: () => data } as never,
      {} as never,
    );

    const result = await service.getRefurbComparison({});

    expect(result.filters.availableWeeks).toEqual(['2026-W42', '2026-W43']);
    expect(result.filters.selectedWeeks).toEqual(['2026-W43']);
    expect(result.filters.availableProducts).toContain('GPA6PRO');
    expect(result.filters.subModelsByProduct.GPA6PRO).toContain('K6Pro');
    expect(result.issues).toEqual([
      expect.objectContaining({
        week: '2026-W43',
        product: 'GPA6PRO',
        scope: 'refurb-only',
      }),
    ]);
    expect(result.totals.afterSalesCases).toBe(0);
  });
});
