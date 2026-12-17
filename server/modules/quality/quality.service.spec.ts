import type { QualityStoreData } from './quality.store';
import { mergeAfterSalesSourceRecords, type AfterSalesReplacementScope } from '@shared/after-sales-sources';
import {
  isStandardAfterSalesRecord,
  latestCompletedIsoWeek,
parseImprovementWeek,
  parseImprovementSnThreshold,
  parseSnSerialNumber,
  parseSnProductionBatch,
  QualityService,
} from './quality.service';
import { createSeedStore } from './quality.seed';
import { catalogProductIds, configuredSubModelRules } from '@shared/product-submodels';
import { aggregateJdSalesImport } from '@shared/jd-sales-import';
import { AxiosError, AxiosHeaders } from 'axios';
import {
  classifyReturnRateVariant,
  normalizeProduct,
} from './feishu-cli.adapter';

class MemoryStore {
  private data: QualityStoreData = createSeedStore();
  private mutationQueue: Promise<void> = Promise.resolve();
  replaceReturnRateRecordsCalls = 0;

  async refreshAfterSalesSources() {}

  snapshot() {
    return structuredClone(this.data);
  }

  read() {
    return this.data;
  }

  async mutate(mutator: (draft: QualityStoreData) => void | Promise<void>) {
    let result: QualityStoreData | undefined;
    const operation = this.mutationQueue.then(async () => {
      const draft = this.snapshot();
      await mutator(draft);
      this.data = draft;
      result = this.snapshot();
    });
    this.mutationQueue = operation.then(
      () => undefined,
      () => undefined,
    );
    await operation;
    if (!result) throw new Error('测试内存存储提交失败');
    return result;
  }

  async mutateIssueProgress(
    mutator: (draft: QualityStoreData) => void | Promise<void>,
  ) {
    const result = await this.mutate(mutator);
    return result.issues;
  }

  async mutateSyncState(
    mutator: (draft: QualityStoreData) => void | Promise<void>,
  ) {
    await this.mutate(mutator);
  }

  async mutateMetadata(
    _keys: readonly (keyof QualityStoreData)[],
    mutator: (draft: QualityStoreData) => void | Promise<void>,
  ) {
    return this.mutate(mutator);
  }

  async mutateAfterSalesSyncState(
    mutator: (draft: QualityStoreData) => void | Promise<void>,
  ) {
    await this.mutate(mutator);
  }

  async mutateTransient(
    mutator: (draft: QualityStoreData) => void | Promise<void>,
  ) {
    return this.mutate(mutator);
  }

  async mutateImprovementReports(mutator: (draft: QualityStoreData) => void | Promise<void>) {
    return this.mutate(mutator);
  }

  async replaceReturnRateRecords(
    returnRateRecords: QualityStoreData['returnRateRecords'],
    mutator: (draft: QualityStoreData) => void | Promise<void>,
  ) {
    this.replaceReturnRateRecordsCalls += 1;
    await this.mutate((draft) => {
      draft.returnRateRecords = returnRateRecords;
      return mutator(draft);
    });
  }

  async replaceAfterSalesRecords(
    records: QualityStoreData['records'],
    mutator: (draft: QualityStoreData) => void | Promise<void>,
    scope: AfterSalesReplacementScope,
  ) {
    await this.mutate(async (draft) => {
      draft.records = mergeAfterSalesSourceRecords(draft.records, records, scope);
      await mutator(draft);
    });
  }

  async replaceReturnRateUploadPeriod(
    week: string,
    periodDays: 7 | 30,
    records: QualityStoreData['returnRateUploadRecords'],
  ) {
    const replacedRows = this.data.returnRateUploadRecords.filter(
      (row) => row.week === week && row.periodDays === periodDays,
    ).length;
    await this.mutate((draft) => {
      draft.returnRateUploadRecords = [
        ...draft.returnRateUploadRecords.filter(
          (row) => row.week !== week || row.periodDays !== periodDays,
        ),
        ...records,
      ];
    });
    return replacedRows;
  }

  async saveWeeklySales(
    week: string,
    items: Array<{
      productId: string;
      salesQuantity: number | null;
      selfOperatedQuantity: number | null;
      selfOperatedBySubModel?: Record<string, number>;
      popQuantity: number | null;
      popBySubModel?: Record<string, number>;
    }>,
  ) {
    await this.mutate((draft) => {
      draft.sales[week] ??= {};
      draft.revisions[week] ??= {};
      draft.salesBreakdown[week] ??= {};
      items.forEach((item) => {
        draft.sales[week][item.productId] = item.salesQuantity;
        draft.salesBreakdown[week][item.productId] = {
          selfOperatedQuantity: item.selfOperatedQuantity,
          selfOperatedBySubModel: item.selfOperatedBySubModel,
          popQuantity: item.popQuantity,
          popBySubModel: item.popBySubModel,
        };
        draft.revisions[week][item.productId] =
          (draft.revisions[week][item.productId] ?? 0) + 1;
      });
    });
  }

  async migrateProductId(fromProductId: string, toProductId: string) {
    await this.mutate((draft) => {
      draft.records.forEach((row) => {
        if (row.product === fromProductId) row.product = toProductId;
      });
      draft.issues.forEach((issue) => {
        if (issue.product === fromProductId) issue.product = toProductId;
      });
      Object.values(draft.sales).forEach((values) => {
        if (!(fromProductId in values)) return;
        values[toProductId] = values[fromProductId];
        delete values[fromProductId];
      });
      Object.values(draft.salesBreakdown).forEach((values) => {
        if (!(fromProductId in values)) return;
        values[toProductId] = values[fromProductId];
        delete values[fromProductId];
      });
      Object.values(draft.revisions).forEach((values) => {
        if (!(fromProductId in values)) return;
        values[toProductId] = values[fromProductId];
        delete values[fromProductId];
      });
    });
  }
}

describe('QualityService', () => {
  let service: QualityService;
  let store: MemoryStore;

  beforeEach(() => {
    store = new MemoryStore();
    service = new QualityService(
      store as never,
      { isAvailable: () => false } as never,
    );
  });

  it('筛选项复用当前数据的计算结果，数据与映射更新后自动重算', async () => {
    const first = service.getFilterOptions();
    expect(service.getFilterOptions()).toBe(first);
    await store.mutate((draft) => {
      draft.records.push({ ...draft.records[0], id: 'cache-new-platform', platform: '缓存测试渠道' });
    });
    const second = service.getFilterOptions();
    expect(second).not.toBe(first);
    expect(second.platforms).toContain('缓存测试渠道');
    expect(service.getFilterOptions()).toBe(second);
    await store.mutate((draft) => { draft.productMappings = [...draft.productMappings]; });
    expect(service.getFilterOptions()).not.toBe(second);
  });

  it('解析改善周四位及完整周格式', () => {
    expect(parseImprovementWeek('2645')).toBe('2026-W45');
    expect(parseImprovementWeek('202645')).toBe('2026-W45');
    expect(parseImprovementWeek('2660')).toBeNull();
    expect(parseImprovementWeek('abc')).toBeNull();
  });

  it('解析完整改善 SN 的生产周和序号', () => {
    expect(parseSnSerialNumber('ABCD264600001')).toBe(1);
    expect(parseImprovementSnThreshold('ABCD264600001')).toEqual({
      cutoffWeek: '2026-W46',
      serialNumber: 1,
    });
    expect(parseImprovementSnThreshold('2645')).toEqual({ cutoffWeek: '2026-W45' });
  });

  it('查询指定产品问题的改善周后退货，并将未知和改善前SN分开统计', async () => {
    const template = createSeedStore().records.find((row) => row.product === 'F5PRO');
    if (!template) throw new Error('测试数据缺少 F5PRO 售后记录');
    await store.mutate((draft) => {
      draft.records = [
        { ...template, id: 'post-batch', week: '2026-W46', afterSalesType: '退货', actualIssue: '摇杆异响', sn: 'ABCD264600001' },
        { ...template, id: 'same-batch', week: '2026-W46', afterSalesType: '退货', actualIssue: '摇杆异响', sn: 'ABCD264500001' },
        { ...template, id: 'unknown-batch', week: '2026-W46', afterSalesType: '退货', actualIssue: '摇杆异响', sn: '-' },
        { ...template, id: 'old-return', week: '2026-W44', afterSalesType: '退货', actualIssue: '摇杆异响', sn: 'ABCD264700001' },
        { ...template, id: 'other-issue', week: '2026-W46', afterSalesType: '退货', actualIssue: '其他问题', sn: 'ABCD264600002' },
      ];
    });

    const result = service.getPostImprovementReturns({
      product: 'F5PRO',
      issue: '摇杆异响',
      improvementWeek: '2645',
    });

    expect(result).toMatchObject({
      cutoffWeek: '2026-W45',
      totalReturns: 4,
      afterBatchReturns: 2,
      earlierBatchReturns: 1,
      unknownBatchReturns: 1,
    });
    expect(result.items.map((row) => row.id)).toEqual(['post-batch', 'old-return']);

    const fullSnResult = service.getPostImprovementReturns({
      product: 'F5PRO',
      issue: '摇杆异响',
      improvementWeek: 'ABCD264600001',
    });
    expect(fullSnResult.items.map((row) => row.id)).toEqual(['old-return']);
  });

  it('每周改善报告按产品与问题分组，并忽略空履历', async () => {
    await store.mutate((draft) => {
      draft.weeklyImprovementReports = [];
      draft.issues = [
        {
          id: 'report-1',
          week: '2026-W40',
          product: 'GPA6',
          issue: '摇杆异响',
          returns: 8,
          status: '分析中',
          nature: '本周TOP',
          summary: '完成失效样机复测，已调整装配参数。',
          improvementSn: 'IMP-001',
          note: '',
        },
        {
          id: 'report-2',
          week: '2026-W40',
          product: 'GPA6PRO',
          issue: '连接中断',
          returns: 3,
          status: '已解决',
          nature: '重点追踪',
          summary: '固件修复已完成灰度验证。',
          improvementSn: '',
          note: '继续观察一周',
        },
        {
          id: 'report-empty',
          week: '2026-W40',
          product: 'GPA6',
          issue: '未填写问题',
          returns: 2,
          status: '分析中',
          nature: '本周TOP',
          summary: '   ',
          improvementSn: '',
          note: '',
        },
      ];
    });

    const report = await service.generateWeeklyImprovementReport('2026-W40');

    expect(report.issueCount).toBe(2);
    expect(report.products.map((item) => item.product)).toEqual([
      'GPA6',
      'GPA6PRO',
    ]);
    expect(report.products[0].issues[0]).toMatchObject({
      issue: '摇杆异响',
      improvementSn: 'IMP-001',
    });
  });

  it('同一周期重复生成会覆盖刷新，空周也保留明确报告', async () => {
    await store.mutate((draft) => {
      draft.weeklyImprovementReports = [];
      draft.issues = [];
    });
    const emptyReport =
      await service.generateWeeklyImprovementReport('2026-W41');
    expect(emptyReport).toMatchObject({ issueCount: 0, products: [] });

    await store.mutate((draft) => {
      draft.issues.push({
        id: 'late-entry',
        week: '2026-W41',
        product: 'GPA6',
        issue: '按键卡滞',
        returns: 1,
        status: '分析中',
        nature: '重点追踪',
        summary: '补充了改善结论。',
        improvementSn: '',
        note: '',
      });
    });
    const refreshed = await service.generateWeeklyImprovementReport('2026-W41');

    expect(refreshed.issueCount).toBe(1);
    expect(service.getWeeklyImprovementReports()).toHaveLength(1);
  });

  it('历史补全只整理目标周之前有内容的改善履历，并保留当前周报告', async () => {
    await store.mutate((draft) => {
      draft.weeklyImprovementReports = [];
      draft.issues = [
        {
          id: 'history-39',
          week: '2026-W39',
          product: 'GPA6',
          issue: '摇杆松动',
          returns: 4,
          status: '已解决',
          nature: '重点追踪',
          summary: '历史改善结论39周。',
          improvementSn: '',
          note: '',
        },
        {
          id: 'history-40',
          week: '2026-W40',
          product: 'GPA6PRO',
          issue: '按键异响',
          returns: 3,
          status: '分析中',
          nature: '本周TOP',
          summary: '历史改善结论40周。',
          improvementSn: '',
          note: '',
        },
        {
          id: 'history-empty',
          week: '2026-W38',
          product: 'GPA6',
          issue: '未填写',
          returns: 1,
          status: '分析中',
          nature: '本周TOP',
          summary: '',
          improvementSn: '',
          note: '',
        },
        {
          id: 'current-41',
          week: '2026-W41',
          product: 'GPA6PRO',
          issue: '震动异常',
          returns: 7,
          status: '分析中',
          nature: '本周TOP',
          summary: '当前周改善结论。',
          improvementSn: '',
          note: '',
        },
      ];
    });
    await service.generateWeeklyImprovementReport('2026-W41');

    const result = await service.backfillWeeklyImprovementReports('2026-W41');

    expect(result.generatedCount).toBe(2);
    expect(result.reports.map((report) => report.reportingWeek)).toEqual([
      '2026-W41',
      '2026-W40',
      '2026-W39',
    ]);
    expect(
      result.reports.some((report) => report.reportingWeek === '2026-W38'),
    ).toBe(false);
  });

  it('改善周报最多保留52周，默认周期取北京时间的上一完整周', async () => {
    await store.mutate((draft) => {
      draft.weeklyImprovementReports = [];
      draft.issues = [];
    });
    for (let week = 1; week <= 52; week += 1) {
      await service.generateWeeklyImprovementReport(
        `2025-W${String(week).padStart(2, '0')}`,
      );
    }
    await service.generateWeeklyImprovementReport('2026-W01');

    const reports = service.getWeeklyImprovementReports();
    expect(reports).toHaveLength(52);
    expect(reports.some((report) => report.reportingWeek === '2025-W01')).toBe(
      false,
    );
    expect(latestCompletedIsoWeek(new Date('2026-10-13T01:00:00.000Z'))).toBe(
      '2026-W41',
    );
  });

  it('产品映射支持新增产品并动态进入筛选与销量维护', async () => {
    await service.createProductMapping({
      productId: ' rz ',
      productName: 'RZ',
      aliasType: 'sku',
      aliasValue: ' RZ-标准版 ',
      variantType: '标准版',
      enabled: true,
    });

    expect(service.getProductMappings().products).toContain('RZ');
    expect(service.getProductMappings().products.slice(0, 2)).toEqual([
      'GPA6',
      'GPA6PRO',
    ]);
    expect(service.getFilterOptions().products).toContain('RZ');
    expect(
      (await service.getWeeklySales('2026-W30')).map((item) => item.productId),
    ).toContain('RZ');
  });

  it('新增产品自动接入销量子型号和品退率，并拒绝占用其他产品的 SKU', async () => {
    const payload = {
      productId: 'NEW-TEST',
      productName: '测试新品',
      aliases: ['新品别名'],
      variants: [{
        subModel: 'NEW-TEST',
        variantType: '标准款' as const,
        jdSkus: ['199800000062'],
        materialCodes: ['demoRef1044'],
        barcodes: ['6938000000063'],
      }],
    };
    await expect(service.createCatalogProduct({
      ...payload,
      variants: [{ ...payload.variants[0], jdSkus: ['100800000025'] }],
    })).rejects.toThrow('映射值已存在');

    const result = await service.createCatalogProduct(payload);
    expect(result.products).toContain('NEW-TEST');
    const ordered = catalogProductIds(result.items);
    expect(ordered[ordered.indexOf('F5S') + 1]).toBe('F5SP');
    expect(ordered).toContain('NEW-TEST');
    const salesImport = aggregateJdSalesImport(
      [{ sku: '199800000062', quantity: 20 }], ordered, new Map(),
      configuredSubModelRules(result.items),
    );
    expect(salesImport.quantitiesBySubModel['NEW-TEST']).toEqual({ 'NEW-TEST': 20 });
    expect(service.getFilterOptions().subModelsByProduct['NEW-TEST']).toEqual(['NEW-TEST']);
    expect((await service.getWeeklySales('2026-W48')).find(
      (item) => item.productId === 'NEW-TEST',
    )?.subModelSales).toEqual([expect.objectContaining({ subModel: 'NEW-TEST', jdSelfOperated: null })]);
    await service.saveWeeklySales('2026-W48', {
      items: [
        { productId: 'NEW-TEST', salesQuantity: 20, selfOperatedQuantity: 20, selfOperatedBySubModel: { 'NEW-TEST': 20 } },
      ],
    });
    const weekly = await service.getWeeklyDashboard('2026-W48', ['NEW-TEST'], '京东', undefined, 'NEW-TEST');
    expect(weekly.totals.sales).toBe(20);
    await service.importReturnRatePeriod({
      week: '2026-W48',
      periodDays: 7,
      fileName: 'catalog-test.xlsx',
      rows: [{ skuCode: '199800000062', spuCode: '', productName: '新品别名',
        returnRate: 0.02, returnOrders: 2, topReason: '', industryLevel: '' }],
    });
    const snapshot = service.getReturnRateSnapshot({ week: '2026-W48', periodDays: 7, product: 'NEW-TEST' });
    expect(snapshot.rows[0]).toMatchObject({ product: 'NEW-TEST', label: 'NEW-TEST', returnRate: 0.02 });
  });

  it('产品映射按规范化后的类型和值检测冲突', async () => {
    await service.createProductMapping({
      productId: 'RZ',
      productName: 'RZ',
      aliasType: 'sku',
      aliasValue: 'RZ PRO',
      variantType: '标准版',
    });

    await expect(
      service.createProductMapping({
        productId: 'RZ2',
        productName: 'RZ2',
        aliasType: 'sku',
        aliasValue: 'rzpro',
        variantType: '颜色款',
      }),
    ).rejects.toThrow('映射值冲突');
  });

  it('产品映射支持用分号维护多个别名并参与识别', async () => {
    await service.createProductMapping({
      productId: 'GPA6',
      productName: 'GPA6',
      aliasType: 'sku',
      aliasValue: 'SKU-A; SKU-B',
      variantType: '标准版',
    });

    expect(
      isStandardAfterSalesRecord(
        { sku: 'sku-b' },
        service.getProductMappings().items,
      ),
    ).toBe(true);
  });

  it('商品型号优先识别产品，无法识别时再读取 SKU', () => {
    expect(normalizeProduct('八爪鱼6', 'GPA6PRO')).toBe('GPA6');
    expect(normalizeProduct('', 'GPA6PRO')).toBe('GPA6PRO');
    expect(normalizeProduct('八爪鱼6Pro')).toBe('GPA6PRO');
    expect(normalizeProduct('F5S ')).toBe('F5S');
    expect(normalizeProduct('黑武士5S', '100800000025')).toBe('F5S');
    expect(normalizeProduct('黑武士5SPro', '100800000019')).toBe('F5SP');
    expect(normalizeProduct('', '100800000025')).toBe('F5SP');
    expect(normalizeProduct('黑武士5S', '100800000019')).toBe('F5S');
  });

  it('产品ID整体重命名时迁移历史销量、问题、记录与修订', async () => {
    const current = service.getProductMappings().items;
    const renamed = current.map((mapping) =>
      mapping.productId === 'F5PRO'
        ? {
            ...mapping,
            productId: 'F5P-NEW',
            productName: 'F5P NEW',
          }
        : mapping,
    );

    await service.saveProductMappings({ items: renamed });

    const bootstrap = service.getBootstrap();
    expect(bootstrap.sales['2026-W30']['F5P-NEW']).toBe(1590);
    expect(bootstrap.sales['2026-W30']['F5PRO']).toBeUndefined();
    expect(bootstrap.issues.some((issue) => issue.product === 'F5P-NEW')).toBe(
      true,
    );
    expect(
      service
        .getAnalyticsRecords(['2026-W30'])
        .some((row) => row.product === 'F5P-NEW'),
    ).toBe(true);
  });

  it('映射标签优先决定标准款口径且拒绝矛盾标记', async () => {
    const mappings = service.getProductMappings().items;
    expect(
      isStandardAfterSalesRecord({ productModel: 'RZ', sku: '特别版' }, [
        ...mappings,
        {
          id: 'mapping-special-edition',
          productId: 'RZ',
          productName: 'RZ',
          aliasType: 'sku',
          aliasValue: '特别版',
          variantType: '联名款',
          isStandardVariant: false,
          enabled: true,
          displayOrder: 99,
          note: '',
        },
      ]),
    ).toBe(false);
    await expect(
      service.createProductMapping({
        productId: 'RZ',
        productName: 'RZ',
        aliasType: 'sku',
        aliasValue: 'RZ联名',
        variantType: '联名款',
        isStandardVariant: true,
      }),
    ).rejects.toThrow('标准款标记与版本标签不一致');
  });

  it('将退货和换货中的质量分类统一计入品质退换量', async () => {
    const dashboard = await service.getWeeklyDashboard('2026-W30');
    const expected = createSeedStore().records.filter(
      (row) =>
        row.week === '2026-W30' &&
        (row.afterSalesType === '退货' || row.afterSalesType === '换货') &&
        row.returnCategory === '质量',
    ).length;

    expect(dashboard.totals.qualityReturnExchanges).toBe(expected);
  });

  it('问题图与顶部口径一致，同时统计退货和换货问题', async () => {
    await store.mutate((draft) => {
      const template = draft.records.find((row) => row.product === 'F5PRO');
      if (!template) throw new Error('测试缺少 F5PRO 模板记录');
      const base = {
        ...template,
        week: '2026-W31',
        month: '2026-08',
        date: '2026-08-01',
        product: 'F5PRO',
        productModel: 'F5PRO',
        sku: 'F5PRO',
        platform: '京东',
      };
      draft.records = [
        {
          ...base,
          id: 'quality-return-issue',
          afterSalesType: '退货',
          returnCategory: '质量',
          actualIssue: '复合品质问题',
        },
        {
          ...base,
          id: 'quality-exchange-issue',
          afterSalesType: '换货',
          returnCategory: '质量',
          actualIssue: '复合品质问题',
        },
        {
          ...base,
          id: 'software-exchange-issue',
          afterSalesType: '换货',
          returnCategory: '软件',
          actualIssue: '仅换货软件问题',
        },
      ];
      draft.sales['2026-W31'] = { F5PRO: 100 };
    });

    const weekly = await service.getWeeklyDashboard(
      '2026-W31',
      ['F5PRO'],
      '京东',
    );
    const monthly = await service.getMonthlyDashboard(
      '2026-08',
      ['F5PRO'],
      '京东',
    );
    const topTrend = await service.getTopIssueTrend(
      ['2026-W31'],
      undefined,
      ['F5PRO'],
      '京东',
      7,
    );
    const product = await service.getProductAnalysis(
      'F5PRO',
      '2026-W31',
      ['2026-W31'],
      undefined,
      '京东',
    );
    const progress = await service.saveIssueProgress({
      week: '2026-W31',
      product: 'F5PRO',
      issue: '复合品质问题',
      summary: '验证退换统一口径',
    });

    expect(weekly.qualityIssues).toContainEqual({
      name: '复合品质问题',
      value: 2,
    });
    expect(weekly.softwareIssues).toContainEqual({
      name: '仅换货软件问题',
      value: 1,
    });
    expect(monthly.qualityIssues).toEqual(weekly.qualityIssues);
    expect(monthly.softwareIssues).toEqual(weekly.softwareIssues);
    expect(topTrend.products[0]?.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ issue: '复合品质问题', total: 2 }),
        expect.objectContaining({ issue: '仅换货软件问题', total: 1 }),
      ]),
    );
    expect(product.problemTrend[0]).toMatchObject({
      复合品质问题: 2,
      仅换货软件问题: 1,
    });
    expect(progress?.returns).toBe(2);
  });

  it.each([
    'K5EVA',
    'F5P龙珠版',
    'K5明末版',
    'M1明日版',
    'GPA6PRO影之刃',
    'K6Pro绝区零',
    'K6终末地·诀',
  ])('商品子型号 %s 识别为联名款并排除标准问题统计', (sku) => {
    expect(isStandardAfterSalesRecord({ sku })).toBe(false);
  });

  it('按SN第5至8位解析生产年份和生产周', () => {
    expect(parseSnProductionBatch('NLFH254901413')).toEqual({
      normalizedSn: 'NLFH254901413',
      prefix: 'NLFH',
      productionBatch: '2025-W49',
    });
    expect(parseSnProductionBatch('ABCD261701234')).toEqual({
      normalizedSn: 'ABCD261701234',
      prefix: 'ABCD',
      productionBatch: '2026-W17',
    });
    expect(parseSnProductionBatch('SN异常')).toBeNull();
  });

  it('高危SN按产品、生产批次和问题分组，并支持批次下钻', async () => {
    const memoryStore = new MemoryStore();
    await memoryStore.mutate((draft) => {
      draft.records = [
        ...Array.from({ length: 6 }, (_, index) => ({
          ...draft.records[0],
          id: `sn-risk-${index}`,
          week: '2026-W31',
          month: '2026-08',
          product: 'F5PRO',
          productModel: 'F5PRO',
          afterSalesType: '退货' as const,
          returnCategory: '质量',
          actualIssue: '摇杆偏移',
          sn: `NLFH2549${String(index).padStart(5, '0')}`,
        })),
        {
          ...draft.records[0],
          id: 'sn-other-batch',
          week: '2026-W31',
          month: '2026-08',
          product: 'F5PRO',
          productModel: 'F5PRO',
          afterSalesType: '换货' as const,
          returnCategory: '质量',
          actualIssue: '摇杆偏移',
          sn: 'NLFH255000001',
        },
      ];
    });
    const scopedService = new QualityService(
      memoryStore as never,
      { isAvailable: () => false } as never,
    );

    const result = scopedService.getSnRiskAnalysis(
      ['2026-W31'],
      ['F5PRO'],
      ['质量'],
    );
    const batch = result.products[0]?.batches.find(
      (item) => item.productionBatch === '2025-W49',
    );

    expect(result.totals.products).toBe(1);
    expect(batch?.riskLevel).toBe('高危');
    expect(batch?.issues[0]).toMatchObject({
      issue: '摇杆偏移',
      count: 6,
      uniqueSns: 6,
    });
    expect(batch?.issues[0]?.concentration).toBeCloseTo(6 / 7);

    const detail = scopedService.getAfterSalesRecords({
      page: '1',
      pageSize: '20',
      product: 'F5PRO',
      actualIssue: '摇杆偏移',
      productionBatch: '2025-W49',
    });
    expect(detail.total).toBe(6);
  });

  it('高危SN先按风险、再按新批次排序，批次内问题按数量倒序', async () => {
    const memoryStore = new MemoryStore();
    await memoryStore.mutate((draft) => {
      const base = draft.records[0];
      const makeRecords = (
        count: number,
        idPrefix: string,
        productionBatch: string,
        actualIssue: string,
      ) =>
        Array.from({ length: count }, (_, index) => ({
          ...base,
          id: `${idPrefix}-${index}`,
          week: '2026-W31',
          month: '2026-08',
          product: 'F5PRO',
          productModel: 'F5PRO',
          afterSalesType: '退货' as const,
          returnCategory: '质量',
          actualIssue,
          sn: `ABCD${productionBatch}${String(index).padStart(5, '0')}`,
        }));

      draft.records = [
        ...makeRecords(8, 'newer-more', '2617', '数量更多'),
        ...makeRecords(6, 'newer-focused', '2617', '集中率更高'),
        ...makeRecords(12, 'older-spread', '2616', '数量更多'),
        ...makeRecords(20, 'older-largest', '2616', '旧批次大问题'),
        ...makeRecords(3, 'latest-attention', '2640', '最新关注问题'),
      ];
    });
    const scopedService = new QualityService(
      memoryStore as never,
      { isAvailable: () => false } as never,
    );

    const result = scopedService.getSnRiskAnalysis(
      ['2026-W31'],
      ['F5PRO'],
      ['质量'],
    );
    const batches = result.products[0]?.batches ?? [];
    const newerHighRiskBatch = batches.find(
      (batch) => batch.productionBatch === '2026-W17',
    );

    expect(
      batches.map((batch) => [batch.productionBatch, batch.riskLevel]),
    ).toEqual([
      ['2026-W17', '高危'],
      ['2026-W16', '高危'],
      ['2026-W40', '关注'],
    ]);
    expect(newerHighRiskBatch?.issues.map((issue) => issue.issue)).toEqual([
      '数量更多',
      '集中率更高',
    ]);
    expect(newerHighRiskBatch?.issues[0]).toMatchObject({
      issue: '数量更多',
      count: 8,
    });
    expect(newerHighRiskBatch?.issues[0]?.concentration).toBeCloseTo(8 / 20);
    expect(newerHighRiskBatch?.issues[1]?.concentration).toBe(1);
    expect(newerHighRiskBatch?.primaryIssue).toMatchObject({
      issue: '数量更多',
      count: 8,
    });
  });

  it('批次风险按最危险问题判定，不被数量最多的问题覆盖', async () => {
    const memoryStore = new MemoryStore();
    await memoryStore.mutate((draft) => {
      const base = draft.records[0];
      draft.records = [
        ...Array.from({ length: 8 }, (_, index) => ({
          ...base,
          id: `spread-${index}`,
          week: '2026-W31',
          month: '2026-08',
          product: 'F5PRO',
          productModel: 'F5PRO',
          afterSalesType: '退货' as const,
          returnCategory: '质量',
          actualIssue: '数量最多但分散',
          sn: `ABCD2617${String(index).padStart(5, '0')}`,
        })),
        ...Array.from({ length: 3 }, (_, index) => ({
          ...base,
          id: `focused-${index}`,
          week: '2026-W31',
          month: '2026-08',
          product: 'F5PRO',
          productModel: 'F5PRO',
          afterSalesType: '退货' as const,
          returnCategory: '质量',
          actualIssue: '数量较少但集中',
          sn: `ABCD2617${String(index + 20).padStart(5, '0')}`,
        })),
        ...Array.from({ length: 192 }, (_, index) => ({
          ...base,
          id: `spread-other-${index}`,
          week: '2026-W31',
          month: '2026-08',
          product: 'F5PRO',
          productModel: 'F5PRO',
          afterSalesType: '退货' as const,
          returnCategory: '质量',
          actualIssue: '数量最多但分散',
          sn: `ABCD2616${String(index).padStart(5, '0')}`,
        })),
      ];
    });
    const scopedService = new QualityService(
      memoryStore as never,
      { isAvailable: () => false } as never,
    );

    const batch = scopedService
      .getSnRiskAnalysis(['2026-W31'], ['F5PRO'], ['质量'])
      .products[0]?.batches.find((item) => item.productionBatch === '2026-W17');

    expect(batch?.issues[0]).toMatchObject({
      issue: '数量最多但分散',
      count: 8,
    });
    expect(batch?.primaryIssue).toMatchObject({
      issue: '数量最多但分散',
      count: 8,
    });
    expect(batch?.riskLevel).toBe('关注');
  });

  it('全部子型号口径同时包含标准款和联名款', async () => {
    const memoryStore = new MemoryStore();
    await memoryStore.mutate((draft) => {
      draft.sales['2026-W31'] = {
        F5PRO: 1000,
        FP4: 1000,
        F5S: 1000,
        K5: 1000,
        M1: 1000,
      };
      draft.records.push(
        {
          ...draft.records[0],
          id: 'standard-issue',
          week: '2026-W31',
          month: '2026-08',
          product: 'K5',
          productModel: 'K5',
          sku: 'K5',
          afterSalesType: '退货',
          returnCategory: '质量',
          actualIssue: '测试标准问题',
        },
        {
          ...draft.records[0],
          id: 'collaboration-issue',
          week: '2026-W31',
          month: '2026-08',
          product: 'K5',
          productModel: 'K5',
          sku: 'K5EVA',
          afterSalesType: '退货',
          returnCategory: '质量',
          actualIssue: '测试联名问题',
        },
      );
    });
    const scopedService = new QualityService(
      memoryStore as never,
      { isAvailable: () => false } as never,
    );

    const dashboard = await scopedService.getWeeklyDashboard('2026-W31', [
      'K5',
    ]);
    expect(
      dashboard.qualityIssues.some((item) => item.name === '测试标准问题'),
    ).toBe(true);
    expect(
      dashboard.qualityIssues.some((item) => item.name === '测试联名问题'),
    ).toBe(true);

    const detail = scopedService.getAfterSalesRecords({
      page: '1',
      pageSize: '20',
      week: '2026-W31',
      product: 'K5',
      actualIssue: '测试联名问题',
      standardOnly: 'true',
    });
    expect(detail.total).toBe(0);
  });

  it('具体子型号的京东销量只使用自营分母，POP 不参与统计', async () => {
    const memoryStore = new MemoryStore();
    await memoryStore.mutate((draft) => {
      const template = draft.records[0];
      draft.records.push({
        ...template,
        id: 'k5-eva-quality-return',
        week: '2026-W31',
        month: '2026-08',
        product: 'K5',
        productModel: 'K5',
        sku: 'K5EVA',
        platform: '京东',
        afterSalesType: '退货',
        returnCategory: '质量',
        actualIssue: 'EVA 子型号问题',
      });
      draft.sales['2026-W31'] ??= {};
      draft.sales['2026-W31'].K5 = 1500;
      draft.salesBreakdown['2026-W31'] ??= {};
      draft.salesBreakdown['2026-W31'].K5 = {
        selfOperatedQuantity: 1000,
        selfOperatedBySubModel: {
          K5: 800,
          K5EVA: 200,
          K5明末: 0,
          K5龙珠: 0,
        },
        popQuantity: 500,
        popBySubModel: {
          K5: 450,
          K5EVA: 50,
          K5明末: 0,
          K5龙珠: 0,
        },
      };
    });
    const scopedService = new QualityService(
      memoryStore as never,
      { isAvailable: () => false } as never,
    );

    const dashboard = await scopedService.getWeeklyDashboard(
      '2026-W31',
      ['K5'],
      '京东',
      undefined,
      'K5EVA',
    );

    expect(dashboard.totals.qualityReturnExchanges).toBe(1);
    expect(dashboard.totals.sales).toBe(200);
    expect(dashboard.totals.qualityReturnExchangeRate).toBe(1 / 200);
    expect(dashboard.qualityIssues).toContainEqual({
      name: 'EVA 子型号问题',
      value: 1,
    });
  });

  it('POP 未录入时仍按京东自营子型号销量计算', async () => {
    const memoryStore = new MemoryStore();
    await memoryStore.mutate((draft) => {
      const template = draft.records[0];
      draft.records.push({
        ...template,
        id: 'k5-eva-self-only-quality-return',
        week: '2026-W31',
        month: '2026-08',
        product: 'K5',
        productModel: 'K5',
        sku: 'K5EVA',
        platform: '京东',
        afterSalesType: '退货',
        returnCategory: '质量',
        actualIssue: '自营口径问题',
      });
      draft.sales['2026-W31'] ??= {};
      draft.sales['2026-W31'].K5 = 200;
      draft.salesBreakdown['2026-W31'] ??= {};
      draft.salesBreakdown['2026-W31'].K5 = {
        selfOperatedQuantity: 200,
        selfOperatedBySubModel: {
          K5: 0,
          K5EVA: 200,
          K5明末: 0,
          K5龙珠: 0,
        },
        popQuantity: null,
      };
    });
    const scopedService = new QualityService(
      memoryStore as never,
      { isAvailable: () => false } as never,
    );

    const dashboard = await scopedService.getWeeklyDashboard(
      '2026-W31',
      ['K5'],
      '京东',
      undefined,
      'K5EVA',
    );

    expect(dashboard.totals.sales).toBe(200);
    expect(dashboard.totals.qualityReturnExchangeRate).toBe(1 / 200);
    expect(dashboard.salesSource.status).toBe('partial');
  });

  it('周仪表盘分别统计退货、换货及退换总和', async () => {
    const rows = createSeedStore().records.filter(
      (row) => row.week === '2026-W30',
    );
    const dashboard = await service.getWeeklyDashboard('2026-W30');
    const returns = rows.filter((row) => row.afterSalesType === '退货').length;
    const exchanges = rows.filter(
      (row) => row.afterSalesType === '换货',
    ).length;

    expect(dashboard.totals.returns).toBe(returns);
    expect(dashboard.totals.exchanges).toBe(exchanges);
    expect(dashboard.totals.returns + dashboard.totals.exchanges).toBe(
      returns + exchanges,
    );
    dashboard.distributions.forEach((distribution) => {
      const productRows = rows.filter(
        (row) =>
          row.product === distribution.product &&
          (row.afterSalesType === '退货' || row.afterSalesType === '换货'),
      );
      expect(distribution.total).toBe(productRows.length);
      expect(
        distribution.items.reduce((sum, item) => sum + item.value, 0),
      ).toBe(productRows.length);
    });
  });

  it('保存销量后按品质退换量除以合计销量计算品质退换率', async () => {
    await service.saveWeeklySales('2026-W31', {
      items: [
        { productId: 'F5PRO', salesQuantity: 1000 },
        { productId: 'FP4', salesQuantity: 1000 },
        { productId: 'F5S', salesQuantity: 1000 },
        { productId: 'K5', salesQuantity: 1000 },
        { productId: 'M1', salesQuantity: 1000 },
      ],
    });

    const dashboard = await service.getWeeklyDashboard(
      '2026-W31',
      undefined,
      '京东',
    );
    expect(dashboard.totals.sales).toBe(5000);
    expect(dashboard.totals.qualityReturnExchangeRate).toBe(
      dashboard.totals.qualityReturnExchanges / 5000,
    );
  });

  it.each([
    ['天猫', 400],
    ['抖音', 300],
  ] as const)(
    '%s 平台使用同平台售后分子和仓库销量分母',
    async (platform, platformSales) => {
      const warehouse = {
        getWeeklySales: jest.fn(
          async (
            weeks: string[],
            platforms: Array<'抖音' | '天猫'>,
            products: string[],
          ) => ({
            available: true,
            reason: 'available',
            values: {
              抖音: Object.fromEntries(
                weeks.map((week) => [
                  week,
                  Object.fromEntries(
                    products.map((product) => [
                      product,
                      week === '2026-W30' ? 300 : 0,
                    ]),
                  ),
                ]),
              ),
              天猫: Object.fromEntries(
                weeks.map((week) => [
                  week,
                  Object.fromEntries(
                    products.map((product) => [
                      product,
                      week === '2026-W30' ? 400 : 0,
                    ]),
                  ),
                ]),
              ),
            },
          }),
        ),
      };
      const scopedService = new QualityService(
        store as never,
        { isAvailable: () => false } as never,
        undefined,
        warehouse as never,
      );
      const dashboard = await scopedService.getWeeklyDashboard(
        '2026-W30',
        ['F5PRO'],
        platform,
      );
      const expectedNumerator = createSeedStore().records.filter(
        (row) =>
          row.week === '2026-W30' &&
          row.product === 'F5PRO' &&
          row.platform === platform &&
          (row.afterSalesType === '退货' || row.afterSalesType === '换货') &&
          row.returnCategory === '质量',
      ).length;

      expect(dashboard.totals.qualityReturnExchanges).toBe(expectedNumerator);
      expect(dashboard.totals.sales).toBe(platformSales);
      expect(dashboard.totals.qualityReturnExchangeRate).toBe(
        expectedNumerator / platformSales,
      );
      expect(dashboard.salesSource).toMatchObject({
        platform,
        source: '模拟出库数据',
        status: 'available',
      });
    },
  );

  it('全部平台严格汇总京东、抖音和天猫销量', async () => {
    const warehouse = {
      getWeeklySales: jest.fn(
        async (weeks: string[], _platforms: string[], products: string[]) => ({
          available: true,
          reason: 'available',
          values: {
            抖音: Object.fromEntries(
              weeks.map((week) => [
                week,
                Object.fromEntries(
                  products.map((product) => [
                    product,
                    week === '2026-W30' ? 300 : 0,
                  ]),
                ),
              ]),
            ),
            天猫: Object.fromEntries(
              weeks.map((week) => [
                week,
                Object.fromEntries(
                  products.map((product) => [
                    product,
                    week === '2026-W30' ? 400 : 0,
                  ]),
                ),
              ]),
            ),
          },
        }),
      ),
    };
    const scopedService = new QualityService(
      store as never,
      { isAvailable: () => false } as never,
      undefined,
      warehouse as never,
    );
    const dashboard = await scopedService.getWeeklyDashboard('2026-W30', [
      'F5PRO',
    ]);

    expect(dashboard.totals.sales).toBe(1590 + 300 + 400);
    expect(dashboard.salesSource).toMatchObject({
      platform: '全部平台',
      source: '京东自营销量维护 + 模拟出库数据',
      status: 'available',
    });
  });

  it('旧猫抖快照缺少子型号时回源，并汇总联名款四渠道销量', async () => {
    const memoryStore = new MemoryStore();
    await memoryStore.mutate((draft) => {
      draft.warehouseSalesSyncedAt = '2026-10-20T04:00:00.000Z';
      draft.warehouseSubModelSales = { 抖音: {}, 天猫: {} };
      draft.sales['2026-W42'] ??= {};
      draft.sales['2026-W42'].GPA6PRO = 15;
      draft.salesBreakdown['2026-W42'] ??= {};
      draft.salesBreakdown['2026-W42'].GPA6PRO = {
        selfOperatedQuantity: 10,
        selfOperatedBySubModel: {
          K6Pro: 0,
          GPA6PRO绝区零: 0,
          GPA6PRO影之刃: 10,
        },
        popQuantity: 5,
        popBySubModel: {
          K6Pro: 0,
          GPA6PRO绝区零: 0,
          GPA6PRO影之刃: 5,
        },
      };
    });
    const getWeeklySales = jest.fn(async () => ({
      available: true,
      reason: 'available' as const,
      recordCount: 2,
      subModelAvailable: true,
      values: {
        抖音: {
          '2026-W41': { GPA6PRO: 0 },
          '2026-W42': { GPA6PRO: 44 },
        },
        天猫: {
          '2026-W41': { GPA6PRO: 0 },
          '2026-W42': { GPA6PRO: 127 },
        },
      },
      subModelValues: {
        抖音: {
          '2026-W41': { GPA6PRO: { GPA6PRO影之刃: 0 } },
          '2026-W42': { GPA6PRO: { GPA6PRO影之刃: 44 } },
        },
        天猫: {
          '2026-W41': { GPA6PRO: { GPA6PRO影之刃: 0 } },
          '2026-W42': { GPA6PRO: { GPA6PRO影之刃: 127 } },
        },
      },
    }));
    const scopedService = new QualityService(
      memoryStore as never,
      { isAvailable: () => false } as never,
      undefined,
      { getWeeklySales } as never,
    );

    const dashboard = await scopedService.getWeeklyDashboard(
      '2026-W42',
      ['GPA6PRO'],
      '全部平台',
      undefined,
      'GPA6PRO影之刃',
    );

    expect(dashboard.totals.sales).toBe(10 + 44 + 127);
    expect(dashboard.salesSource.status).toBe('partial');
    expect(getWeeklySales).toHaveBeenCalledWith(
      expect.arrayContaining(['2026-W41', '2026-W42']),
      ['抖音', '天猫'],
      ['GPA6PRO'],
    );
  });

  it('周销量明细区分真实零与未拆分，并返回四渠道子型号销量', async () => {
    const memoryStore = new MemoryStore();
    await memoryStore.mutate((draft) => {
      draft.sales['2026-W42'] ??= {};
      draft.sales['2026-W42'].GPA6PRO = 2;
      draft.salesBreakdown['2026-W42'] ??= {};
      draft.salesBreakdown['2026-W42'].GPA6PRO = {
        selfOperatedQuantity: 1,
        selfOperatedBySubModel: { K6Pro: 0, GPA6PRO影之刃: 1 },
        popQuantity: 1,
        popBySubModel: { K6Pro: 0, GPA6PRO影之刃: 1 },
      };
    });
    const warehouse = {
      getWeeklySales: jest.fn(async () => ({
        available: true,
        reason: 'available' as const,
        recordCount: 0,
        subModelAvailable: true,
        values: {
          抖音: { '2026-W42': { GPA6PRO: 1 } },
          天猫: { '2026-W42': { GPA6PRO: 1 } },
        },
        subModelValues: {
          抖音: {
            '2026-W42': {
              GPA6PRO: { K6Pro: 0, GPA6PRO影之刃: 1 },
            },
          },
          天猫: {
            '2026-W42': {
              GPA6PRO: { K6Pro: 0, GPA6PRO影之刃: 1 },
            },
          },
        },
      })),
    };
    const scopedService = new QualityService(
      memoryStore as never,
      { isAvailable: () => false } as never,
      undefined,
      warehouse as never,
    );

    const preview = await scopedService.getWeeklySales('2026-W42');
    const gpa6pro = preview.find((item) => item.productId === 'GPA6PRO');
    const standard = gpa6pro?.subModelSales?.find(
      (item) => item.subModel === 'K6Pro',
    );
    const zzz = gpa6pro?.subModelSales?.find(
      (item) => item.subModel === 'GPA6PRO绝区零',
    );

    expect(standard).toMatchObject({
      jdSelfOperated: 0,
      jdPop: null,
      tmall: 0,
      douyin: 0,
      total: 0,
    });
    expect(zzz).toMatchObject({
      jdSelfOperated: null,
      jdPop: null,
      tmall: null,
      douyin: null,
      total: null,
    });
  });

  it('仓库不可用时天猫退换率留空且不复用京东销量', async () => {
    const warehouse = {
      getWeeklySales: jest.fn(async () => ({
        available: false,
        reason: 'unavailable',
        values: { 抖音: {}, 天猫: {} },
      })),
    };
    const scopedService = new QualityService(
      store as never,
      { isAvailable: () => false } as never,
      undefined,
      warehouse as never,
    );
    const dashboard = await scopedService.getWeeklyDashboard(
      '2026-W30',
      ['F5PRO'],
      '天猫',
    );

    expect(dashboard.totals.sales).toBeNull();
    expect(dashboard.totals.qualityReturnExchangeRate).toBeNull();
    expect(dashboard.salesSource.status).toBe('unavailable');
    expect(dashboard.salesSource.message).toContain('未使用京东销量替代');
  });

  it('历史总销量自动按自营销量处理且 POP 为 0', async () => {
    const preview = await service.getWeeklySales('2026-W30');
    const seededSales = createSeedStore().sales['2026-W30'];

    preview.forEach((item) => {
      if (seededSales[item.productId] === undefined) {
        expect(item.selfOperatedQuantity).toBeNull();
        expect(item.popQuantity).toBeNull();
        expect(item.salesQuantity).toBeNull();
        return;
      }
      expect(item.selfOperatedQuantity).toBe(seededSales[item.productId]);
      expect(item.popQuantity).toBe(0);
      expect(item.salesQuantity).toBe(seededSales[item.productId]);
    });
  });

  it('拒绝新增POP销量，不再保存POP业务明细', async () => {
    await expect(service.saveWeeklySales('2026-W31', { items: [{
      productId: 'F5PRO', selfOperatedQuantity: 700, popQuantity: 30, salesQuantity: 700,
    }] })).rejects.toThrow('本看板不接收POP销量');
  });

  it('支持多周合并统计并使用前置相同周数作为对比区间', async () => {
    const store = createSeedStore();
    const dashboard = await service.getWeeklyDashboard([
      '2026-W30',
      '2026-W31',
    ]);
    const expectedRows = store.records.filter((row) =>
      ['2026-W30', '2026-W31'].includes(row.week),
    );
    const expectedQualityReturnExchanges = expectedRows.filter(
      (row) =>
        (row.afterSalesType === '退货' || row.afterSalesType === '换货') &&
        row.returnCategory === '质量',
    ).length;

    expect(dashboard.weeks).toEqual(['2026-W30', '2026-W31']);
    expect(dashboard.previousWeeks).toEqual(['2026-W28', '2026-W29']);
    expect(dashboard.totals.feedbacks).toBe(expectedRows.length);
    expect(dashboard.totals.qualityReturnExchanges).toBe(
      expectedQualityReturnExchanges,
    );
  });

  it('图表下钻明细支持按多周和实际问题精确筛选', () => {
    const store = createSeedStore();
    const target = store.records.find(
      (row) => row.week === '2026-W31' && Boolean(row.actualIssue),
    );
    expect(target).toBeDefined();

    const result = service.getAfterSalesRecords({
      page: '1',
      pageSize: '20',
      weeks: '2026-W30,2026-W31',
      product: target?.product,
      returnCategory: target?.returnCategory,
      actualIssue: target?.actualIssue,
    });

    expect(result.total).toBeGreaterThan(0);
    expect(
      result.items.every((row) => row.actualIssue === target?.actualIssue),
    ).toBe(true);
    expect(
      result.items.every((row) => ['2026-W30', '2026-W31'].includes(row.week)),
    ).toBe(true);
  });

  it('退货分级分析按三级口径聚合并用所选平台销量计算问题退率', async () => {
    const seed = createSeedStore();
    const rows = seed.records.filter(
      (row) =>
        row.week === '2026-W30' &&
        row.product === 'F5PRO' &&
        row.platform === '京东' &&
        row.afterSalesType === '退货',
    );
    const sales = seed.sales['2026-W30']?.F5PRO ?? null;
    const result = await service.getReturnHierarchyAnalysis({
      weeks: ['2026-W30'],
      products: ['F5PRO'],
      platforms: ['京东'],
      afterSalesTypes: ['退货'],
    });

    expect(result.summary.recordCount).toBe(rows.length);
    expect(result.summary.sales).toBe(sales);
    expect(result.summary.issueRate).toBe(
      sales == null ? null : rows.length / sales,
    );
    expect(
      result.categories.reduce((sum, category) => sum + category.count, 0),
    ).toBe(rows.length);
    expect(
      result.categories.every((category) =>
        category.reasons.every((reason) =>
          reason.actualIssues.every(
            (issue) => issue.issueRate === issue.count / Number(sales),
          ),
        ),
      ),
    ).toBe(true);
  });

  it('分级分析明细支持周次、产品、平台和售后类型多选', () => {
    const weeks = ['2026-W30', '2026-W31'];
    const products = ['F5PRO', 'FP4'];
    const platforms = ['京东', '天猫'];
    const afterSalesTypes = ['退货', '换货'];
    const result = service.getAfterSalesRecords({
      page: '1',
      pageSize: '100',
      weeks: weeks.join(','),
      products: products.join(','),
      platforms: platforms.join(','),
      afterSalesTypes: afterSalesTypes.join(','),
    });

    expect(result.total).toBeGreaterThan(0);
    expect(
      result.items.every(
        (row) =>
          weeks.includes(row.week) &&
          products.includes(row.product) &&
          platforms.includes(row.platform) &&
          afterSalesTypes.includes(row.afterSalesType),
      ),
    ).toBe(true);
  });

  it('月度图表下钻支持日期区间和多产品精确筛选', () => {
    const products = ['F5PRO', 'FP4'];
    const result = service.getAfterSalesRecords({
      page: '1',
      pageSize: '100',
      products: products.join(','),
      afterSalesType: '退货',
      returnCategory: '质量',
      dateFrom: '2026-07-01',
      dateTo: '2026-07-31',
    });

    expect(result.total).toBeGreaterThan(0);
    expect(result.items.every((row) => products.includes(row.product))).toBe(
      true,
    );
    expect(result.items.every((row) => row.date.startsWith('2026-07'))).toBe(
      true,
    );
    expect(
      result.items.every(
        (row) => row.afterSalesType === '退货' && row.returnCategory === '质量',
      ),
    ).toBe(true);
  });

  it('售后明细支持按指定列升降序排列', () => {
    const ascending = service.getAfterSalesRecords({
      page: '1',
      pageSize: '100',
      week: '2026-W31',
      sortBy: 'product',
      sortOrder: 'asc',
    });
    const descending = service.getAfterSalesRecords({
      page: '1',
      pageSize: '100',
      week: '2026-W31',
      sortBy: 'product',
      sortOrder: 'desc',
    });

    expect(
      ascending.items[0]?.product.localeCompare(
        ascending.items.at(-1)?.product ?? '',
        'zh-CN',
        { numeric: true },
      ),
    ).toBeLessThanOrEqual(0);
    expect(
      descending.items[0]?.product.localeCompare(
        descending.items.at(-1)?.product ?? '',
        'zh-CN',
        { numeric: true },
      ),
    ).toBeGreaterThanOrEqual(0);
  });

  it('商品型号与 SKU 可以作为两个独立维度筛选', () => {
    const target = createSeedStore().records.find(
      (row) => Boolean(row.productModel) && Boolean(row.sku),
    );
    expect(target).toBeDefined();

    const byModel = service.getAfterSalesRecords({
      page: '1',
      pageSize: '100',
      productModel: target?.productModel,
    });
    const bySku = service.getAfterSalesRecords({
      page: '1',
      pageSize: '100',
      sku: target?.sku,
    });

    expect(
      byModel.items.every((row) => row.productModel === target?.productModel),
    ).toBe(true);
    expect(bySku.items.every((row) => row.sku === target?.sku)).toBe(true);
  });

  it('样机寄送明细支持关键字、产品、人员和日期筛选', async () => {
    const memoryStore = new MemoryStore();
    await memoryStore.mutate((draft) => {
      draft.sampleShipmentRecords = [
        {
          id: 'shipment-1',
          product: 'FP4',
          issueType: '摇杆偏移',
          quantity: 2,
          trackingNo: 'SF10001',
          sender: '黄修明',
          recipient: '朱闯',
          analysisProgress: '已完成拆机分析',
          updatedAt: '2026-08-10 10:30:00',
          attachments: [
            {
              fileToken: 'file-1',
              name: 'SN清单.jpg',
              size: 1024,
            },
          ],
          source: '飞书多维表格',
        },
        {
          id: 'shipment-2',
          product: 'K5',
          issueType: '无法正常开机',
          quantity: 1,
          trackingNo: 'SF10002',
          sender: '其他寄送人',
          recipient: '其他收件人',
          analysisProgress: '',
          updatedAt: '2026-08-01 09:00:00',
          attachments: [],
          source: '飞书多维表格',
        },
      ];
    });
    const shipmentService = new QualityService(
      memoryStore as never,
      { isAvailable: () => false } as never,
    );

    const result = shipmentService.getSampleShipmentRecords({
      page: '1',
      pageSize: '20',
      product: 'FP4',
      recipient: '朱闯',
      keyword: '拆机',
      dateFrom: '2026-08-09',
      dateTo: '2026-08-11',
    });

    expect(result.total).toBe(1);
    expect(result.items[0]?.trackingNo).toBe('SF10001');
    expect(result.stats).toEqual({
      totalQuantity: 2,
      withAnalysis: 1,
      withAttachment: 1,
    });
  });

  it('产品专项趋势由售后退换明细实际问题聚合并默认返回 TOP8', async () => {
    const dashboard = await service.getProductAnalysis('F5PRO', '2026-W31');
    const store = createSeedStore();
    const sourceRows = store.records.filter(
      (row) =>
        row.product === 'F5PRO' &&
        row.week <= '2026-W31' &&
        (row.afterSalesType === '退货' || row.afterSalesType === '换货') &&
        (row.returnCategory === '质量' || row.returnCategory === '软件') &&
        Boolean(row.actualIssue),
    );
    const issueTotals = sourceRows.reduce<Record<string, number>>(
      (result, row) => {
        result[row.actualIssue] = (result[row.actualIssue] ?? 0) + 1;
        return result;
      },
      {},
    );
    const expectedNames = Object.keys(issueTotals).sort(
      (left, right) =>
        issueTotals[right] - issueTotals[left] ||
        left.localeCompare(right, 'zh-CN'),
    );
    const expectedDefaults = expectedNames.slice(0, 8);

    expect(dashboard.issueNames).toEqual(expectedNames);
    expect(dashboard.defaultIssueNames).toEqual(expectedDefaults);
    expect(dashboard.defaultIssueNames.length).toBeLessThanOrEqual(8);
    expect(
      dashboard.problemTrend.every((row) =>
        expectedNames.every((name) => typeof row[name] === 'number'),
      ),
    ).toBe(true);
    expect(
      dashboard.issueNames.every((name) =>
        store.records.some(
          (row) =>
            row.product === 'F5PRO' &&
            row.week <= '2026-W31' &&
            (row.afterSalesType === '退货' || row.afterSalesType === '换货') &&
            (row.returnCategory === '质量' || row.returnCategory === '软件') &&
            row.actualIssue === name,
        ),
      ),
    ).toBe(true);
  });

  it('产品专项分析继承周仪表盘的多周筛选口径', async () => {
    const dashboard = await service.getProductAnalysis('FP4', '2026-W31', [
      '2026-W30',
      '2026-W31',
    ]);
    const sourceRows = createSeedStore().records.filter(
      (row) =>
        row.product === 'FP4' && ['2026-W30', '2026-W31'].includes(row.week),
    );

    expect(dashboard.scope).toMatchObject({
      mode: 'week',
      weeks: ['2026-W30', '2026-W31'],
    });
    expect(dashboard.totals.feedbacks).toBe(sourceRows.length);
    const expectedReturnExchanges = sourceRows.filter(
      (row) => row.afterSalesType === '退货' || row.afterSalesType === '换货',
    ).length;
    expect(
      dashboard.returnDistribution.reduce((sum, item) => sum + item.value, 0),
    ).toBe(expectedReturnExchanges);
    expect(
      dashboard.returnTrend.reduce(
        (sum, item) => sum + item.quality + item.software + item.other,
        0,
      ),
    ).toBe(expectedReturnExchanges);
    expect(dashboard.problemTrend.map((row) => row.week)).toEqual([
      '2026-W30',
      '2026-W31',
    ]);
  });

  it('产品专项改善进展支持按周产品问题新增并再次更新', async () => {
    const created = await service.saveIssueProgress({
      week: '2026-W31',
      product: 'FP4',
      issue: '新增测试问题',
      summary: '已安排样机分析',
    });
    const updated = await service.saveIssueProgress({
      week: '2026-W31',
      product: 'FP4',
      issue: '新增测试问题',
      summary: '样机分析完成，等待复测',
    });

    expect(created?.summary).toBe('已安排样机分析');
    expect(updated?.id).toBe(created?.id);
    expect(updated?.summary).toBe('样机分析完成，等待复测');
  });

  it('周仪表盘 TOP 问题严格使用所选周次、统计质量或软件退换并计算退换问题率', async () => {
    const source = createSeedStore();
    const result = await service.getTopIssueTrend(
      ['2026-W30', '2026-W31'],
      undefined,
      ['F5PRO'],
      undefined,
      7,
    );

    expect(result.anchorWeeks).toEqual(['2026-W30', '2026-W31']);
    expect(result.trendWeeks).toEqual(['2026-W30', '2026-W31']);
    expect(result.products.map((item) => item.product)).toEqual(['F5PRO']);
    expect(result.products[0]?.items.length).toBeLessThanOrEqual(7);
    expect(result.products[0]?.items.every((item) => item.total > 0)).toBe(
      true,
    );
    const allowedIssues = new Set(
      source.records
        .filter(
          (row) =>
            ['2026-W30', '2026-W31'].includes(row.week) &&
            row.product === 'F5PRO' &&
            (row.afterSalesType === '退货' || row.afterSalesType === '换货') &&
            (row.returnCategory === '质量' || row.returnCategory === '软件'),
        )
        .map((row) => row.actualIssue),
    );
    expect(
      result.products[0]?.items.every((item) => allowedIssues.has(item.issue)),
    ).toBe(true);
    expect(
      result.products[0]?.items.every(
        (item) =>
          item.values.length === result.trendWeeks.length &&
          item.values.every(
            (value, index) =>
              value.week === result.trendWeeks[index] &&
              (value.sales == null
                ? value.rate == null
                : value.rate === value.count / value.sales),
          ),
      ),
    ).toBe(true);
  });

  it('月仪表盘 TOP 问题支持按月份、产品和平台筛选', async () => {
    const target = createSeedStore().records.find(
      (row) =>
        row.afterSalesType === '退货' &&
        (row.returnCategory === '质量' || row.returnCategory === '软件') &&
        Boolean(row.actualIssue),
    );
    expect(target).toBeDefined();

    const result = await service.getTopIssueTrend(
      undefined,
      target?.month,
      [target?.product ?? 'F5PRO'],
      target?.platform,
      5,
    );

    expect(result.products.map((item) => item.product)).toEqual([
      target?.product,
    ]);
    expect(result.anchorWeeks.length).toBeGreaterThan(0);
    expect(
      result.products[0]?.items.every((item) =>
        item.values.every((value) => result.trendWeeks.includes(value.week)),
      ),
    ).toBe(true);
  });

  it('TOP 问题未指定 limit 时返回按数量倒序排列的全量问题', async () => {
    const source = createSeedStore();
    const targetProduct = 'F5PRO';
    const targetWeeks = Array.from(
      new Set(
        source.records
          .filter(
            (row) =>
              row.product === targetProduct &&
              (row.afterSalesType === '退货' ||
                row.afterSalesType === '换货') &&
              (row.returnCategory === '质量' ||
                row.returnCategory === '软件') &&
              Boolean(row.actualIssue),
          )
          .map((row) => row.week),
      ),
    ).sort();

    const result = await service.getTopIssueTrend(targetWeeks, undefined, [
      targetProduct,
    ]);
    const items = result.products[0]?.items ?? [];
    const expectedIssues = new Set(
      source.records
        .filter(
          (row) =>
            targetWeeks.includes(row.week) &&
            row.product === targetProduct &&
            (row.afterSalesType === '退货' || row.afterSalesType === '换货') &&
            (row.returnCategory === '质量' || row.returnCategory === '软件') &&
            Boolean(row.actualIssue),
        )
        .map((row) => row.actualIssue),
    );

    expect(items).toHaveLength(expectedIssues.size);
    expect(items.map((item) => item.total)).toEqual(
      items.map((item) => item.total).sort((left, right) => right - left),
    );
  });

  it('品退率版本规则将标准版和颜色款纳入，并排除联名款', () => {
    expect(classifyReturnRateVariant('标准版')).toEqual({
      isStandardVariant: true,
      variantType: '标准版',
    });
    expect(classifyReturnRateVariant('蓝')).toEqual({
      isStandardVariant: true,
      variantType: '颜色款',
    });
    expect(classifyReturnRateVariant('龙珠')).toEqual({
      isStandardVariant: false,
      variantType: '联名款',
    });
    expect(classifyReturnRateVariant('EVA')).toEqual({
      isStandardVariant: false,
      variantType: '联名款',
    });
    expect(classifyReturnRateVariant('影之刃')).toEqual({
      isStandardVariant: false,
      variantType: '联名款',
    });
  });

  it('品退率曲线只聚合标准版，不使用颜色款与联名款数据', async () => {
    const memoryStore = new MemoryStore();
    await memoryStore.mutate((draft) => {
      draft.returnRateRecords = [
        {
          id: 'rate-1',
          date: '2026-08-02',
          week: '2026-W31',
          spu: '八爪鱼5',
          sku: '标准版',
          returnRate: 0.02,
          threshold: 0.025,
          isStandardVariant: true,
          variantType: '标准版',
        },
        {
          id: 'rate-2',
          date: '2026-08-02',
          week: '2026-W31',
          spu: '八爪鱼5',
          sku: '蓝',
          returnRate: 0.01,
          threshold: 0.025,
          isStandardVariant: true,
          variantType: '颜色款',
        },
        {
          id: 'rate-3',
          date: '2026-08-02',
          week: '2026-W31',
          spu: '八爪鱼5',
          sku: '龙珠',
          returnRate: 0.08,
          threshold: 0.025,
          isStandardVariant: false,
          variantType: '联名款',
        },
        {
          id: 'rate-4',
          date: '2026-08-02',
          week: '2026-W31',
          spu: '八爪鱼5',
          sku: '影之刃',
          returnRate: 0.1,
          threshold: 0.025,
          isStandardVariant: true,
          variantType: '其他标准款',
        },
      ];
    });
    const returnRateService = new QualityService(
      memoryStore as never,
      { isAvailable: () => false } as never,
    );

    const result = returnRateService.getReturnRateTrend(['八爪鱼5']);

    expect(result.series[0]?.latestRate).toBeCloseTo(0.02);
    expect(result.series[0]?.points[0]?.skuCount).toBe(1);
    expect(result.series[0]?.points[0]?.skus).toEqual(['标准版']);
    expect(new Set(result.series[0]?.points[0]?.excludedSkus)).toEqual(
      new Set(['蓝', '龙珠', '影之刃']),
    );
    expect(result.includedVariants).toEqual(['标准版']);
    expect(new Set(result.excludedVariants)).toEqual(
      new Set(['蓝', '龙珠', '影之刃']),
    );
  });

  it('新版产品分组保留历史颜色款原始曲线，禁止平均', async () => {
    await store.mutate((draft) => {
      draft.returnRateRecords = [
        {
          id: 'm1-blue',
          date: '2026-09-27',
          week: '2026-W39',
          spu: '沙漠狐',
          sku: '蓝',
          returnRate: 0.0075,
          threshold: 0.025,
          isStandardVariant: true,
          variantType: '颜色款',
        },
        {
          id: 'm1-pink',
          date: '2026-09-27',
          week: '2026-W39',
          spu: '沙漠狐',
          sku: '粉',
          returnRate: 0.0122,
          threshold: 0.025,
          isStandardVariant: true,
          variantType: '颜色款',
        },
        {
          id: 'm1-gray',
          date: '2026-09-27',
          week: '2026-W39',
          spu: '沙漠狐',
          sku: '灰',
          returnRate: 0.0093,
          threshold: 0.025,
          isStandardVariant: true,
          variantType: '颜色款',
        },
      ];
    });

    const result = service.getReturnRateSnapshot({
      week: '2026-W43',
      periodDays: 30,
      dimension: 'spu',
      product: 'M1',
    });

    expect(result.series).toHaveLength(1);
    expect(result.series[0]?.variants).toHaveLength(3);
    const rates = result.series[0]?.variants?.flatMap((item) => item.points.filter((point) => point.week === '2026-W39').map((point) => point.returnRate));
    expect(rates?.sort()).toEqual([0.0075, 0.0093, 0.0122]);
    expect(result.series[0]?.variants?.every((item) => item.source === 'legacy')).toBe(true);
  });

  it('43周起按周次和统计周期幂等替换，同时保留历史和另一周期', async () => {
    await store.mutate((draft) => {
      draft.returnRateRecords = [
        {
          id: 'legacy-rate',
          date: '2026-10-18',
          week: '2026-W42',
          spu: '八爪鱼6',
          sku: '标准版',
          returnRate: 0.03,
          threshold: 0.025,
          isStandardVariant: true,
          variantType: '标准版',
        },
      ];
    });
    const basePayload = {
      week: '2026-W43',
      fileName: 'jd-return-rate.xlsx',
      rows: [
        {
          skuCode: '100800000021',
          spuCode: '100800000015',
          productName: '示例八爪鱼6标准版',
          returnRate: 0.031,
          returnOrders: 3,
          topReason: '质量',
          industryLevel: '优于行业均值',
        },
      ],
    };

    await service.importReturnRatePeriod({ ...basePayload, periodDays: 7 });
    await service.importReturnRatePeriod({ ...basePayload, periodDays: 30 });
    const replacement = await service.importReturnRatePeriod({
      ...basePayload,
      periodDays: 7,
      rows: [{ ...basePayload.rows[0], returnRate: 0.022 }],
    });

    const data = store.read();
    expect(data.returnRateRecords).toHaveLength(1);
    expect(data.returnRateUploadRecords).toHaveLength(2);
    expect(
      data.returnRateUploadRecords.find((row) => row.periodDays === 7)
        ?.returnRate,
    ).toBe(0.022);
    expect(
      data.returnRateUploadRecords.find((row) => row.periodDays === 30)
        ?.returnRate,
    ).toBe(0.031);
    expect(replacement.replacedRows).toBe(1);

    const trend = service.getReturnRateSnapshot({
      week: '2026-W43',
      periodDays: 30,
      dimension: 'spu',
      product: 'GPA6',
    });
    expect(trend.series).toHaveLength(1);
    expect(trend.series[0]).toMatchObject({
      product: 'GPA6',
      label: '八爪鱼6',
      hasStandardData: true,
      hasCollaborationData: false,
    });
    const variants = trend.series[0]?.variants ?? [];
    expect(variants).toHaveLength(2);
    expect(variants.find((item) => item.source === 'legacy')?.points).toContainEqual({ week: '2026-W42', returnRate: 0.03 });
    expect(variants.find((item) => item.source === 'upload')?.points).toContainEqual({ week: '2026-W43', returnRate: 0.031 });
  });

  it('将黑武士5S Pro 的品退率和普通版分开统计', async () => {
    const baseRow = {
      spuCode: '100800000019',
      returnRate: 0.02,
      returnOrders: 2,
      topReason: '质量',
      industryLevel: '',
    };
    const imported = await service.importReturnRatePeriod({
      week: '2026-W43',
      periodDays: 7,
      fileName: 'week43-7d.xlsx',
      rows: [
        { ...baseRow, skuCode: '100800000019', productName: '黑武士5S' },
        { ...baseRow, skuCode: '6938000000026', productName: '黑武士5S' },
        { ...baseRow, skuCode: '100800000025', productName: '示例黑武士5Spro手柄' },
      ],
    });
    expect(imported.unmappedSkuCodes).toEqual(['6938000000026']);
    const result = service.getReturnRateSnapshot({
      week: '2026-W43',
      periodDays: 7,
      product: 'F5SP',
    });
    expect(result.filters.subModelsByProduct.F5SP).toEqual(['F5SP']);
    expect(result.rows).toEqual([
      expect.objectContaining({ product: 'F5SP', label: 'F5SP', skuCount: 1 }),
    ]);
    expect(service.getReturnRateSnapshot({
      week: '2026-W43',
      periodDays: 7,
      product: 'F5S',
    }).rows).toEqual([
      expect.objectContaining({ product: 'F5S', skuCount: 1 }),
    ]);
  });

  it('新版品退率产品分组与SKU明细均保留原始值，并复用子型号映射', async () => {
    await service.importReturnRatePeriod({
      week: '2026-W43',
      periodDays: 7,
      fileName: 'week43-7d.xlsx',
      rows: [
        {
          skuCode: '100800000021',
          spuCode: '100800000015',
          productName: '示例八爪鱼6标准版',
          returnRate: 0.02,
          returnOrders: 2,
          topReason: '质量',
          industryLevel: '优于行业均值',
        },
        {
          skuCode: '100800000041',
          spuCode: '100800000015',
          productName: '示例八爪鱼6终末地·诀',
          returnRate: 0.04,
          returnOrders: 4,
          topReason: '质量',
          industryLevel: '劣于行业均值',
        },
        {
          skuCode: '100800000036',
          spuCode: '100800000064',
          productName: '示例八爪鱼6标准版黑色',
          returnRate: 0.01,
          returnOrders: 1,
          topReason: '质量',
          industryLevel: '优于行业均值',
        },
        {
          skuCode: '100800000042',
          spuCode: '100800000015',
          productName: '示例八爪鱼6终末地·卡缪',
          returnRate: 0.06,
          returnOrders: 6,
          topReason: '质量',
          industryLevel: '劣于行业均值',
        },
      ],
    });

    const spuResult = service.getReturnRateSnapshot({
      week: '2026-W43',
      periodDays: 7,
      dimension: 'spu',
      product: 'GPA6',
    });
    const skuResult = service.getReturnRateSnapshot({
      week: '2026-W43',
      periodDays: 7,
      dimension: 'sku',
      product: 'GPA6',
      subModel: 'K6终末地·诀',
    });

    expect(spuResult.rows).toHaveLength(4);
    expect(spuResult.rows.map((row) => row.returnRate).sort()).toEqual([0.01, 0.02, 0.04, 0.06]);
    expect(spuResult.totals.overThreshold).toBe(2);
    expect(spuResult.series).toHaveLength(1);
    expect(spuResult.series[0]?.variants).toHaveLength(4);
    expect(spuResult.series[0]?.variants?.filter((item) => item.subModel === 'K6标准版')).toHaveLength(2);
    expect(spuResult.series[0]?.variants?.flatMap((item) => item.points.filter((point) => point.week === '2026-W43').map((point) => point.returnRate)).sort()).toEqual([0.01, 0.02, 0.04, 0.06]);
    expect(skuResult.rows).toHaveLength(1);
    expect(skuResult.rows[0]).toMatchObject({
      product: 'GPA6',
      subModel: 'K6终末地·诀',
      skuCode: '100800000041',
      returnRate: 0.04,
    });
  });

  it('月度仪表盘按产品和平台联动筛选全部聚合数据', async () => {
    const store = createSeedStore();
    const target = store.records.find(
      (row) =>
        row.afterSalesType === '退货' &&
        row.returnCategory === '质量' &&
        row.platform === '天猫',
    );
    expect(target).toBeDefined();

    const dashboard = await service.getMonthlyDashboard(
      target?.month ?? '2026-07',
      [target?.product ?? 'F5PRO'],
      target?.platform,
    );
    const expected = store.records.filter(
      (row) =>
        row.month === target?.month &&
        row.product === target?.product &&
        row.platform === target?.platform &&
        (row.afterSalesType === '退货' || row.afterSalesType === '换货') &&
        row.returnCategory === '质量',
    ).length;

    expect(dashboard.totals.qualityReturnExchanges).toBe(expected);
    expect(dashboard.products.map((item) => item.product)).toEqual([
      target?.product,
    ]);
    const expectedDistributionTotal = store.records.filter(
      (row) =>
        row.month === target?.month &&
        row.product === target?.product &&
        row.platform === target?.platform &&
        (row.afterSalesType === '退货' || row.afterSalesType === '换货'),
    ).length;
    expect(
      dashboard.products[0]?.distribution.reduce(
        (sum, item) => sum + item.value,
        0,
      ),
    ).toBe(expectedDistributionTotal);
    expect(dashboard.totals.sales).toBeNull();
    expect(dashboard.totals.qualityReturnExchangeRate).toBeNull();
  });

  it('月度分母缺少任一相交周或产品时留空，已有数量不冒充完整分母', async () => {
    const dashboard = await service.getMonthlyDashboard('2026-07', ['F5PRO', 'GPA6'], '京东');
    const july = dashboard.trend.find((item) => item.month === '2026-07');
    expect(july?.sales).toBeNull();
    expect(july?.qualityReturnExchangeRate).toBeNull();
  });

  it('11月两端跨月周参与分摊，联名款筛选的分子分母及下钻一致', async () => {
    const weeks = ['2026-W44', '2026-W45', '2026-W46', '2026-W47', '2026-W48', '2026-W49'];
    await store.mutate((draft) => {
      const base = draft.records[0];
      draft.records = [
        { ...base, id: 'standard', product: 'GPA6', productModel: 'GPA6', sku: 'K6标准版', date: '2026-11-15', month: '2026-11', week: '2026-W46', afterSalesType: '退货', returnCategory: '质量', platform: '京东' },
        { ...base, id: 'collab', product: 'GPA6', productModel: 'GPA6', sku: 'K6终末地·诀', date: '2026-11-30', month: '2026-11', week: '2026-W49', afterSalesType: '换货', returnCategory: '质量', platform: '京东' },
        { ...base, id: 'december', product: 'GPA6', productModel: 'GPA6', sku: 'K6终末地·诀', date: '2026-12-01', month: '2026-12', week: '2026-W49', afterSalesType: '退货', returnCategory: '质量', platform: '京东' },
      ];
      weeks.forEach((week) => {
        draft.sales[week] = { GPA6: 700 };
        draft.salesBreakdown[week] = { GPA6: { selfOperatedQuantity: 700, popQuantity: 0, selfOperatedBySubModel: { K6标准版: 490, 'K6终末地·诀': 210 } } };
      });
    });
    const all = await service.getMonthlyDashboard('2026-11', ['GPA6'], '京东');
    const collab = await service.getMonthlyDashboard('2026-11', ['GPA6'], '京东', 'K6终末地·诀');
    const product = await service.getProductAnalysis('GPA6', '2026-W49', undefined, '2026-11', '京东');
    expect(all.totals).toMatchObject({ qualityReturnExchanges: 2, sales: 3000 });
    expect(collab.totals).toMatchObject({ qualityReturnExchanges: 1, sales: 900 });
    expect(product.totals.sales).toBe(all.totals.sales);
    expect(product.totals.qualityReturnExchanges).toBe(2);
  });

  it('K5跨W37/W38的周汇总和9月分母仅计有效追踪时间', async () => {
    await store.mutate((draft) => {
      const base = draft.records[0];
      draft.records = [
        { ...base, id: 'k5-old', product: 'K5', date: '2026-09-13', week: '2026-W37', month: '2026-09', afterSalesType: '退货', returnCategory: '质量', platform: '京东' },
        { ...base, id: 'k5-stop', product: 'K5', date: '2026-09-14', week: '2026-W38', month: '2026-09', afterSalesType: '退货', returnCategory: '质量', platform: '京东' },
      ];
      ['2026-W36', '2026-W37', '2026-W38', '2026-W39', '2026-W40'].forEach((week) => {
        draft.sales[week] = { K5: 700 };
        draft.salesBreakdown[week] = { K5: { selfOperatedQuantity: 700, popQuantity: 0 } };
      });
    });
    const weekly = await service.getWeeklyDashboard(['2026-W37', '2026-W38'], ['K5'], '京东');
    expect(weekly.totals).toMatchObject({ qualityReturnExchanges: 1, sales: 700 });
    const month = await service.getMonthlyDashboard('2026-09', ['K5'], '京东');
    expect(month.totals).toMatchObject({ qualityReturnExchanges: 1, sales: 1300 });
    const stopped = await service.getMonthlyDashboard('2026-11', ['K5'], '京东');
    expect(stopped.products).toEqual([]);
    expect(stopped.totals.qualityReturnExchangeRate).toBeNull();
  });

  it('完整周履历保存自动更新同周报告，重复执行不生成第二份且不伪造空报告', async () => {
    await store.mutate((draft) => { draft.weeklyImprovementReports = []; draft.issues = []; });
    await service.ensureWeeklyImprovementReport('2026-W49');
    expect(service.getWeeklyImprovementReports()).toHaveLength(0);
    await service.saveIssueProgress({ week: '2026-W49', product: 'F5PRO', issue: '摇杆偏移', summary: '源记录中的验证结论' });
    const first = service.getWeeklyImprovementReports()[0];
    expect(first?.reportingWeek).toBe('2026-W49');
    await service.ensureWeeklyImprovementReport('2026-W49');
    expect(service.getWeeklyImprovementReports()).toEqual([first]);
    await service.saveIssueProgress({ week: '2026-W49', product: 'F5PRO', issue: '摇杆偏移', summary: '补充验证结果' });
    expect(service.getWeeklyImprovementReports()).toHaveLength(1);
    expect(service.getWeeklyImprovementReports()[0]?.products[0]?.issues[0]?.summary).toBe('补充验证结果');
  });

  it('自动报告失败可见，重试成功后清除失败状态', async () => {
    await store.mutate((draft) => { draft.issues[0].week = '2026-W49'; });
    const generate = jest.spyOn(service, 'generateWeeklyImprovementReport');
    generate.mockRejectedValueOnce(new Error('temporary persistence failure'));
    await expect(service.ensureWeeklyImprovementReport('2026-W49')).rejects.toThrow('temporary persistence failure');
    expect(service.getWeeklyImprovementRuns()[0]).toMatchObject({ reportingWeek: '2026-W49', status: 'failed' });
    await service.ensureWeeklyImprovementReport('2026-W49');
    expect(service.getWeeklyImprovementRuns()[0]).toMatchObject({ reportingWeek: '2026-W49', status: 'succeeded' });
    expect(service.getWeeklyImprovementReports().filter((report) => report.reportingWeek === '2026-W49')).toHaveLength(1);
  });

  it('退率等于 1.5% 时不标记高频，超过时才标记', async () => {
    const previewAtBoundary = await service.saveWeeklySales('2026-W31', {
      items: [{ productId: 'F5PRO', salesQuantity: 1000000 }],
    });
    const f5pro = previewAtBoundary.find((item) => item.productId === 'F5PRO');
    expect(f5pro?.highFrequency).toBe(false);

    const store = createSeedStore();
    const returnExchanges = store.records.filter(
      (row) =>
        row.week === '2026-W31' &&
        row.product === 'F5PRO' &&
        (row.afterSalesType === '退货' || row.afterSalesType === '换货') &&
        row.returnCategory === '质量' &&
        isStandardAfterSalesRecord(row),
    ).length;
    const thresholdSales = Math.max(1, Math.floor(returnExchanges / 0.015) - 1);
    const previewAbove = await service.saveWeeklySales('2026-W31', {
      items: [{ productId: 'F5PRO', salesQuantity: thresholdSales }],
    });
    expect(
      previewAbove.find((item) => item.productId === 'F5PRO')?.highFrequency,
    ).toBe(true);
  });

  it('问题跟进字段可以持久化更新', async () => {
    const issue = createSeedStore().issues[0];
    const updated = await service.updateIssue(issue.id, {
      status: '已解决',
      summary: '复测通过',
      improvementSn: 'SN-20260806',
    });

    expect(updated?.status).toBe('已解决');
    expect(updated?.summary).toBe('复测通过');
    expect(updated?.improvementSn).toBe('SN-20260806');
  });

  it('猫抖销量手动同步会持久化快照并供后续仪表盘读取', async () => {
    const memoryStore = new MemoryStore();
    const getWeeklySales = jest.fn();
    const refreshWeeklySales = jest.fn(
      async (
        weeks: string[],
        _platforms: Array<'抖音' | '天猫'>,
        products: string[],
      ) => ({
        available: true,
        reason: 'available' as const,
        recordCount: 18,
        values: {
          抖音: Object.fromEntries(
            weeks.map((week) => [
              week,
              Object.fromEntries(
                products.map((product) => [
                  product,
                  week === '2026-W30' && product === 'F5PRO' ? 300 : 0,
                ]),
              ),
            ]),
          ),
          天猫: Object.fromEntries(
            weeks.map((week) => [
              week,
              Object.fromEntries(products.map((product) => [product, 0])),
            ]),
          ),
        },
      }),
    );
    const warehouseService = new QualityService(
      memoryStore as never,
      { isAvailable: () => false } as never,
      undefined,
      { getWeeklySales, refreshWeeklySales } as never,
    );

    const job = await warehouseService.syncSource('warehouse-sales');
    const data = memoryStore.read();
    const dashboard = await warehouseService.getWeeklyDashboard(
      '2026-W30',
      ['F5PRO'],
      '抖音',
    );

    expect(job).toMatchObject({
      sourceId: 'warehouse-sales',
      status: 'succeeded',
      updatedCount: 18,
    });
    expect(data.warehouseSalesSyncedAt).toBeTruthy();
    expect(
      data.sources.find((source) => source.id === 'warehouse-sales'),
    ).toMatchObject({ records: 18, status: '正常' });
    expect(dashboard.totals.sales).toBe(300);
    expect(refreshWeeklySales).toHaveBeenCalledTimes(1);
    expect(getWeeklySales).not.toHaveBeenCalled();
  });

  it('云端同步通道不可用时记录失败且不产生成功状态', async () => {
    const memoryStore = new MemoryStore();
    const unavailableService = new QualityService(
      memoryStore as never,
      { isAvailable: () => false } as never,
    );

    await expect(unavailableService.syncSource('sheet')).rejects.toThrow(
      '当前云端应用尚未配置可用的飞书数据同步通道',
    );

    const data = memoryStore.read();
    expect(data.sources.find((source) => source.id === 'sheet')?.status).toBe(
      '异常',
    );
    expect(data.syncJobs[0]).toMatchObject({
      sourceId: 'sheet',
      status: 'failed',
    });
    expect(data.syncJobs[0].errorSummary).toContain(
      '当前云端应用尚未配置可用的飞书数据同步通道',
    );
  });

  it('售后源权限失败保留历史数据、成功时间和具体原因，不把旧数据总量记成坏行', async () => {
    const memoryStore = new MemoryStore();
    const before = memoryStore.snapshot();
    const config = { headers: new AxiosHeaders({ Authorization: 'Bearer private-test-token' }) };
    const cloudService = new QualityService(
      memoryStore as never,
      { isAvailable: () => false } as never,
      {
        isAvailable: () => true,
        readAfterSalesRecords: async () => {
          throw new AxiosError('Request failed with status code 400', 'ERR_BAD_REQUEST', config, undefined, {
            status: 400, statusText: 'Bad Request', headers: {}, config,
            data: { code: 131006, msg: 'permission denied' },
          });
        },
      } as never,
    );
    await expect(cloudService.syncSource('sheet')).rejects.toThrow('131006');
    expect(memoryStore.read().records).toEqual(before.records);
    expect(memoryStore.read().sources.find((source) => source.id === 'sheet')).toMatchObject({
      status: '异常',
      lastSync: before.sources.find((source) => source.id === 'sheet')!.lastSync,
    });
    expect(memoryStore.read().syncJobs[0]).toMatchObject({
      status: 'failed', countsVerified: false, totalCount: 0,
      failedCount: 0, insertedCount: 0, updatedCount: 0,
    });
    expect(memoryStore.read().syncJobs[0].errorSummary).toContain('授予查看权限');
    expect(JSON.stringify(memoryStore.read().syncJobs[0])).not.toContain('private-test-token');
  });

  it('售后主表增量同步替换本次覆盖的两周并保留更早历史周', async () => {
    const memoryStore = new MemoryStore();
    const record = (
      id: string,
      week: string,
      source: '飞书电子表格' | '飞书多维表格',
    ): QualityStoreData['records'][number] => ({
      id,
      week,
      month: week.slice(0, 7),
      date: `${week.slice(0, 4)}-11-02`,
      afterSalesType: '退货',
      product: 'F5PRO',
      productModel: 'F5PRO',
      orderNo: id,
      sn: '',
      platform: '',
      productLine: '',
      returnCategory: '质量',
      returnReason: '',
      actualIssue: '',
      sku: 'F5P',
      customerReason: '',
      source,
    });
    await memoryStore.mutate((draft) => {
      draft.records = [
        record('older-week', '2026-W43', '飞书电子表格'),
        record('old-week', '2026-W44', '飞书电子表格'),
        record('old-latest', '2026-W45', '飞书电子表格'),
        record('old-base', '2026-W44', '飞书多维表格'),
      ];
    });
    const cloudService = new QualityService(
      memoryStore as never,
      { isAvailable: () => false } as never,
      {
        isAvailable: () => true,
        readAfterSalesRecords: async () => ({
          records: [
            record('new-previous', '2026-W44', '飞书电子表格'),
            record('new-latest', '2026-W45', '飞书电子表格'),
          ],
          revision: 'sheet',
          totalRows: 3,
          skipped: 1,
          latestWeek: '2026-W45',
          syncedWeeks: ['2026-W44', '2026-W45'],
        }),
      } as never,
    );

    const job = await cloudService.syncSource('sheet');
    expect(job).toMatchObject({ countsVerified: true, totalCount: 3, failedCount: 0, skippedCount: 1 });

    expect(memoryStore.read().records.map((row) => row.id)).toEqual([
      'older-week',
      'old-base',
      'new-previous',
      'new-latest',
    ]);
  });

  it('2026和FS68成功时立即保存，B9和BS3权限失败只保留各自历史', async () => {
    const memoryStore = new MemoryStore();
    const template = memoryStore.read().records[0];
    const b9 = { ...template, id: 'base-demoRef1005-old', source: '飞书多维表格' as const };
    const bs3 = { ...template, id: 'base-demoRef1006-old', source: '飞书多维表格' as const };
    const keyboard = { ...template, id: 'base-demoRef1007-new', source: '飞书多维表格' as const };
    const sheet = { ...template, id: 'sheet-demo01-new', date: '2026-12-14' };
    await memoryStore.mutate((draft) => {
      draft.records = [b9, bs3, { ...keyboard, id: 'base-demoRef1007-old' }];
      draft.syncJobs = [];
    });
    const cloudService = new QualityService(memoryStore as never,
      { isAvailable: () => false } as never, {
        isAvailable: () => true,
        readAfterSalesRecords: async () => ({ records: [sheet], totalRows: 1, skipped: 0 }),
        readSupplementalAfterSalesRecords: async (id: string) => {
          if (id !== 'keyboard-fs68-base') throw new Error('飞书错误码 91403：Forbidden');
          return { records: [keyboard], totalRows: 1, skipped: 0 };
        },
      } as never);
    await expect(cloudService.syncAllSources([
      'sheet', 'cooler-b9-base', 'cooler-bs3-base', 'keyboard-fs68-base',
    ])).rejects.toThrow('91403');
    expect(memoryStore.read().records.map((row) => row.id)).toEqual([
      b9.id, bs3.id, sheet.id, keyboard.id,
    ]);
    expect(memoryStore.read().sources.find((source) => source.id === 'sheet')).toMatchObject({
      records: 1, status: '正常', lastErrorSummary: null,
    });
    expect(memoryStore.read().sources.find((source) => source.id === 'cooler-b9-base')).toMatchObject({
      status: '异常', lastSync: '独立同步待首次确认',
    });
    expect(memoryStore.read().syncJobs.filter((job) => job.status === 'succeeded')).toHaveLength(2);
    expect(memoryStore.read().syncJobs.filter((job) => job.status === 'failed')).toHaveLength(2);
  });

  it('只替换B9且全表无效时保留上次成功数据', async () => {
    const memoryStore = new MemoryStore();
    const template = memoryStore.read().records[0];
    const b9 = { ...template, id: 'base-demoRef1005-new', source: '飞书多维表格' as const };
    const bs3 = { ...template, id: 'base-demoRef1006-old', source: '飞书多维表格' as const };
    await memoryStore.mutate((draft) => {
      draft.records = [{ ...b9, id: 'base-demoRef1005-old' }, bs3];
    });
    let invalid = false;
    const cloudService = new QualityService(memoryStore as never,
      { isAvailable: () => false } as never, {
        isAvailable: () => true,
        readSupplementalAfterSalesRecords: async () => ({
          records: invalid ? [] : [b9], totalRows: 1, skipped: invalid ? 1 : 0,
        }),
      } as never);
    await cloudService.syncSource('cooler-b9-base');
    const lastSync = memoryStore.read().sources.find((source) => source.id === 'cooler-b9-base')!.lastSync;
    invalid = true;
    await expect(cloudService.syncSource('cooler-b9-base')).rejects.toThrow('没有可用记录');
    expect(memoryStore.read().records.map((row) => row.id)).toEqual([bs3.id, b9.id]);
    expect(memoryStore.read().sources.find((source) => source.id === 'cooler-b9-base')?.lastSync).toBe(lastSync);
  });

  it('同一来源的重叠请求复用正在执行的同步，避免重复下载和记录', async () => {
    const memoryStore = new MemoryStore();
    let release: (() => void) | undefined;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const read = jest.fn(async () => {
      await gate;
      return { records: [memoryStore.read().records[0]], totalRows: 1, skipped: 0 };
    });
    const service = new QualityService(memoryStore as never,
      { isAvailable: () => false } as never,
      { isAvailable: () => true, readSupplementalAfterSalesRecords: read } as never);
    const first = service.syncSource('cooler-b9-base');
    const repeated = service.syncSource('cooler-b9-base');
    release!();
    const jobs = await Promise.all([first, repeated]);
    expect(read).toHaveBeenCalledTimes(1);
    expect(jobs[0].id).toBe(jobs[1].id);
    expect(memoryStore.read().syncJobs.filter((job) => job.id === jobs[0].id)).toHaveLength(1);
    await service.syncSource('cooler-b9-base');
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('不同来源共享同步队列，失败后继续执行且排队请求仍复用同一任务', async () => {
    const memoryStore = new MemoryStore();
    let release!: () => void;
    let started!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const entered = new Promise<void>((resolve) => { started = resolve; });
    const read = jest.fn(async (sourceId: string) => {
      if (sourceId === 'cooler-b9-base') {
        started();
        await gate;
        throw new Error('模拟上游失败');
      }
      return { records: [{ ...memoryStore.read().records[0] }], totalRows: 1, skipped: 0 };
    });
    const service = new QualityService(memoryStore as never,
      { isAvailable: () => false } as never,
      { isAvailable: () => true, readSupplementalAfterSalesRecords: read } as never);
    const first = service.syncSource('cooler-b9-base').catch((error: Error) => error);
    await entered;
    const second = service.syncSource('cooler-bs3-base');
    const repeated = service.syncSource('cooler-bs3-base');
    await Promise.resolve();
    expect(read).toHaveBeenCalledTimes(1);
    release();
    expect(await first).toBeInstanceOf(Error);
    const jobs = await Promise.all([second, repeated]);
    expect(read.mock.calls.map(([sourceId]) => sourceId)).toEqual(['cooler-b9-base', 'cooler-bs3-base']);
    expect(jobs[0].id).toBe(jobs[1].id);
    expect(jobs[0].status).toBe('succeeded');
  });

  it('同步TOP问题表时只补充9至26周缺失销量且不覆盖已有销量', async () => {
    const memoryStore = new MemoryStore();
    await memoryStore.mutate((draft) => {
      draft.sales['2026-W09'] = { F5PRO: null };
      draft.sales['2026-W27'] = { F5PRO: 999 };
    });
    const syncService = new QualityService(
      memoryStore as never,
      {
        isAvailable: () => true,
        readTopIssues: async () => ({
          issues: createSeedStore().issues,
          sales: {
            '2026-W09': { F5PRO: 1549 },
            '2026-W27': { F5PRO: 623 },
          },
          salesEntries: 2,
        }),
      } as never,
    );

    await syncService.syncSource('base');
    const data = memoryStore.read();

    expect(data.sales['2026-W09'].F5PRO).toBe(1549);
    expect(data.sales['2026-W27'].F5PRO).toBe(999);
  });

  it('云端环境优先从云数据库同步Base数据源', async () => {
    const memoryStore = new MemoryStore();
    const cloudIssues = [
      {
        ...createSeedStore().issues[0],
        id: 'cloud-issue',
        week: '2026-W33',
        returns: 6,
      },
    ];
    const cloudService = new QualityService(
      memoryStore as never,
      { isAvailable: () => false } as never,
      {
        isAvailable: () => true,
        readTopIssues: async () => ({
          issues: cloudIssues,
          sales: {},
          salesEntries: 0,
        }),
      } as never,
    );

    const job = await cloudService.syncSource('base');
    const data = memoryStore.read();

    expect(job.status).toBe('succeeded');
    expect(job.updatedCount).toBe(1);
    expect(data.issues).toEqual(expect.arrayContaining(cloudIssues));
    expect(data.issues).toEqual(expect.arrayContaining(createSeedStore().issues));
    expect(data.sources.find((source) => source.id === 'base')).toMatchObject({
      records: 1,
      status: '正常',
    });
  });

  it('同步TOP问题表保留已填写的改善履历，不被源表全量替换丢失', async () => {
    const memoryStore = new MemoryStore();
    const preservedIssue = {
      id: 'gpa6pro-progress',
      week: '2026-W43',
      product: 'GPA6PRO',
      issue: '摇杆异响',
      returns: 8,
      status: '分析中',
      nature: '本周TOP',
      summary: '已完成改善，待新SN批次入库验证。',
      improvementSn: 'SN-2026-W43',
      note: '',
    } as QualityStoreData['issues'][number];
    await memoryStore.mutate((draft) => {
      draft.issues = [preservedIssue];
    });
    const cloudService = new QualityService(
      memoryStore as never,
      { isAvailable: () => false } as never,
      {
        isAvailable: () => true,
        readTopIssues: async () => ({
          issues: [
            {
              ...createSeedStore().issues[0],
              id: 'source-issue',
              week: '2026-W31',
            },
          ],
          sales: {},
          salesEntries: 0,
        }),
      } as never,
    );
    await cloudService.syncSource('base');
    expect(memoryStore.read().issues).toEqual(
      expect.arrayContaining([preservedIssue]),
    );
  });

  it('品退率同步使用专用集合替换并在同一次提交中记录成功状态', async () => {
    const memoryStore = new MemoryStore();
    const returnRateRecords: QualityStoreData['returnRateRecords'] = [
      {
        id: 'cloud-rate-1',
        date: '2026-10-04',
        week: '2026-W40',
        spu: '八爪鱼6',
        sku: '标准版',
        returnRate: 0.012,
        threshold: 0.02,
        isStandardVariant: true,
        variantType: '标准版',
      },
    ];
    const cloudService = new QualityService(
      memoryStore as never,
      { isAvailable: () => false } as never,
      {
        isAvailable: () => true,
        readReturnRateRecords: async () => ({
          records: returnRateRecords,
          skipped: 85,
        }),
      } as never,
    );

    const job = await cloudService.syncSource('return-rate-base');
    const data = memoryStore.read();

    expect(memoryStore.replaceReturnRateRecordsCalls).toBe(1);
    expect(data.returnRateRecords).toEqual(returnRateRecords);
    expect(job).toMatchObject({
      status: 'succeeded',
      totalCount: 86,
      updatedCount: 1,
      failedCount: 0,
      skippedCount: 85,
    });
    expect(
      data.sources.find((source) => source.id === 'return-rate-base'),
    ).toMatchObject({
      records: 1,
      status: '正常',
    });
    expect(data.syncJobs[0]).toMatchObject({
      id: job.id,
      status: 'succeeded',
      skippedCount: 85,
    });
  });

  it('品退率源表全部无效时保留上次曲线并记录失败', async () => {
    const memoryStore = new MemoryStore();
    const previousRecord: QualityStoreData['returnRateRecords'][number] = {
      id: 'previous-rate',
      date: '2026-10-04',
      week: '2026-W40',
      spu: '八爪鱼6',
      sku: '标准版',
      returnRate: 0.012,
      threshold: 0.02,
      isStandardVariant: true,
      variantType: '标准版',
    };
    await memoryStore.mutate((draft) => {
      draft.returnRateRecords = [previousRecord];
    });
    const cloudService = new QualityService(
      memoryStore as never,
      { isAvailable: () => false } as never,
      {
        isAvailable: () => true,
        readReturnRateRecords: async () => ({ records: [], skipped: 85 }),
      } as never,
    );

    await expect(cloudService.syncSource('return-rate-base')).rejects.toThrow(
      '没有可用记录',
    );
    expect(memoryStore.replaceReturnRateRecordsCalls).toBe(0);
    expect(memoryStore.read().returnRateRecords).toEqual([previousRecord]);
    expect(memoryStore.read().syncJobs[0]).toMatchObject({
      sourceId: 'return-rate-base',
      status: 'failed',
    });
  });

  it('自动同步单个源失败后继续处理其他数据源并保留真实状态', async () => {
    const memoryStore = new MemoryStore();
    const cloudService = new QualityService(
      memoryStore as never,
      { isAvailable: () => false } as never,
      {
        isAvailable: () => true,
        readAfterSalesRecords: async () => {
          throw new Error('电子表格未授权');
        },
        readTopIssues: async () => ({
          issues: [],
          sales: {},
          salesEntries: 0,
        }),
        readReturnRateRecords: async () => ({
          records: [],
          skipped: 0,
        }),
        readSampleShipmentRecords: async () => ({
          records: [],
        }),
      } as never,
    );

    await expect(cloudService.syncAllSources(['sheet', 'base', 'return-rate-base', 'sample-shipment-base'])).rejects.toThrow(
      '电子表格未授权',
    );
    const data = memoryStore.read();
    expect(data.sources.find((source) => source.id === 'sheet')?.status).toBe(
      '异常',
    );
    expect(
      data.sources
        .filter((source) => source.id !== 'sheet')
        .every((source) => source.status === '正常'),
    ).toBe(true);
    expect(
      data.syncJobs.filter((job) => job.status === 'succeeded'),
    ).toHaveLength(3);
  });
});
