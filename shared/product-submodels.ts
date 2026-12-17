import type { ProductMappingDto } from './api.interface';

export type ProductSubModelRule = {
  productId: string;
  subModel: string;
  variantType: '标准款' | '联名款';
  warehouseItemCodes: string[];
  jdSelfOperatedSkus: string[];
  jdPopSkus: string[];
  barcodes?: string[];
  aliases?: string[];
};

/**
 * Business-facing product model names used by dashboard cards and filters.
 * Raw JD SKU/SPU identifiers remain storage keys only and must not leak into
 * the presentation layer.
 */
export const PRODUCT_DISPLAY_NAMES: Record<string, string> = {
  GPA6: '八爪鱼6',
  GPA6PRO: '八爪鱼6Pro',
  K5: '八爪鱼5',
  F5PRO: '黑武士5PRO',
  FP4: '冰原狼4',
  M1: '沙漠狐',
  F5S: '黑武士5S',
  F5SP: 'F5SPro',
  FS68: 'FS68',
  B9: 'B9',
  B9X: 'B9X',
  BS3: 'BS3',
  BS3PRO: 'BS3 Pro',
};

export function displayProductName(productId: string) {
  return PRODUCT_DISPLAY_NAMES[productId] ?? productId;
}

/**
 * Canonical sub-model registry shared by after-sales, warehouse sales and
 * JD self-operated uploads.  A single label is used end-to-end so a selected
 * numerator and denominator can never drift onto different variants.
 */
export const PRODUCT_SUBMODEL_RULES: ProductSubModelRule[] = [
  {
    productId: 'GPA6',
    subModel: 'K6标准版',
    variantType: '标准款',
    warehouseItemCodes: ['demoRef1008'],
    jdSelfOperatedSkus: [
      '100800000021',
      '100800000036',
      '100800000037',
      '100800000038',
      '100800000039',
      '100800000040',
    ],
    jdPopSkus: [],
    aliases: ['GPA6', 'K6', '八爪鱼6', '标准版', '标准款'],
  },
  {
    productId: 'GPA6',
    subModel: 'K6终末地·诀',
    variantType: '联名款',
    warehouseItemCodes: ['demoRef1011'],
    jdSelfOperatedSkus: ['100800000041'],
    jdPopSkus: [],
    aliases: ['K6终末地诀', '终末地诀', '终末地 诀'],
  },
  {
    productId: 'GPA6',
    subModel: 'K6终末地·卡缪',
    variantType: '联名款',
    warehouseItemCodes: ['demoRef1012'],
    jdSelfOperatedSkus: ['100800000042'],
    jdPopSkus: [],
    aliases: ['K6终末地卡缪', '终末地卡缪', '终末地 卡缪'],
  },
  {
    productId: 'GPA6PRO',
    subModel: 'K6Pro',
    variantType: '标准款',
    warehouseItemCodes: ['demoRef1009'],
    jdSelfOperatedSkus: [
      '100800000023',
      '100800000043',
      '100800000044',
      '100800000045',
      '100800000046',
      '100800000047',
    ],
    jdPopSkus: [],
    aliases: [
      'GPA6PRO',
      'GPA6PRO标准版',
      'GPA6PRO标准款',
      'K6PRO',
      'K6PRO标准版',
      'K6PRO标准款',
      '八爪鱼6PRO',
      '八爪鱼6Pro标准版',
      '八爪鱼6Pro标准款',
    ],
  },
  {
    productId: 'GPA6PRO',
    subModel: 'GPA6PRO绝区零',
    variantType: '联名款',
    warehouseItemCodes: ['demoRef1013'],
    jdSelfOperatedSkus: ['100800000048'],
    jdPopSkus: [],
    aliases: ['K6PRO绝区零', '绝区零'],
  },
  {
    productId: 'GPA6PRO',
    subModel: 'GPA6PRO影之刃',
    variantType: '联名款',
    warehouseItemCodes: ['demoRef1014'],
    jdSelfOperatedSkus: ['100800000049'],
    jdPopSkus: [],
    aliases: [
      'K6PRO影之刃',
      'K6PRO影之刃零',
      '八爪鱼6Pro影之刃',
      '八爪鱼6Pro影之刃零',
      '八爪鱼6Pro影之刃联名款',
      'GPA6PRO影之刃零',
      'GPA6PRO影之刃零联名款',
      'GPA6PRO影之刃联名款',
      '影之刃零',
      '影之刃',
    ],
  },
  {
    productId: 'F5PRO',
    subModel: 'F5P',
    variantType: '标准款',
    warehouseItemCodes: ['demoRef1015'],
    jdSelfOperatedSkus: [
      '100800000011',
      '100800000012',
      '100800000013',
      '100800000014',
    ],
    jdPopSkus: [],
    aliases: ['F5PRO', '黑武士5PRO', '标准版', '标准款'],
  },
  {
    productId: 'F5PRO',
    subModel: 'F5P龙珠版',
    variantType: '联名款',
    warehouseItemCodes: ['demoRef1016'],
    jdSelfOperatedSkus: ['100800000050', '100800000051'],
    jdPopSkus: [],
    aliases: [
      'F5PRO龙珠',
      '龙珠联名版',
      '龙珠',
      'F5PRO领主',
      '黑武士5PRO领主',
      '领主',
    ],
  },
  {
    productId: 'FP4',
    subModel: 'FP4',
    variantType: '标准款',
    warehouseItemCodes: ['demoRef1017'],
    jdSelfOperatedSkus: [
      '100800000007',
      '100800000008',
      '100800000009',
      '100800000010',
    ],
    jdPopSkus: [],
    aliases: ['冰原狼4', '多模版', '标准版', '标准款'],
  },
  {
    productId: 'FP4',
    subModel: 'FP4极地白',
    variantType: '标准款',
    warehouseItemCodes: ['demoRef1018'],
    jdSelfOperatedSkus: [],
    jdPopSkus: [],
    aliases: ['极地白', '冰原狼4极地白', '冰原狼4 -极地白'],
  },
  {
    productId: 'FP4',
    subModel: 'FP4明日',
    variantType: '联名款',
    warehouseItemCodes: ['demoRef1019'],
    jdSelfOperatedSkus: ['100800000052'],
    jdPopSkus: [],
    aliases: ['FP4明日方舟', '明日方舟终末地', '明日方舟：终末地', '明日'],
  },
  {
    productId: 'FP4',
    subModel: 'FP4影之刃零',
    variantType: '联名款',
    warehouseItemCodes: ['demoRef1020'],
    jdSelfOperatedSkus: ['100800000053'],
    jdPopSkus: [],
    aliases: ['FP4影之刃', '影之刃零', '影之刃', '冰原狼4影之刃零联名款', '冰原狼4影之刃零', 'FP4影之刃零联名款'],
  },
  {
    productId: 'F5S',
    subModel: 'F5S',
    variantType: '标准款',
    warehouseItemCodes: ['demoRef1021'],
    jdSelfOperatedSkus: ['100800000019'],
    jdPopSkus: [],
    aliases: ['VADER5S', '黑武士5S', '标准版', '标准款'],
  },
  {
    productId: 'F5SP',
    subModel: 'F5SP',
    variantType: '标准款',
    warehouseItemCodes: ['demoRef1010'],
    jdSelfOperatedSkus: ['100800000025'],
    jdPopSkus: [],
    barcodes: ['6938000000026'],
    aliases: [
      'F5SPro',
      '黑武士5SP',
      '黑武士5SPro',
    ],
  },
  {
    productId: 'K5',
    subModel: 'K5',
    variantType: '标准款',
    warehouseItemCodes: ['demoRef1022'],
    jdSelfOperatedSkus: [
      '100800000015',
      '100800000016',
      '100800000017',
      '100800000018',
    ],
    jdPopSkus: [],
    aliases: ['八爪鱼5', 'K5标准版', '标准版', '标准款'],
  },
  {
    productId: 'K5',
    subModel: 'K5EVA',
    variantType: '联名款',
    warehouseItemCodes: ['demoRef1023'],
    jdSelfOperatedSkus: ['100800000054'],
    jdPopSkus: [],
    aliases: ['EVA联名', 'EVA版', 'EVA'],
  },
  {
    productId: 'K5',
    subModel: 'K5明末',
    variantType: '联名款',
    warehouseItemCodes: ['demoRef1024'],
    jdSelfOperatedSkus: ['100800000055', '100800000056'],
    jdPopSkus: [],
    aliases: ['K5明末版', '明末联名', '明末'],
  },
  {
    productId: 'K5',
    subModel: 'K5龙珠',
    variantType: '联名款',
    warehouseItemCodes: ['demoRef1025'],
    jdSelfOperatedSkus: ['100800000057', '100800000058'],
    jdPopSkus: [],
    aliases: ['K5龙珠版', '龙珠联名版', '龙珠'],
  },
  {
    productId: 'M1',
    subModel: 'M1',
    variantType: '标准款',
    warehouseItemCodes: ['demoRef1026'],
    jdSelfOperatedSkus: ['100800000001', '100800000004'],
    jdPopSkus: [],
    aliases: ['沙漠狐', '沙漠灰', 'M1杏'],
  },
  {
    productId: 'M1',
    subModel: 'M1暮光粉',
    variantType: '标准款',
    warehouseItemCodes: ['demoRef1027'],
    jdSelfOperatedSkus: ['100800000002', '100800000005'],
    jdPopSkus: [],
    aliases: ['M1粉', '暮光粉'],
  },
  {
    productId: 'M1',
    subModel: 'M1冰魄蓝',
    variantType: '标准款',
    warehouseItemCodes: ['demoRef1028'],
    jdSelfOperatedSkus: ['100800000003', '100800000006'],
    jdPopSkus: [],
    aliases: ['M1蓝', '冰魄蓝'],
  },
  {
    productId: 'FS68',
    subModel: 'FS68黑色',
    variantType: '标准款',
    warehouseItemCodes: ['demoRef1029'],
    jdSelfOperatedSkus: ['100800000027'],
    jdPopSkus: [],
    aliases: ['FS68', 'FS68黑色', '黑色'],
  },
  {
    productId: 'FS68',
    subModel: 'FS68银白色',
    variantType: '标准款',
    warehouseItemCodes: ['demoRef1030'],
    jdSelfOperatedSkus: ['100800000028'],
    jdPopSkus: [],
    aliases: ['FS68银白色', 'FS68白色', '银白色'],
  },
  {
    productId: 'FS68',
    subModel: 'FS68绫波零联名款',
    variantType: '联名款',
    warehouseItemCodes: ['demoRef1031'],
    jdSelfOperatedSkus: ['100800000029'],
    jdPopSkus: [],
    aliases: ['FS68绫波零', 'FS68EVA', '绫波零联名款'],
  },
  {
    productId: 'B9',
    subModel: 'B9标准款',
    variantType: '标准款',
    warehouseItemCodes: ['demoRef1032'],
    jdSelfOperatedSkus: ['100800000030'],
    jdPopSkus: [],
    aliases: ['B9', 'B9标准版'],
  },
  {
    productId: 'B9X',
    subModel: 'B9X标准款',
    variantType: '标准款',
    warehouseItemCodes: ['demoRef1033'],
    jdSelfOperatedSkus: ['100800000031'],
    jdPopSkus: [],
    aliases: ['B9X', 'B9X标准版'],
  },
  {
    productId: 'B9X',
    subModel: 'B9X绫波零联名款',
    variantType: '联名款',
    warehouseItemCodes: ['demoRef1034'],
    jdSelfOperatedSkus: ['100800000032'],
    jdPopSkus: [],
    aliases: ['B9X绫波零', 'B9X绫波零联名款', 'B9X-EVA', '绫波零联名款'],
  },
  {
    productId: 'BS3',
    subModel: 'BS3标准款',
    variantType: '标准款',
    warehouseItemCodes: ['demoRef1035'],
    jdSelfOperatedSkus: ['100800000033'],
    jdPopSkus: [],
    aliases: ['BS3', 'BS3标准版'],
  },
  {
    productId: 'BS3PRO',
    subModel: 'BS3Pro标准款',
    variantType: '标准款',
    warehouseItemCodes: ['demoRef1036'],
    jdSelfOperatedSkus: ['100800000034'],
    jdPopSkus: [],
    aliases: ['BS3PRO', 'BS3Pro', 'BS3Pro标准版'],
  },
  {
    productId: 'BS3PRO',
    subModel: 'BS3Pro绫波零联名款',
    variantType: '联名款',
    warehouseItemCodes: ['demoRef1037'],
    jdSelfOperatedSkus: ['100800000035'],
    jdPopSkus: [],
    aliases: [
      'BS3Pro绫波零',
      'BS3Pro绫波零联名款',
      'BS3 Pro-EVA',
      '绫波零联名款',
    ],
  },
];

function comparable(value: unknown) {
  return String(value ?? '')
    .normalize('NFKC')
    .trim()
    .replace(/[\s·•:：_\-]/gu, '')
    .toLocaleUpperCase();
}

/**
 * JD exports sometimes turn a numeric SKU into `100800000041.0` or
 * scientific notation.  Keep one normalizer for both registry construction
 * and uploaded rows so a display-format change cannot break an exact match.
 */
/** Marketplace IDs are excluded, not usable product aliases. */
export function isExcludedMarketplaceSku(value: unknown): boolean {
  return String(value ?? '').split(/[;；]/u).some((part) => /^102\d{10,}$/u.test(part.trim()));
}

export function normalizeJdSku(value: unknown) {
  const compact = String(value ?? '')
    .normalize('NFKC')
    .trim()
    .replace(/^['’]/u, '')
    .replace(/\s+/gu, '')
    .toLocaleUpperCase();
  if (/^\d+\.0+$/u.test(compact)) return compact.replace(/\.0+$/u, '');
  if (/^\d+(?:\.\d+)?E[+-]?\d+$/u.test(compact)) {
    const numeric = Number(compact);
    if (Number.isSafeInteger(numeric) && numeric >= 0) return String(numeric);
  }
  return compact;
}

const WAREHOUSE_ITEM_CODE_RULE = new Map(
  PRODUCT_SUBMODEL_RULES.flatMap((rule) =>
    rule.warehouseItemCodes.map((code) => [comparable(code), rule] as const),
  ),
);

const JD_SELF_OPERATED_SKU_RULE = new Map(
  PRODUCT_SUBMODEL_RULES.flatMap((rule) =>
    rule.jdSelfOperatedSkus.map((sku) => [normalizeJdSku(sku), rule] as const),
  ),
);

const JD_POP_SKU_RULE = new Map(
  PRODUCT_SUBMODEL_RULES.flatMap((rule) =>
    rule.jdPopSkus.map((sku) => [normalizeJdSku(sku), rule] as const),
  ),
);

const JD_SKU_RULE = JD_SELF_OPERATED_SKU_RULE;
const BARCODE_RULE = new Map(
  PRODUCT_SUBMODEL_RULES.flatMap((rule) =>
    (rule.barcodes ?? []).map((code) => [normalizeJdSku(code), rule] as const),
  ),
);

export const SUBMODELS_BY_PRODUCT: Record<string, string[]> =
  indexProductSubModels(PRODUCT_SUBMODEL_RULES);

export function indexProductSubModels(rules: ProductSubModelRule[]) {
  return rules.reduce<Record<string, string[]>>((result, rule) => {
    result[rule.productId] ??= [];
    result[rule.productId].push(rule.subModel);
    return result;
  }, {});
}

export function configuredSubModelRules(mappings: readonly ProductMappingDto[]) {
  const rules = new Map<string, ProductSubModelRule>();
  for (const mapping of mappings) {
    if (!mapping.enabled || !mapping.subModel) continue;
    if (isExcludedMarketplaceSku(mapping.aliasValue) || /POP/iu.test(mapping.note ?? '')) continue;
    const canonical = canonicalSubModel(mapping.productId, mapping.subModel);
    const key = JSON.stringify([mapping.productId, canonical]);
    let rule = rules.get(key);
    if (!rule) {
      rule = {
        productId: mapping.productId,
        subModel: canonical,
        variantType: mapping.isStandardVariant ? '标准款' : '联名款',
        jdSelfOperatedSkus: [], jdPopSkus: [], warehouseItemCodes: [], barcodes: [], aliases: [],
      };
      rules.set(key, rule);
    }
    const aliases = mapping.aliasValue.split(/[;；]/u).map((alias) => alias.trim()).filter(Boolean);
    if (mapping.identifierKind === 'warehouse') rule.warehouseItemCodes.push(...aliases);
    else if (mapping.identifierKind === 'barcode') rule.barcodes?.push(...aliases);
    else if (mapping.aliasType === 'sku') rule.jdSelfOperatedSkus.push(...aliases);
    else rule.aliases?.push(...aliases);
  }
  return [...rules.values()];
}

export function catalogSubModelRules(mappings: readonly ProductMappingDto[]) {
  const unique = new Map<string, ProductSubModelRule>();
  for (const rule of [...PRODUCT_SUBMODEL_RULES, ...configuredSubModelRules(mappings)]) {
    const key = JSON.stringify([rule.productId, rule.subModel]);
    const previous = unique.get(key);
    unique.set(key, previous ? { ...previous,
      aliases: [...new Set([...(previous.aliases ?? []), ...(rule.aliases ?? [])])],
      warehouseItemCodes: [...new Set([...previous.warehouseItemCodes, ...rule.warehouseItemCodes])],
      jdSelfOperatedSkus: [...new Set([...previous.jdSelfOperatedSkus, ...rule.jdSelfOperatedSkus])],
      barcodes: [...new Set([...(previous.barcodes ?? []), ...(rule.barcodes ?? [])])],
    } : rule);
  }
  return [...unique.values()];
}

export function catalogProductIds(mappings: readonly ProductMappingDto[]) {
  const order = new Map<string, number>();
  for (const { enabled, productId, displayOrder } of mappings) {
    if (enabled) order.set(productId, Math.min(order.get(productId) ?? Infinity, displayOrder));
  }
  const priority = ['GPA6', 'GPA6PRO'];
  const rank = (id: string) => priority.includes(id) ? priority.indexOf(id) : priority.length;
  return Array.from(order.keys()).sort((a, b) =>
    rank(a) - rank(b) || order.get(a)! - order.get(b)! || a.localeCompare(b, 'zh-CN'));
}

export function canonicalSubModel(productId: string, value: unknown, configured: ProductSubModelRule[] = []) {
  const raw = String(value ?? '')
    .normalize('NFKC')
    .trim();
  if (!raw) return '';
  const skuRule = findJdSubModelRule(raw, configured);
  if (skuRule?.productId === productId) return skuRule.subModel;
  const target = comparable(raw);
  const rule = [...PRODUCT_SUBMODEL_RULES, ...configured].find(
    (item) =>
      item.productId === productId &&
      [
        item.subModel,
        ...(item.aliases ?? []),
        ...item.warehouseItemCodes,
        ...item.jdSelfOperatedSkus,
        ...item.jdPopSkus,
        ...(item.barcodes ?? []),
      ].some((candidate) => comparable(candidate) === target),
  );
  return rule?.subModel ?? raw;
}

const PRODUCT_FAMILY_PATTERNS: Array<{
  productId: string;
  pattern: RegExp;
}> = [
  {
    productId: 'GPA6PRO',
    pattern: /^(?:GPA6PRO|K6PRO|八爪鱼6PRO)/u,
  },
  {
    productId: 'GPA6',
    pattern: /^(?:GPA6|K6(?!PRO)|八爪鱼6(?!PRO))/u,
  },
  {
    productId: 'F5PRO',
    pattern: /^(?:F5PRO|F5P|黑武士5PRO)/u,
  },
  {
    productId: 'F5SP',
    pattern: /^(?:F5SP(?:RO)?|黑武士5SP(?:RO)?)/u,
  },
  {
    productId: 'F5S',
    pattern: /^(?:F5S|VADER5S|黑武士5S)/u,
  },
  {
    productId: 'FP4',
    pattern: /^(?:FP4|冰原狼4)/u,
  },
  {
    productId: 'K5',
    pattern: /^(?:K5|八爪鱼5)/u,
  },
  {
    productId: 'M1',
    pattern: /^(?:M1|沙漠狐)/u,
  },
  {
    productId: 'FS68',
    pattern: /^(?:示例)?FS68/u,
  },
  {
    productId: 'B9X',
    pattern: /^(?:示例)?B9X/u,
  },
  {
    productId: 'B9',
    pattern: /^(?:示例)?B9(?!X)/u,
  },
  {
    productId: 'BS3PRO',
    pattern: /^(?:示例)?BS3PRO/u,
  },
  {
    productId: 'BS3',
    pattern: /^(?:示例)?BS3(?!PRO)/u,
  },
];

export function normalizeProductFamily(value: unknown) {
  const raw = String(value ?? '')
    .normalize('NFKC')
    .trim();
  if (!raw) return '';
  const identifier = comparable(raw);
  const identifierRule =
    WAREHOUSE_ITEM_CODE_RULE.get(identifier) ??
    JD_SKU_RULE.get(normalizeJdSku(raw)) ??
    BARCODE_RULE.get(normalizeJdSku(raw));
  if (identifierRule) return identifierRule.productId;
  return (
    PRODUCT_FAMILY_PATTERNS.find(({ pattern }) => pattern.test(identifier))
      ?.productId ?? raw.toLocaleUpperCase()
  );
}

export function normalizeProductVariant(value: unknown) {
  const raw = String(value ?? '')
    .normalize('NFKC')
    .trim();
  const productId = normalizeProductFamily(raw);
  if (!raw || !productId) {
    return { productId: '', subModel: '', matched: false };
  }
  const subModel = canonicalSubModel(productId, raw);
  return {
    productId,
    subModel,
    matched: Boolean(subModelRule(productId, subModel)),
  };
}

export function findWarehouseSubModelRule(itemCode: unknown) {
  return WAREHOUSE_ITEM_CODE_RULE.get(comparable(itemCode));
}

export function findJdSelfOperatedSubModelRule(sku: unknown) {
  return JD_SELF_OPERATED_SKU_RULE.get(normalizeJdSku(sku));
}

export function findJdPopSubModelRule(sku: unknown) {
  return JD_POP_SKU_RULE.get(normalizeJdSku(sku));
}

export function findJdSubModelRule(sku: unknown, configured: ProductSubModelRule[] = []) {
  const code = normalizeJdSku(sku);
  return JD_SKU_RULE.get(code) ?? BARCODE_RULE.get(code) ??
    configured.find((rule) => [...rule.jdSelfOperatedSkus, ...(rule.barcodes ?? [])]
      .some((identifier) => normalizeJdSku(identifier) === code));
}

export function isF5SProSourceValue(value: string) {
  return canonicalSubModel('F5SP', value) === 'F5SP';
}

/**
 * Fallback for JD rows whose SKU only has a product-level mapping.  Matching
 * is deliberately scoped to that product; words such as “龙珠” and “影之刃”
 * occur under more than one product and must never decide the SPU globally.
 */
export function findProductSubModelRuleByKeyword(
  productId: string,
  ...values: unknown[]
) {
  return findCatalogSubModelByKeyword(PRODUCT_SUBMODEL_RULES, productId, ...values);
}

export function findCatalogSubModelByKeyword(
  rules: ProductSubModelRule[],
  productId: string,
  ...values: unknown[]
) {
  const text = comparable(values.filter(Boolean).join(' '));
  if (!text) return undefined;
  return rules.filter((rule) => rule.productId === productId)
    .flatMap((rule) =>
      [rule.subModel, ...(rule.aliases ?? [])]
        .map((keyword) => comparable(keyword))
        .filter((keyword) => keyword && text.includes(keyword))
        .map((keyword) => ({ rule, keywordLength: keyword.length })),
    )
    .sort((left, right) => {
      const variantPriority =
        Number(right.rule.variantType === '联名款') -
        Number(left.rule.variantType === '联名款');
      return variantPriority || right.keywordLength - left.keywordLength;
    })[0]?.rule;
}

export function subModelRule(productId: string, subModel: unknown) {
  const canonical = canonicalSubModel(productId, subModel);
  return PRODUCT_SUBMODEL_RULES.find(
    (rule) => rule.productId === productId && rule.subModel === canonical,
  );
}

export function isCollaborationSubModel(productId: string, subModel: unknown) {
  const rule = subModelRule(productId, subModel);
  if (rule) return rule.variantType === '联名款';
  return /EVA|龙珠|明末|明日|影之刃|终末地|绝区零|绫波零/iu.test(
    String(subModel ?? ''),
  );
}
