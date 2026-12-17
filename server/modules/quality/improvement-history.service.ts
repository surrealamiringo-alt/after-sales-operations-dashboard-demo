import {
  BadRequestException, ConflictException, Injectable, NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'crypto';
import type {
  ImprovementHistoryDto, ImprovementHistoryInput, ImprovementHistoryOptionsDto,
  ImprovementHistorySaveRequest, ImprovementScopeDto,
} from '@shared/api.interface';
import {
  catalogProductIds, catalogSubModelRules, configuredSubModelRules, indexProductSubModels,
  canonicalSubModel,
} from '@shared/product-submodels';
import {
  parseImprovementSn,
} from '@shared/improvement-history';
import { QualityStore, type QualityStoreData } from './quality.store';

const KINDS = ['结构变更', '改善物料', '验证物料', '包材变更', '固件变更'];

@Injectable()
export class ImprovementHistoryService {
  constructor(private readonly store: QualityStore) {}

  async list(): Promise<ImprovementHistoryDto[]> {
    await this.store.refreshAfterSalesSources();
    return [...(this.store.read().improvementHistories ?? [])]
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  async options(): Promise<ImprovementHistoryOptionsDto> {
    await this.store.refreshAfterSalesSources();
    return this.buildOptions(this.store.read());
  }

  private buildOptions(data: QualityStoreData): ImprovementHistoryOptionsDto {
    const products = catalogProductIds(data.productMappings);
    const byProduct = indexProductSubModels(catalogSubModelRules(data.productMappings));
    const configured = configuredSubModelRules(data.productMappings);
    const issues = new Map<string, { product: string; sku: string; issues: Set<string> }>();
    for (const product of products) for (const sku of byProduct[product] ?? []) {
      issues.set(JSON.stringify([product, sku]), { product, sku, issues: new Set() });
    }
    for (const row of data.records) {
      if (!products.includes(row.product) || !['退货', '换货'].includes(row.afterSalesType)) continue;
      const normalized = canonicalSubModel(row.product, row.sku, configured);
      const variants = configured.filter((rule) => rule.productId === row.product);
      const sku = normalized || (variants.length === 1 ? variants[0].subModel : '');
      if (!sku) continue;
      const key = JSON.stringify([row.product, sku]);
      const entry = issues.get(key) ?? { product: row.product, sku, issues: new Set<string>() };
      if (row.actualIssue.trim()) entry.issues.add(row.actualIssue.trim());
      issues.set(key, entry);
    }
    const entries = [...issues.values()];
    return {
      products,
      skus: entries.map(({ product, sku }) => ({ product, sku })),
      issueOptions: entries.map((item) => ({
        product: item.product, sku: item.sku,
        issues: [...item.issues].sort((a, b) => a.localeCompare(b, 'zh-CN')),
      })),
    };
  }

  private validate(
    payload: ImprovementHistorySaveRequest,
    data: QualityStoreData,
    current?: ImprovementHistoryDto,
  ): ImprovementHistoryInput {
    if (!payload || typeof payload !== 'object') throw new BadRequestException('履历内容无效');
    const action = typeof payload.action === 'string' ? payload.action.trim() : '';
    const note = typeof payload.note === 'string' ? payload.note.trim() : '';
    if (!action || action.length > 2000 || note.length > 4000) {
      throw new BadRequestException('请填写改善事件，事件最多 2000 字，备注最多 4000 字');
    }
    if (!KINDS.includes(payload.kind) || !['sn', 'week', 'range'].includes(payload.mode) ||
      typeof payload.enabled !== 'boolean') throw new BadRequestException('改善类型或生效方式无效');
    if (payload.enabled && payload.kind === '固件变更') {
      throw new BadRequestException('固件变更请先仅存档，设备版本尚不能通过生产 SN 验证');
    }
    if (!Array.isArray(payload.scopes) || !payload.scopes.length || payload.scopes.length > 100) {
      throw new BadRequestException('请选择产品和款式');
    }
    if (!Array.isArray(payload.issues) || payload.issues.length > 100 ||
      payload.issues.some((v) => typeof v !== 'string' || v.length > 200)) {
      throw new BadRequestException('改善问题格式无效');
    }
    const issues = [...new Set(payload.issues.map((v) => v.trim()).filter(Boolean))];
    if (payload.enabled && !issues.length) throw new BadRequestException('请搜索并选择改善问题');
    const options = this.buildOptions(data);
    const known = new Set(options.skus.map((s) => JSON.stringify([s.product, s.sku])));
    const seen = new Set<string>();
    const scopes: ImprovementScopeDto[] = payload.scopes.map((scope) => {
      if (!scope || typeof scope.product !== 'string' || typeof scope.sku !== 'string') {
        throw new BadRequestException('产品款式范围无效');
      }
      const key = JSON.stringify([scope.product, scope.sku]);
      if (!known.has(key) || seen.has(key)) throw new BadRequestException('款式不存在或重复');
      seen.add(key);
      const startSn = String(scope.startSn ?? '').replace(/\s+/g, '').toUpperCase();
      const endSn = String(scope.endSn ?? '').replace(/\s+/g, '').toUpperCase();
      const start = parseImprovementSn(startSn), end = parseImprovementSn(endSn);
      if ((payload.enabled || startSn) && !start) throw new BadRequestException('导入 SN 格式或生产周无效');
      if (payload.mode === 'range' && (payload.enabled || startSn || endSn) &&
        (!start || !end || start.prefix !== end.prefix ||
          start.normalized.slice(4) > end.normalized.slice(4))) {
        throw new BadRequestException('请填写同前缀、按顺序排列的起止 SN');
      }
      if (payload.enabled) {
        const available = options.issueOptions.find((s) => s.product === scope.product && s.sku === scope.sku);
        if (!available?.issues.some((issue) => issues.includes(issue))) {
          throw new BadRequestException(scope.product + ' · ' + scope.sku + ' 没有选中问题的售后记录');
        }
      }
      return { product: scope.product, sku: scope.sku, startSn, endSn: payload.mode === 'range' ? endSn : '' };
    });
    const allowedIssues = new Set(options.issueOptions.filter((s) =>
      scopes.some((scope) => scope.product === s.product && scope.sku === s.sku)).flatMap((s) => s.issues));
    if (issues.some((issue) => !allowedIssues.has(issue) && !current?.issues.includes(issue))) {
      throw new BadRequestException('请选择当前产品和款式下的实际备注标签');
    }
    const next = { kind: payload.kind, action, issues, scopes, mode: payload.mode, enabled: payload.enabled, note };
    if (next.enabled) this.assertNoConflict(next, data.improvementHistories ?? [], current?.id);
    return next;
  }

  private assertNoConflict(next: ImprovementHistoryInput, all: ImprovementHistoryDto[], id?: string) {
    for (const previous of all.filter((h) => h.id !== id && h.enabled &&
      h.issues.some((issue) => next.issues.includes(issue)))) {
      for (const left of next.scopes) for (const right of previous.scopes) {
        if (left.product !== right.product || left.sku !== right.sku) continue;
        const a = parseImprovementSn(left.startSn), b = parseImprovementSn(right.startSn);
        if (!a || !b || a.prefix !== b.prefix) continue;
        const aStart = next.mode === 'week' ? a.normalized.slice(4, 8) + '00000' : a.normalized.slice(4);
        const bStart = previous.mode === 'week' ? b.normalized.slice(4, 8) + '00000' : b.normalized.slice(4);
        if (aStart === bStart) throw new ConflictException('同一问题和款式已有相同生效起点，请更正原履历');
        if (next.mode === 'range' && previous.mode === 'range' &&
          aStart <= right.endSn.slice(4) && bStart <= left.endSn.slice(4)) {
          throw new ConflictException('验证区间重叠，请核对已有履历');
        }
      }
    }
  }

  async save(payload: ImprovementHistorySaveRequest, actor: string, id?: string) {
    await this.store.refreshAfterSalesSources();
    let saved: ImprovementHistoryDto | undefined;
    await this.store.mutateImprovementHistories( (data) => {
      data.improvementHistories ??= [];
      const current = id ? data.improvementHistories.find((h) => h.id === id) : undefined;
      if (id && !current) throw new NotFoundException('改善履历不存在');
      if (current && current.revision !== payload.expectedRevision) {
        throw new ConflictException('该履历已经更新，请刷新后重试');
      }
      if (current && !payload.reason?.trim()) throw new BadRequestException('请填写更正原因');
      const value = this.validate(payload, data, current);
      const now = new Date().toISOString();
      saved = {
        ...value, id: current?.id ?? randomUUID(),
        revision: (current?.revision ?? 0) + 1,
        createdAt: current?.createdAt ?? now, updatedAt: now, updatedBy: actor,
        history: [
          ...(current?.history ?? []),
          { revision: (current?.revision ?? 0) + 1, value: structuredClone(value),
            savedAt: now, savedBy: actor, reason: payload.reason?.trim() ?? '新增履历' },
        ],
      };
      if (current) data.improvementHistories[data.improvementHistories.indexOf(current)] = saved;
      else data.improvementHistories.push(saved);
    });
    return saved!;
  }

  async restore(id: string, expectedRevision: number, targetRevision: number, reason: string, actor: string) {
    const all = await this.list();
    const current = all.find((r) => r.id === id);
    const revision = current?.history.find((r) => r.revision === targetRevision);
    if (!revision) throw new NotFoundException('历史版本不存在');
    return this.save({ ...revision.value, expectedRevision, reason }, actor, id);
  }
}
