import { QualityStore, type QualityStoreData } from './quality.store';
import { createSeedStore } from './quality.seed';
import { ImprovementHistoryService } from './improvement-history.service';
import { matchImprovement, parseImprovementSn } from '@shared/improvement-history';
import type { ImprovementHistoryDto, ImprovementHistorySaveRequest } from '@shared/api.interface';

function setup() {
  const store = new QualityStore();
  const data = createSeedStore();
  data.records = [{ ...data.records[0], product: 'GPA6', sku: 'K6标准版',
    actualIssue: 'LTRT震动异响', sn: 'NLA8264700001', afterSalesType: '换货', date: '2026-12-17' }];
  Reflect.set(store, 'data', data);
  Reflect.set(store, 'initializationStatus', 'ready');
  jest.spyOn(store, 'refreshAfterSalesSources').mockResolvedValue();
  jest.spyOn(store, 'mutateImprovementHistories').mockImplementation(async (mutator) => {
    const draft: QualityStoreData = structuredClone(store.read());
    await mutator(draft); Reflect.set(store, 'data', draft);
  });
  return { store, service: new ImprovementHistoryService(store), data };
}
function payload(overrides: Partial<ImprovementHistorySaveRequest> = {}): ImprovementHistorySaveRequest {
  return {
    kind: '结构变更', action: '调整扳机缓冲结构', issues: ['LTRT震动异响'],
    scopes: [{ product: 'GPA6', sku: 'K6标准版', startSn: 'NLA8264700001', endSn: '' }],
    mode: 'sn', enabled: true, note: '', ...overrides,
  };
}
describe('改善履历与 SN 验证', () => {
  it('解析完整 SN、ISO 生产周与流水序号', () => {
    expect(parseImprovementSn(' nla8 264700001 ')).toMatchObject({
      normalized: 'NLA8264700001', productionWeek: '2026-W47', serial: 1,
    });
    expect(parseImprovementSn('NLA8265300001')?.week).toBe(53);
    expect(parseImprovementSn('NLA8255300001')).toBeNull();
    expect(parseImprovementSn('NLA8260000001')).toBeNull();
    expect(parseImprovementSn('')).toBeNull();
  });
  it('标签包含换货，保存不可被调用方后续修改', async () => {
    const { store, service } = setup();
    expect((await service.options()).issueOptions.find((s) =>
      s.product === 'GPA6' && s.sku === 'K6标准版')?.issues).toContain('LTRT震动异响');
    const body = payload(), result = await service.save(body, 'actor-1');
    body.scopes[0].startSn = 'BAD';
    expect(result.scopes[0].startSn).toBe('NLA8264700001');
    expect(store.read().improvementHistories).toHaveLength(1);
    expect(result.history[0].savedBy).toBe('actor-1');
  });
  it('包含首台，严格按 SKU、问题、前缀匹配退换记录', async () => {
    const { service, data } = setup();
    const history = await service.save(payload(), 'actor'), row = data.records[0];
    expect(matchImprovement(row, [history], data.productMappings)?.round).toBe(1);
    expect(matchImprovement({ ...row, sn: 'NLA8264700002' }, [history], data.productMappings)).toBeDefined();
    for (const sn of ['NLA8264700000','NLA8264609999','NLAF264800001','']) {
      expect(matchImprovement({ ...row, sn }, [history], data.productMappings)).toBeUndefined();
    }
    expect(matchImprovement({ ...row, actualIssue: '握把震动异响' }, [history], data.productMappings)).toBeUndefined();
    expect(matchImprovement({ ...row, sku: 'K6诀' }, [history], data.productMappings)).toBeUndefined();
    expect(matchImprovement({ ...row, afterSalesType: '维修' }, [history], data.productMappings)).toBeUndefined();
  });
  it('多次改善按生产 SN 分轮，入仓日期不改变所属方案', async () => {
    const { service, data } = setup();
    const first = await service.save(payload(), 'actor');
    const second = await service.save(payload({ action: '更换缓冲垫',
      scopes: [{ product: 'GPA6', sku: 'K6标准版', startSn: 'NLA8264800001', endSn: '' }] }), 'actor');
    expect(matchImprovement({ ...data.records[0], sn: 'NLA8264700005', date: '2027-02-15' },
      [second, first], data.productMappings)).toMatchObject({ round: 1, latest: false });
    expect(matchImprovement({ ...data.records[0], sn: 'NLA8264800001' }, [first, second], data.productMappings))
      .toMatchObject({ round: 2, latest: true });
  });
  it('有限试验含首尾，区间外沿用长期措施', async () => {
    const { service, data } = setup(), first = await service.save(payload(), 'actor');
    const trial = await service.save(payload({ mode: 'range',
      scopes: [{ product: 'GPA6', sku: 'K6标准版', startSn: 'NLA8264800010', endSn: 'NLA8264800020' }] }), 'actor');
    for (const sn of ['NLA8264800010','NLA8264800020']) {
      expect(matchImprovement({ ...data.records[0], sn }, [first, trial], data.productMappings)?.historyId).toBe(trial.id);
    }
    expect(matchImprovement({ ...data.records[0], sn: 'NLA8264900001' },
      [first, trial], data.productMappings)?.historyId).toBe(first.id);
  });
  it('拒绝重复与虚构标签，纯存档允许无问题与 SN', async () => {
    const { service } = setup();
    await service.save(payload(), 'actor');
    await expect(service.save(payload(), 'actor')).rejects.toThrow('相同生效起点');
    await expect(service.save(payload({ issues: ['凭空编造'] }), 'actor')).rejects.toThrow();
    await expect(service.save(payload({ scopes: [
      { product: 'GPA6', sku: 'K6标准版', startSn: '', endSn: '' },
    ] }), 'actor')).rejects.toThrow('SN');
    await expect(service.save(payload({ issues: [], enabled: false, scopes: [
      { product: 'GPA6', sku: 'K6标准版', startSn: '', endSn: '' },
    ] }), 'actor')).resolves.toMatchObject({ enabled: false });
  });
  it('更正和恢复保留历史，并阻止过时版本覆盖', async () => {
    const { service } = setup(), first = await service.save(payload(), 'actor');
    const changed = await service.save({ ...payload(), action: '修订方案',
      expectedRevision: 1, reason: '工厂更正' }, 'actor-2', first.id);
    expect(changed.id).toBe(first.id); expect(changed.revision).toBe(2);
    expect(changed.history[0].value.action).toBe('调整扳机缓冲结构');
    await expect(service.save({ ...payload(), expectedRevision: 1, reason: '旧窗口' },
      'actor', first.id)).rejects.toThrow('已经更新');
    const restored = await service.restore(first.id, 2, 1, '恢复原方案', 'actor-3');
    expect(restored.revision).toBe(3); expect(restored.action).toBe(first.action);
    expect(restored.history).toHaveLength(3);
  });
  it('多选 SKU 保存在同一事件', async () => {
    const { service } = setup();
    const fp4 = (await service.options()).skus.find((s) => s.product === 'FP4');
    if (!fp4) throw new Error('FP4 catalog missing');
    const item = await service.save(payload({ enabled: false, scopes: [
      { product: 'GPA6', sku: 'K6标准版', startSn: 'NLA8264700001', endSn: '' },
      { product: 'FP4', sku: fp4.sku, startSn: 'NLPG264800001', endSn: '' },
    ] }), 'actor');
    expect(item.scopes).toHaveLength(2); expect(await service.list()).toHaveLength(1);
  });
});
describe('改善履历跨实例持久化', () => {
  it('独立读取数据库规则，不依赖售后快照版本', async () => {
    const items: ImprovementHistoryDto[] = [{ ...payload(), id: 'existing', revision: 1,
      createdAt: '', updatedAt: '', updatedBy: '', history: [] }];
    const store = new QualityStore();
    Reflect.set(store, 'data', createSeedStore());
    Reflect.set(store, 'db', { select: () => ({ from: () => ({ where: () => ({
      limit: async () => [{ settingValue: { items } }],
    }) }) }) });
    const standalone = process.env.MIAODA_STANDALONE;
    delete process.env.MIAODA_STANDALONE;
    try {
      const load = Reflect.get(store, 'loadImprovementHistory') as () => Promise<void>;
      await load.call(store); Reflect.set(store, 'initializationStatus', 'ready');
      expect(store.read().improvementHistories?.[0].id).toBe('existing');
    } finally {
      if (standalone === undefined) delete process.env.MIAODA_STANDALONE;
      else process.env.MIAODA_STANDALONE = standalone;
    }
  });
});
