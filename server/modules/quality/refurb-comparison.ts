import type { RefurbComparisonScope } from '@shared/api.interface';
import type { RefurbIssueMappingDto } from '@shared/api.interface';

const ISSUE_RULES: Array<{ canonical: string; pattern: RegExp }> = [
  {
    canonical: 'L3R3不良',
    pattern: /L3\s*R3.{0,8}(自动触发|自触发|误触|不良|异常|故障)/iu,
  },
  {
    canonical: '无法开机',
    pattern: /不开机|无法.{0,3}开机|开不了机|插电.{0,3}(没|无)反应/u,
  },
  {
    canonical: '外观损伤',
    pattern: /磕碰|刮花|划痕|外观.{0,3}(问题|瑕疵)|外壳.{0,3}(裂|破)|掉漆/u,
  },
  { canonical: '摇杆偏移', pattern: /摇杆.{0,4}(偏移|漂移)|偏轴/u },
  { canonical: '摇杆卡涩', pattern: /摇杆.{0,4}(顿挫|卡涩|卡顿|不顺)/u },
  { canonical: '摇杆异响', pattern: /摇杆.{0,4}(异响|响声|响)/u },
  {
    canonical: '扳机异响',
    pattern: /(LT|RT|LTRT|扳机).{0,5}(异响|摩擦声|响)|摩擦声/iu,
  },
  {
    canonical: '按键失灵',
    pattern: /(按键|ABXY|十字键).{0,5}(失灵|无反应|不响应|断触)/iu,
  },
  {
    canonical: '按键异响',
    pattern: /(按键|ABXY|十字键|LB|RB).{0,5}(异响|响声|响)/iu,
  },
  {
    canonical: '无法连接',
    pattern:
      /(蓝牙|无线|接收器|连接).{0,5}(不上|失败|断连|无反应)|无法.{0,3}连接/u,
  },
  {
    canonical: '无法充电',
    pattern: /充不进电|无法.{0,3}充电|不能充电|充电.{0,3}(失败|无反应)/u,
  },
  { canonical: '震动异常', pattern: /震动.{0,5}(异响|异常|失灵|无反应)/u },
];

function cleanIssue(value: string) {
  return String(value ?? '')
    .normalize('NFKC')
    .replace(/[：:]?\s*\d+\s*(只|个|台|PCS|pcs)\s*$/u, '')
    .replace(/[，,。；;、]+$/u, '')
    .replace(/\s+/gu, '')
    .trim();
}

export function normalizeRefurbIssue(value: string) {
  const cleaned = cleanIssue(value);
  if (!cleaned) return { canonical: '未分类', mapped: false };
  const rule = ISSUE_RULES.find((item) => item.pattern.test(cleaned));
  return rule
    ? { canonical: rule.canonical, mapped: true }
    : { canonical: cleaned, mapped: false };
}

export function comparableIssueLabel(value: string) {
  return cleanIssue(value)
    .toLocaleLowerCase('zh-CN')
    .replace(/(问题|不良|异常|故障|缺陷)$/u, '');
}

export function normalizeComparisonIssue(
  value: string,
  product: string,
  mappings: readonly RefurbIssueMappingDto[] = [],
) {
  const direct = normalizeRefurbIssue(value);
  const mapping = mappings.find(
    (item) =>
      item.enabled &&
      (item.product === '' || item.product === product) &&
      comparableIssueLabel(item.sourceLabel) === comparableIssueLabel(value),
  );
  if (mapping) {
    return {
      canonical: normalizeRefurbIssue(mapping.targetLabel).canonical,
      mapped: true,
      manual: true,
    };
  }
  return direct;
}

export function normalizeComparisonIssues(
  value: string,
  product: string,
  mappings: readonly RefurbIssueMappingDto[] = [],
) {
  const matchedMappings = mappings.filter(
    (item) =>
      item.enabled &&
      (item.product === '' || item.product === product) &&
      comparableIssueLabel(item.sourceLabel) === comparableIssueLabel(value),
  );
  if (!matchedMappings.length) return [normalizeComparisonIssue(value, product, mappings)];
  return Array.from(
    new Map(
      matchedMappings.map((mapping) => {
        const canonical = normalizeRefurbIssue(mapping.targetLabel).canonical;
        return [canonical, { canonical, mapped: true, manual: true as const }];
      }),
    ).values(),
  );
}

export function classifyIssueScope(
  hasRefurbishment: boolean,
  hasAfterSales: boolean,
): RefurbComparisonScope {
  if (hasRefurbishment && hasAfterSales) return 'shared';
  return hasRefurbishment ? 'refurb-only' : 'after-sales-only';
}

export const REFURB_MAPPING_EXAMPLES = [
  { canonical: '无法开机', variants: ['不开机', '无法正常开机', '插电没反应'] },
  { canonical: '外观损伤', variants: ['磕碰刮花', '上壳磕碰刮花', '外壳裂痕'] },
  { canonical: '摇杆偏移', variants: ['摇杆偏移', '摇杆漂移', '偏轴'] },
  { canonical: '扳机异响', variants: ['LTRT异响', '扳机异响', '摩擦声'] },
];
