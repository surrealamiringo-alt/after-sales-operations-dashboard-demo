export const QUALITY_PRODUCTS = [
  'F5PRO',
  'FP4',
  'F5S',
  'K5',
  'M1',
] as const;

export type QualityProduct = (typeof QUALITY_PRODUCTS)[number];

export type AfterSalesSourceId =
  | 'sheet'
  | 'cooler-b9-base'
  | 'cooler-bs3-base'
  | 'keyboard-fs68-base';

export type AfterSalesRecordDto = {
  id: string;
  /** 独立同步来源；旧快照按稳定的源行 ID 兼容识别。 */
  sourceId?: AfterSalesSourceId;
  week: string;
  month: string;
  date: string;
  afterSalesType: '退货' | '换货' | '维修';
  /** 归一化产品族，用于 F5PRO / FP4 / F5S / K5 / M1 聚合。 */
  product: string;
  /** 飞书售后源表中的原始“商品型号”。 */
  productModel: string;
  orderNo: string;
  sn: string;
  improvement?: ImprovementMatchDto;
  platform: string;
  productLine: string;
  returnCategory: string;
  returnReason: string;
  actualIssue: string;
  sku: string;
  customerReason: string;
  source: '飞书电子表格' | '飞书多维表格';
};

export type RefurbishmentRecordDto = {
  id: string;
  week: string;
  date: string;
  /** 归一化产品族，用于和售后明细按产品进行一致性分析。 */
  product: string;
  /** 翻新明细中的原始产品型号。 */
  productModel: string;
  /** 由翻新原始产品型号归一化得到的售后子型号。 */
  sku: string;
  category: string;
  issue: string;
  normalizedIssue: string;
  quantity: number;
  totalInput: number;
  totalDefects: number;
  defectRate: number | null;
  defectShare: number | null;
  note: string;
};

export type RefurbComparisonScope =
  | 'refurb-only'
  | 'shared'
  | 'after-sales-only';

export type RefurbIssueMappingDto = {
  id: string;
  product: string;
  sourceLabel: string;
  targetLabel: string;
  enabled: boolean;
  note: string;
};

export type RefurbIssueMappingUpsertRequest = {
  product: string;
  sourceLabel: string;
  /** 新版支持一个翻新标签匹配多个售后标签。 */
  targetLabels?: string[];
  /** 兼容旧版单值请求。 */
  targetLabel?: string;
  note?: string;
};

export type RefurbComparisonIssueDto = {
  key: string;
  week: string;
  product: string;
  sku: string;
  variantType: '标准款' | '联名款' | '未识别';
  issue: string;
  categories: string[];
  scope: RefurbComparisonScope;
  refurbishmentQuantity: number;
  /** 翻新源表“不良率”；未筛选 SKU 时按同周、同 SPU 汇总。 */
  refurbishmentDefectRate: number | null;
  /** 翻新源表“占不良总数比”；未筛选 SKU 时按同周、同 SPU 汇总。 */
  refurbishmentDefectShare: number | null;
  refurbishmentTotalInput: number | null;
  refurbishmentTotalDefects: number | null;
  afterSalesCases: number;
  /** 与周数据仪表盘一致的同期出库销量口径。 */
  afterSalesSales: number | null;
  /** 问题退换数量 / 同期出库销量。 */
  afterSalesRate: number | null;
  refurbishmentShare: number;
  afterSalesShare: number;
  rawDescriptions: string[];
  refurbishmentDescriptions: string[];
  issueMappingMethod: 'automatic' | 'manual' | 'unmatched' | null;
};

export type RefurbComparisonProductDto = {
  product: string;
  totalIssueTypes: number;
  refurbishmentQuantity: number;
  afterSalesCases: number;
  composition: Record<RefurbComparisonScope, { count: number; share: number }>;
};

export type RefurbComparisonDto = {
  filters: {
    availableWeeks: string[];
    availableProducts: string[];
    availableCategories: string[];
    subModelsByProduct: Record<string, string[]>;
    selectedWeeks: string[];
    selectedProducts: string[];
    selectedSku: string;
    selectedCategory: string;
    availableAfterSalesIssues: string[];
  };
  totals: {
    refurbishmentQuantity: number;
    afterSalesCases: number;
    issueTypeUnion: number;
    sharedCoverage: number;
    normalizedCoverage: number;
    unmappedIssueCount: number;
  };
  composition: Record<RefurbComparisonScope, { count: number; share: number }>;
  volumeShares: {
    refurbishment: { only: number; shared: number };
    afterSales: { only: number; shared: number };
  };
  issues: RefurbComparisonIssueDto[];
  products: RefurbComparisonProductDto[];
  mappingExamples: Array<{
    canonical: string;
    variants: string[];
  }>;
  issueMappings: RefurbIssueMappingDto[];
};

export type WeeklySalesDto = Record<string, Record<string, number | null>>;

/** week -> product -> canonical sub-model -> sales quantity */
export type WeeklySubModelSalesDto = Record<
  string,
  Record<string, Record<string, number | null>>
>;

export type SalesSourceDto = {
  platform: '全部平台' | '京东' | '抖音' | '天猫';
  source:
    | '京东销量维护'
    | '京东自营销量维护'
    | '模拟出库数据'
    | '京东销量维护 + 模拟出库数据'
    | '京东自营销量维护 + 模拟出库数据';
  status: 'available' | 'partial' | 'unavailable';
  message: string;
};

/**
 * Product-variant labels used by the editable product mapping registry.
 *
 * Keep this union aligned with the return-rate source classifier so the same
 * product mapping can drive both after-sales aggregation and the standard
 * variant return-rate scope.
 */
export type ProductMappingVariantType =
  | '标准版'
  | '颜色款'
  | '其他标准款'
  | '联名款';

/**
 * A configurable mapping from a source value (model / sub-model / SKU) to a
 * normalized dashboard product family.
 *
 * `aliasType`/`aliasValue` intentionally mirror the existing
 * `product_aliases` database table.  This lets the API layer later move the
 * registry from the quality snapshot into a relational table without
 * changing the client contract.
 */
export type ProductMappingDto = {
  id: string;
  productId: string;
  productName: string;
  aliasType: 'model' | 'subModel' | 'sku';
  aliasValue: string;
  variantType: ProductMappingVariantType;
  isStandardVariant: boolean;
  enabled: boolean;
  displayOrder: number;
  note: string;
  /** Connects a configured identifier to a catalog variant. */
  subModel?: string;
  identifierKind?: 'warehouse' | 'barcode';
};

export type CreateCatalogProductRequest = {
  productId: string;
  productName: string;
  aliases: string[];
  variants: Array<{
    subModel: string;
    variantType: '标准款' | '联名款';
    jdSkus: string[];
    materialCodes: string[];
    barcodes: string[];
  }>;
};

export type ProductMappingAliasType = ProductMappingDto['aliasType'];

export type ProductMappingUpsertRequest = {
  productId: string;
  productName: string;
  aliasType: ProductMappingAliasType;
  aliasValue: string;
  variantType: ProductMappingVariantType;
  /** When supplied, must agree with variantType; the server remains source of truth. */
  isStandardVariant?: boolean;
  enabled?: boolean;
  displayOrder?: number;
  note?: string;
};

export type ProductMappingPatchRequest = Partial<ProductMappingUpsertRequest>;

export type ProductMappingSaveRequest = {
  items: Array<ProductMappingUpsertRequest & { id?: string }>;
};

export type ProductMappingListDto = {
  items: ProductMappingDto[];
  products: string[];
};

/**
 * Defaults used when bootstrapping an older local/cloud snapshot that does
 * not yet contain the editable mapping registry.  Keep this list deliberately
 * small and explicit: users can add the rest of the source-model/SKU aliases
 * from System Management without changing the code.
 */
export const DEFAULT_PRODUCT_MAPPINGS: ProductMappingDto[] = [
  {
    id: 'mapping-model-gpa6',
    productId: 'GPA6',
    productName: 'GPA6',
    aliasType: 'model',
    aliasValue: '八爪鱼6',
    variantType: '标准版',
    isStandardVariant: true,
    enabled: true,
    displayOrder: 0,
    note: '飞书商品目录：八爪鱼6；优先展示与统计',
  },
  {
    id: 'mapping-sku-gpa6-self-operated',
    productId: 'GPA6',
    productName: 'GPA6',
    aliasType: 'sku',
    aliasValue: '100800000021',
    variantType: '标准版',
    isStandardVariant: true,
    enabled: true,
    displayOrder: 0,
    note: '京东价格总表 SKU',
  },
  {
    id: 'mapping-submodel-gpa6',
    productId: 'GPA6',
    productName: 'GPA6',
    aliasType: 'subModel',
    aliasValue: 'demoRef1008',
    variantType: '标准版',
    isStandardVariant: true,
    enabled: true,
    displayOrder: 0,
    note: '京东价格总表物料号/SPU',
  },
  {
    id: 'mapping-sku-gpa6-barcode',
    productId: 'GPA6',
    productName: 'GPA6',
    aliasType: 'sku',
    aliasValue: '6938000000022',
    variantType: '标准版',
    isStandardVariant: true,
    enabled: true,
    displayOrder: 0,
    note: '京东价格总表 69 码',
  },
  {
    id: 'mapping-model-gpa6pro',
    productId: 'GPA6PRO',
    productName: 'GPA6PRO',
    aliasType: 'model',
    aliasValue: '八爪鱼6Pro',
    variantType: '标准版',
    isStandardVariant: true,
    enabled: true,
    displayOrder: 1,
    note: '飞书商品目录：八爪鱼6Pro；优先展示与统计',
  },
  {
    id: 'mapping-sku-gpa6pro-self-operated',
    productId: 'GPA6PRO',
    productName: 'GPA6PRO',
    aliasType: 'sku',
    aliasValue: '100800000023',
    variantType: '标准版',
    isStandardVariant: true,
    enabled: true,
    displayOrder: 1,
    note: '京东价格总表 SKU',
  },
  {
    id: 'mapping-submodel-gpa6pro',
    productId: 'GPA6PRO',
    productName: 'GPA6PRO',
    aliasType: 'subModel',
    aliasValue: 'demoRef1009',
    variantType: '标准版',
    isStandardVariant: true,
    enabled: true,
    displayOrder: 1,
    note: '京东价格总表物料号/SPU',
  },
  {
    id: 'mapping-sku-gpa6pro-barcode',
    productId: 'GPA6PRO',
    productName: 'GPA6PRO',
    aliasType: 'sku',
    aliasValue: '6938000000024',
    variantType: '标准版',
    isStandardVariant: true,
    enabled: true,
    displayOrder: 1,
    note: '京东价格总表 69 码',
  },
  {
    id: 'mapping-model-f5pro',
    productId: 'F5PRO',
    productName: 'F5PRO',
    aliasType: 'model',
    aliasValue: 'F5PRO',
    variantType: '标准版',
    isStandardVariant: true,
    enabled: true,
    displayOrder: 1,
    note: '',
  },
  {
    id: 'mapping-sku-f5p',
    productId: 'F5PRO',
    productName: 'F5PRO',
    aliasType: 'sku',
    aliasValue: 'F5P',
    variantType: '标准版',
    isStandardVariant: true,
    enabled: true,
    displayOrder: 2,
    note: '',
  },
  {
    id: 'mapping-sku-f5p-dragon',
    productId: 'F5PRO',
    productName: 'F5PRO',
    aliasType: 'sku',
    aliasValue: 'F5P龙珠版',
    variantType: '联名款',
    isStandardVariant: false,
    enabled: true,
    displayOrder: 3,
    note: '联名款默认不纳入标准款问题统计',
  },
  {
    id: 'mapping-model-fp4',
    productId: 'FP4',
    productName: 'FP4',
    aliasType: 'model',
    aliasValue: 'FP4',
    variantType: '标准版',
    isStandardVariant: true,
    enabled: true,
    displayOrder: 4,
    note: '',
  },
  {
    id: 'mapping-model-black-warrior-5-pro',
    productId: 'F5PRO',
    productName: 'F5PRO',
    aliasType: 'model',
    aliasValue: '黑武士5PRO',
    variantType: '标准版',
    isStandardVariant: true,
    enabled: true,
    displayOrder: 4,
    note: '历史售后源表商品型号映射',
  },
  {
    id: 'mapping-model-ice-wolf-4',
    productId: 'FP4',
    productName: 'FP4',
    aliasType: 'model',
    aliasValue: '冰原狼4',
    variantType: '标准版',
    isStandardVariant: true,
    enabled: true,
    displayOrder: 5,
    note: '历史售后源表商品型号映射',
  },
  {
    id: 'mapping-model-f5s',
    productId: 'F5S',
    productName: 'F5S',
    aliasType: 'model',
    aliasValue: 'F5S',
    variantType: '标准版',
    isStandardVariant: true,
    enabled: true,
    displayOrder: 6,
    note: '',
  },
  {
    id: 'mapping-model-black-warrior-5s',
    productId: 'F5S',
    productName: 'F5S',
    aliasType: 'model',
    aliasValue: '黑武士5S',
    variantType: '标准版',
    isStandardVariant: true,
    enabled: true,
    displayOrder: 7,
    note: '历史售后源表商品型号映射',
  },
  {
    id: 'mapping-model-f5sp',
    productId: 'F5SP',
    productName: 'F5SPro',
    aliasType: 'model',
    aliasValue: 'F5SP',
    variantType: '标准版',
    isStandardVariant: true,
    enabled: true,
    displayOrder: 7,
    note: '黑武士5S Pro；产品目录简称',
  },
  {
    id: 'mapping-model-f5spro',
    productId: 'F5SP',
    productName: 'F5SPro',
    aliasType: 'model',
    aliasValue: 'F5SPro',
    variantType: '标准版',
    isStandardVariant: true,
    enabled: true,
    displayOrder: 7,
    note: '飞书售后汇总表商品型号',
  },
  {
    id: 'mapping-model-black-warrior-5sp',
    productId: 'F5SP',
    productName: 'F5SPro',
    aliasType: 'model',
    aliasValue: '黑武士5SP;黑武士5Spro',
    variantType: '标准版',
    isStandardVariant: true,
    enabled: true,
    displayOrder: 7,
    note: '历史售后名称；与 F5SP / F5SPro 归为同一产品',
  },
  {
    id: 'mapping-submodel-f5sp',
    productId: 'F5SP',
    productName: 'F5SPro',
    aliasType: 'subModel',
    aliasValue: 'F5SP',
    variantType: '标准版',
    isStandardVariant: true,
    enabled: true,
    displayOrder: 7,
    note: '商品子型号',
  },
  {
    id: 'mapping-submodel-f5sp-material',
    productId: 'F5SP',
    productName: 'F5SPro',
    aliasType: 'subModel',
    aliasValue: 'demoRef1010',
    variantType: '标准版',
    isStandardVariant: true,
    enabled: true,
    displayOrder: 7,
    note: '产品目录物料号',
  },
  {
    id: 'mapping-sku-f5sp',
    productId: 'F5SP',
    productName: 'F5SPro',
    aliasType: 'sku',
    aliasValue: '100800000025',
    variantType: '标准版',
    isStandardVariant: true,
    enabled: true,
    displayOrder: 7,
    note: '产品目录 SKU',
  },
  {
    id: 'mapping-sku-f5sp-barcode',
    productId: 'F5SP',
    productName: 'F5SPro',
    aliasType: 'sku',
    aliasValue: '6938000000026',
    variantType: '标准版',
    isStandardVariant: true,
    enabled: true,
    displayOrder: 7,
    note: '产品目录 69 码',
  },
  {
    id: 'mapping-model-k5',
    productId: 'K5',
    productName: 'K5',
    aliasType: 'model',
    aliasValue: 'K5',
    variantType: '标准版',
    isStandardVariant: true,
    enabled: true,
    displayOrder: 8,
    note: '',
  },
  {
    id: 'mapping-model-octopus-5',
    productId: 'K5',
    productName: 'K5',
    aliasType: 'model',
    aliasValue: '八爪鱼5',
    variantType: '标准版',
    isStandardVariant: true,
    enabled: true,
    displayOrder: 9,
    note: '历史售后源表商品型号映射',
  },
  {
    id: 'mapping-model-m1',
    productId: 'M1',
    productName: 'M1',
    aliasType: 'model',
    aliasValue: 'M1',
    variantType: '标准版',
    isStandardVariant: true,
    enabled: true,
    displayOrder: 10,
    note: '',
  },
  {
    id: 'mapping-model-desert-fox',
    productId: 'M1',
    productName: 'M1',
    aliasType: 'model',
    aliasValue: '沙漠狐',
    variantType: '标准版',
    isStandardVariant: true,
    enabled: true,
    displayOrder: 11,
    note: '历史售后源表商品型号映射',
  },
  {
    id: 'mapping-model-fs68', productId: 'FS68', productName: 'FS68', aliasType: 'model', aliasValue: 'FS68', variantType: '标准版', isStandardVariant: true, enabled: true, displayOrder: 12, note: '京东44周导出；FS68标准款产品族',
  },
  {
    id: 'mapping-sku-fs68-black', productId: 'FS68', productName: 'FS68', aliasType: 'sku', aliasValue: '100800000027', variantType: '颜色款', isStandardVariant: true, enabled: true, displayOrder: 12, note: '黑色标准款',
  },
  {
    id: 'mapping-sku-fs68-white', productId: 'FS68', productName: 'FS68', aliasType: 'sku', aliasValue: '100800000028', variantType: '颜色款', isStandardVariant: true, enabled: true, displayOrder: 12, note: '银白色标准款',
  },
  {
    id: 'mapping-sku-fs68-rei', productId: 'FS68', productName: 'FS68', aliasType: 'sku', aliasValue: '100800000029', variantType: '联名款', isStandardVariant: false, enabled: true, displayOrder: 12, note: '绫波零联名款',
  },
  {
    id: 'mapping-model-b9', productId: 'B9', productName: 'B9', aliasType: 'model', aliasValue: 'B9', variantType: '标准版', isStandardVariant: true, enabled: true, displayOrder: 13, note: 'SKU优先；与B9X共用SPU但不合并',
  },
  {
    id: 'mapping-sku-b9', productId: 'B9', productName: 'B9', aliasType: 'sku', aliasValue: '100800000030', variantType: '标准版', isStandardVariant: true, enabled: true, displayOrder: 13, note: '京东44周导出',
  },
  {
    id: 'mapping-model-b9x', productId: 'B9X', productName: 'B9X', aliasType: 'model', aliasValue: 'B9X', variantType: '标准版', isStandardVariant: true, enabled: true, displayOrder: 14, note: 'SKU优先；与B9共用SPU但不合并',
  },
  {
    id: 'mapping-sku-b9x', productId: 'B9X', productName: 'B9X', aliasType: 'sku', aliasValue: '100800000031', variantType: '标准版', isStandardVariant: true, enabled: true, displayOrder: 14, note: '京东44周导出',
  },
  {
    id: 'mapping-sku-b9x-rei', productId: 'B9X', productName: 'B9X', aliasType: 'sku', aliasValue: '100800000032', variantType: '联名款', isStandardVariant: false, enabled: true, displayOrder: 14, note: '绫波零联名款',
  },
  {
    id: 'mapping-model-bs3', productId: 'BS3', productName: 'BS3', aliasType: 'model', aliasValue: 'BS3', variantType: '标准版', isStandardVariant: true, enabled: true, displayOrder: 15, note: 'SKU优先；与BS3PRO共用SPU但不合并',
  },
  {
    id: 'mapping-sku-bs3', productId: 'BS3', productName: 'BS3', aliasType: 'sku', aliasValue: '100800000033', variantType: '标准版', isStandardVariant: true, enabled: true, displayOrder: 15, note: '京东44周导出',
  },
  {
    id: 'mapping-model-bs3pro', productId: 'BS3PRO', productName: 'BS3 Pro', aliasType: 'model', aliasValue: 'BS3Pro', variantType: '标准版', isStandardVariant: true, enabled: true, displayOrder: 16, note: 'SKU优先；与BS3共用SPU但不合并',
  },
  {
    id: 'mapping-sku-bs3pro', productId: 'BS3PRO', productName: 'BS3 Pro', aliasType: 'sku', aliasValue: '100800000034', variantType: '标准版', isStandardVariant: true, enabled: true, displayOrder: 16, note: '京东44周导出',
  },
  {
    id: 'mapping-sku-bs3pro-rei', productId: 'BS3PRO', productName: 'BS3 Pro', aliasType: 'sku', aliasValue: '100800000035', variantType: '联名款', isStandardVariant: false, enabled: true, displayOrder: 16, note: '绫波零联名款',
  },
];

export type TopIssueDto = {
  id: string;
  week: string;
  product: string;
  issue: string;
  returns: number;
  status: '新增上榜' | '长期存在' | '已解决' | '搁置' | '分析中';
  nature: '本周TOP' | '重点追踪';
  summary: string;
  improvementSn: string;
  note: string;
};

export type WeeklyImprovementReportIssueDto = Pick<
  TopIssueDto,
  | 'id'
  | 'week'
  | 'issue'
  | 'returns'
  | 'status'
  | 'nature'
  | 'summary'
  | 'improvementSn'
  | 'note'
>;

export type WeeklyImprovementProductReportDto = {
  product: string;
  issues: WeeklyImprovementReportIssueDto[];
};

export type WeeklyImprovementReportDto = {
  id: string;
  reportingWeek: string;
  generatedAt: string;
  issueCount: number;
  products: WeeklyImprovementProductReportDto[];
};

export type WeeklyImprovementRunDto = {
  reportingWeek: string;
  status: 'running' | 'succeeded' | 'failed' | 'no-input';
  attemptedAt: string;
  finishedAt?: string;
  error?: string;
};

export type WeeklyImprovementBackfillResultDto = {
  generatedCount: number;
  reports: WeeklyImprovementReportDto[];
};

export type TicketRecordDto = {
  id: string;
  bugCode: string;
  product: string;
  primaryIssue: string;
  secondaryIssue: string;
  tertiaryIssue: string;
  source: string;
  status: string;
  followUpStatus: string;
  owner: string;
  handler: string;
  detail: string;
  followUpRecord: string;
  createdAt: string;
  closedAt: string | null;
  closeDays: number | null;
  detailUrl: string;
};

export type TicketEfficiencyTrendDto = {
  week: string;
  newCount: number;
  closedCount: number | null;
  openCount: number | null;
  avgCloseDays: number | null;
  medianCloseDays: number | null;
};

export type TicketEfficiencyOverviewDto = {
  week: string;
  weekStart: string;
  weekEnd: string;
  newCount: number;
  closedCount: number | null;
  netChange: number | null;
  openCount: number;
  /** 全部工单中已有关闭时间的比例。 */
  overallCloseRate: number | null;
  /** 本周关闭量 / 本周新增量；没有新增时为空。 */
  closeRate: number | null;
  avgCloseDays: number | null;
  medianCloseDays: number | null;
  p90CloseDays: number | null;
  within7dCloseRate: number | null;
  avgOpenDays: number | null;
  over7dOpenCount: number;
  over14dOpenCount: number;
  over30dOpenCount: number;
  statusConflictCount: number;
  generatedAt: string;
};

export type TicketProductEfficiencyDto = {
  rank: number | null;
  product: string;
  newCount: number;
  closedCount: number | null;
  openCount: number;
  closeRate: number | null;
  avgCloseDays: number | null;
  medianCloseDays: number | null;
  within7dCloseRate: number | null;
  avgOpenDays: number | null;
  over14dOpenCount: number;
  efficiencyScore: number | null;
};

export type TicketEfficiencyDashboardDto = {
  overview: TicketEfficiencyOverviewDto;
  trend: TicketEfficiencyTrendDto[];
  productRanking: TicketProductEfficiencyDto[];
  products: string[];
  source: {
    name: string;
    url: string;
    records: number;
    latestCreatedAt: string | null;
    latestClosedAt: string | null;
    refreshedAt: string;
    closeTimeAvailable?: boolean;
    skippedRecords?: number;
    unclassifiedStatusRecords?: number;
    resolvedStatusRecords?: number;
    note?: string;
  };
};

export type TicketEfficiencyPublishRequest = {
  chatId: string;
  imageDataUrl: string;
  week: string;
};

export type TicketEfficiencyPublishResult = {
  messageId: string;
};

export type SourceConfigDto = {
  id: 'sheet' | 'base' | string;
  name: string;
  type: string;
  records: number;
  lastSync: string;
  status: '正常' | '同步中' | '异常';
  lastAttemptAt?: string | null;
  lastSuccessAt?: string | null;
  latestBusinessDate?: string | null;
  syncOutcome?: 'succeeded' | 'partial' | 'failed' | 'unknown';
  expectedFrequency?: string;
  freshness?: 'current' | 'stale' | 'unknown';
  freshnessMessage?: string;
  lastErrorSummary?: string | null;
};

export type SyncJobDto = {
  id: string;
  sourceId: string;
  sourceName: string;
  status: 'running' | 'succeeded' | 'failed';
  /** True only after the source was read and the recorded counts were verified. */
  countsVerified?: boolean;
  totalCount: number;
  insertedCount: number;
  updatedCount: number;
  /** Row-level failures; a source request failure does not make stored rows invalid. */
  failedCount: number;
  /** Source rows omitted because required fields are missing; valid rows were synced. */
  skippedCount?: number;
  startedAt: string;
  finishedAt?: string;
  errorSummary?: string;
};

export type QualityBootstrapDto = {
  sales: WeeklySalesDto;
  issues: TopIssueDto[];
  /** Editable product/model/SKU mapping registry used by the dashboard. */
  productMappings: ProductMappingDto[];
  /** Editable aliases used to align refurbishment labels with after-sales labels. */
  issueMappings: RefurbIssueMappingDto[];
  sources: SourceConfigDto[];
  syncJobs: SyncJobDto[];
  storageMode: 'local-file' | 'database';
};

export type AfterSalesPageDto = {
  items: AfterSalesRecordDto[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
  stats: {
    returns: number;
    qualityReturnExchanges: number;
  };
};

export type PostImprovementReturnsDto = {
  product: string;
  issue: string;
  cutoffWeek: string;
  latestWeek: string | null;
  totalReturns: number;
  afterBatchReturns: number;
  earlierBatchReturns: number;
  unknownBatchReturns: number;
  weeklyCounts: Array<{ week: string; count: number }>;
  items: AfterSalesRecordDto[];
  page: number;
  pageSize: number;
  totalPages: number;
};

export type SampleShipmentAttachmentDto = {
  fileToken: string;
  name: string;
  size: number;
};

export type SampleShipmentRecordDto = {
  id: string;
  product: string;
  issueType: string;
  quantity: number;
  trackingNo: string;
  sender: string;
  recipient: string;
  analysisProgress: string;
  updatedAt: string;
  attachments: SampleShipmentAttachmentDto[];
  source: '飞书多维表格';
};

export type SampleShipmentPageDto = {
  items: SampleShipmentRecordDto[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
  stats: {
    totalQuantity: number;
    withAnalysis: number;
    withAttachment: number;
  };
};

export type SampleShipmentFilterOptionsDto = {
  products: string[];
  issueTypes: string[];
  senders: string[];
  recipients: string[];
  dateRange: {
    min: string;
    max: string;
  };
};

export type QualityFilterOptionsDto = {
  weeks: string[];
  products: string[];
  productModels: string[];
  skus: string[];
  /** 商品型号（产品族）到商品子型号的级联选项。 */
  subModelsByProduct: Record<string, string[]>;
  afterSalesTypes: string[];
  platforms: string[];
  returnCategories: string[];
  returnReasons: string[];
  dateRange: {
    min: string;
    max: string;
  };
};

export type WeeklySalesSaveRequest = {
  items: Array<{
    productId: string;
    salesQuantity: number | null;
    selfOperatedQuantity?: number | null;
    selfOperatedBySubModel?: Record<string, number>;
    popQuantity?: number | null;
    popBySubModel?: Record<string, number>;
    note?: string;
  }>;
};

export type WeeklySalesPreviewItem = {
  productId: string;
  salesQuantity: number | null;
  selfOperatedQuantity: number | null;
  selfOperatedBySubModel?: Record<string, number>;
  popQuantity: number | null;
  popBySubModel?: Record<string, number>;
  subModelSales?: Array<{
    subModel: string;
    variantType: '标准款' | '联名款';
    jdSelfOperated: number | null;
    jdPop: number | null;
    tmall: number | null;
    douyin: number | null;
    total: number | null;
  }>;
  qualityReturnExchanges: number;
  qualityReturnExchangeRate: number | null;
  highFrequency: boolean;
  revision: number;
};

export type WeeklyDashboardDto = {
  week: string;
  weeks: string[];
  previousWeeks: string[];
  salesSource: SalesSourceDto;
  totals: {
    feedbacks: number;
    returns: number;
    exchanges: number;
    qualityReturnExchanges: number;
    softwareReturnExchanges: number;
    sales: number | null;
    qualityReturnExchangeRate: number | null;
  };
  previous: {
    feedbacks: number;
    returns: number;
    exchanges: number;
    qualityReturnExchanges: number;
    softwareReturnExchanges: number;
    sales: number | null;
    qualityReturnExchangeRate: number | null;
  };
  products: WeeklySalesPreviewItem[];
  distributions: Array<{
    product: string;
    total: number;
    items: Array<{ name: string; value: number }>;
  }>;
  qualityIssues: Array<{ name: string; value: number }>;
  softwareIssues: Array<{ name: string; value: number }>;
};

export type ReturnHierarchyNodeDto = {
  name: string;
  count: number;
  /** 当前节点数量 ÷ 上一级节点数量；一级节点以筛选结果总数为分母。 */
  share: number;
  /** 当前节点数量 ÷ 当前筛选范围内同期销量。 */
  issueRate: number | null;
};

export type ReturnHierarchyReasonDto = ReturnHierarchyNodeDto & {
  actualIssues: ReturnHierarchyNodeDto[];
};

export type ReturnHierarchyCategoryDto = ReturnHierarchyNodeDto & {
  reasons: ReturnHierarchyReasonDto[];
};

export type ReturnHierarchyAnalysisDto = {
  scope: {
    weeks: string[];
    products: string[];
    platforms: string[];
    afterSalesTypes: string[];
  };
  salesSource: {
    label: string;
    status: 'available' | 'partial' | 'unavailable';
    message: string;
  };
  summary: {
    recordCount: number;
    sales: number | null;
    issueRate: number | null;
    productCount: number;
    weekCount: number;
  };
  categories: ReturnHierarchyCategoryDto[];
};

export type MonthlyDashboardDto = {
  month: string;
  previousMonth: string;
  availableMonths: string[];
  selectedSku?: string;
  activeProducts?: string[];
  trackingNote?: string;
  salesSource: SalesSourceDto;
  totals: {
    qualityReturnExchanges: number;
    sales: number | null;
    qualityReturnExchangeRate: number | null;
  };
  previous: {
    qualityReturnExchanges: number;
    sales: number | null;
    qualityReturnExchangeRate: number | null;
  };
  trend: Array<{
    month: string;
    qualityReturnExchanges: number;
    sales: number | null;
    qualityReturnExchangeRate: number | null;
  }>;
  products: Array<{
    product: string;
    qualityReturnExchanges: number;
    distribution: Array<{ name: string; value: number }>;
  }>;
  qualityIssues: Array<{ name: string; value: number }>;
  softwareIssues: Array<{ name: string; value: number }>;
};

export type ProductAnalysisDto = {
  product: string;
  week: string;
  previousWeek: string;
  salesSource: SalesSourceDto;
  scope: {
    mode: 'week' | 'month';
    weeks: string[];
    month: string | null;
    platform: string | null;
  };
  totals: {
    feedbacks: number;
    returns: number;
    qualityReturnExchanges: number;
    softwareReturnExchanges: number;
    issueReturnExchanges: number;
    sales: number | null;
    qualityReturnExchangeRate: number | null;
    issueReturnExchangeRate: number | null;
  };
  previous: {
    feedbacks: number;
    returns: number;
    qualityReturnExchanges: number;
    softwareReturnExchanges: number;
    issueReturnExchanges: number;
    sales: number | null;
    qualityReturnExchangeRate: number | null;
    issueReturnExchangeRate: number | null;
  };
  issueNames: string[];
  defaultIssueNames: string[];
  problemTrend: Array<{
    week: string;
    [issueName: string]: string | number;
  }>;
  salesByWeek: Record<string, number | null>;
  returnDistribution: Array<{ name: string; value: number }>;
  returnTrend: Array<{
    week: string;
    quality: number;
    software: number;
    other: number;
  }>;
  issues: TopIssueDto[];
};

export type ProductIssueProgressRequest = {
  week: string;
  product: string;
  issue: string;
  summary: string;
};

export type TopIssueTrendDto = {
  anchorWeeks: string[];
  trendWeeks: string[];
  salesSource: SalesSourceDto;
  products: Array<{
    product: string;
    items: Array<{
      issue: string;
      total: number;
      values: Array<{
        week: string;
        count: number;
        sales: number | null;
        rate: number | null;
      }>;
    }>;
  }>;
};

export type ReturnRateRecordDto = {
  id: string;
  date: string;
  week: string;
  spu: string;
  sku: string;
  returnRate: number;
  threshold: number | null;
  isStandardVariant: boolean;
  variantType: ProductMappingVariantType;
};

export type ReturnRateTrendDto = {
  availableProducts: string[];
  availableWeeks: string[];
  selectedProducts: string[];
  includedVariants: string[];
  excludedVariants: string[];
  series: Array<{
    product: string;
    latestRate: number | null;
    threshold: number | null;
    overThresholdWeeks: number;
    points: Array<{
      week: string;
      rate: number | null;
      threshold: number | null;
      skuCount: number;
      skus: string[];
      excludedSkus: string[];
    }>;
  }>;
};

export const RETURN_RATE_CUTOVER_WEEK = '2026-W43';
export const RETURN_RATE_DEFAULT_THRESHOLD = 0.025;

export type ReturnRatePeriodDays = 7 | 30;
export type ReturnRateDimension = 'spu' | 'sku';

export type ReturnRateImportRowInput = {
  skuCode: string;
  spuCode: string;
  productName: string;
  returnRate: number;
  returnOrders: number | null;
  topReason: string;
  industryLevel: string;
};

export type ReturnRateImportRequest = {
  week: string;
  periodDays: ReturnRatePeriodDays;
  fileName: string;
  rows: ReturnRateImportRowInput[];
};

/**
 * Uploaded return-rate facts are intentionally stored separately from the
 * legacy Base snapshot. A Base resync may replace ReturnRateRecordDto rows,
 * but it must never remove a weekly upload or older history.
 */
export type ReturnRateUploadRecordDto = {
  id: string;
  week: string;
  periodDays: ReturnRatePeriodDays;
  skuCode: string;
  spuCode: string;
  product: string;
  subModel: string;
  variantType: ProductMappingVariantType;
  productName: string;
  returnRate: number;
  returnOrders: number | null;
  topReason: string;
  industryLevel: string;
  fileName: string;
  importedAt: string;
};

export type ReturnRateImportResultDto = {
  week: string;
  periodDays: ReturnRatePeriodDays;
  fileName: string;
  totalRows: number;
  importedRows: number;
  replacedRows: number;
  unmappedSkuCodes: string[];
  importedAt: string;
};

export type ReturnRateSnapshotRowDto = {
  key: string;
  label: string;
  product: string;
  subModel: string;
  skuCode: string;
  spuCode: string;
  returnRate: number;
  threshold: number;
  skuCount: number;
  returnOrders: number | null;
  topReason: string;
  industryLevel: string;
  sourceSkuCodes: string[];
};

export type ReturnRateTrendPointV2Dto = {
  week: string;
  standardRate: number | null;
  collaborationRate: number | null;
  standardSkuCount: number;
  collaborationSkuCount: number;
};

export type ReturnRateCollaborationVariantDto = {
  subModel: string;
  label: string;
  points: Array<{
    week: string;
    returnRate: number | null;
    skuCount: number;
  }>;
};

export type ReturnRateTrendSeriesV2Dto = {
  key: string;
  /** Canonical product id used by filters; never a raw JD SKU/SPU code. */
  product: string;
  /** Business-facing product model or named sub-model shown in the chart. */
  label: string;
  subModel: string;
  threshold: number;
  hasStandardData: boolean;
  hasCollaborationData: boolean;
  points: ReturnRateTrendPointV2Dto[];
  /** Individually selectable collaboration models; never merged in the UI. */
  collaborationVariants: ReturnRateCollaborationVariantDto[];
  /** Independent original SKU values; never average or weight different SKUs. */
  variants?: ReturnRateIndependentVariantDto[];
  trackingStopped?: boolean;
};

export type ReturnRateIndependentVariantDto = {
  key: string;
  label: string;
  subModel: string;
  skuCode: string;
  variantType: ProductMappingVariantType;
  source: 'upload' | 'legacy';
  points: Array<{ week: string; returnRate: number | null }>;
};

export type ReturnRateSnapshotDto = {
  cutoverWeek: string;
  filters: {
    availableWeeks: string[];
    availableProducts: string[];
    subModelsByProduct: Record<string, string[]>;
    selectedWeek: string;
    selectedPeriodDays: ReturnRatePeriodDays;
    selectedDimension: ReturnRateDimension;
    selectedProduct: string;
    selectedSubModel: string;
  };
  imports: Array<{
    week: string;
    periodDays: ReturnRatePeriodDays;
    fileName: string;
    importedAt: string;
    records: number;
  }>;
  totals: {
    rows: number;
    products: number;
    spus: number;
    skus: number;
    overThreshold: number;
  };
  rows: ReturnRateSnapshotRowDto[];
  /**
   * Cross-week curves for the selected period/dimension. For the 30-day SPU
   * view, standard-edition points through W42 are bridged from the immutable
   * legacy snapshot; uploaded facts are used from W43 onward.
   */
  series: ReturnRateTrendSeriesV2Dto[];
};

export type SnRiskLevel = '高危' | '关注' | '观察';

export type SnRiskAnalysisDto = {
  selectedWeeks: string[];
  availableWeeks: string[];
  selectedProducts: string[];
  scope: {
    returnCategories: string[];
    afterSalesTypes: string[];
    batchRule: string;
    concentrationRule: string;
  };
  totals: {
    products: number;
    productionBatches: number;
    records: number;
    uniqueSns: number;
    highRiskGroups: number;
    unparsedSns: number;
  };
  products: Array<{
    product: string;
    records: number;
    uniqueSns: number;
    productionBatches: number;
    highRiskGroups: number;
    batches: Array<{
      productionBatch: string;
      snPrefixes: string[];
      records: number;
      uniqueSns: number;
      batchShare: number;
      riskLevel: SnRiskLevel;
      topIssueConcentration: number;
      primaryIssue: {
        issue: string;
        count: number;
        concentration: number;
      } | null;
      issues: Array<{
        issue: string;
        category: string;
        count: number;
        uniqueSns: number;
        concentration: number;
        shareOfBatch: number;
        representativeSns: string[];
      }>;
    }>;
  }>;
};

export interface ImprovementScopeDto {
  product: string;
  sku: string;
  startSn: string;
  endSn: string;
}
export interface ImprovementHistoryInput {
  kind: string;
  action: string;
  issues: string[];
  scopes: ImprovementScopeDto[];
  mode: 'sn' | 'week' | 'range';
  enabled: boolean;
  note: string;
}
export interface ImprovementHistoryRevision {
  revision: number;
  value: ImprovementHistoryInput;
  savedAt: string;
  savedBy: string;
  reason: string;
}
export interface ImprovementHistoryDto extends ImprovementHistoryInput {
  id: string;
  revision: number;
  createdAt: string;
  updatedAt: string;
  updatedBy: string;
  history: ImprovementHistoryRevision[];
}
export interface ImprovementHistorySaveRequest extends ImprovementHistoryInput {
  expectedRevision?: number;
  reason?: string;
}
export interface ImprovementHistoryOptionsDto {
  products: string[];
  skus: Array<{ product: string; sku: string }>;
  issueOptions: Array<{ product: string; sku: string; issues: string[] }>;
}
export interface ImprovementMatchDto {
  historyId: string;
  action: string;
  startSn: string;
  productionWeek: string;
  round: number;
  latest: boolean;
}
