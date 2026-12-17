import type { AfterSalesRecord, WeeklySales } from '../lib/quality-metrics';

export const PRODUCTS = ['F5PRO', 'FP4', 'F5S', 'K5', 'M1'] as const;
export const WEEKS = ['2026-W27', '2026-W28', '2026-W29', '2026-W30', '2026-W31'] as const;

export const weeklySalesSeed: WeeklySales = {
  '2026-W27': { F5PRO: 1420, FP4: 1160, F5S: 820, K5: 980, M1: 610 },
  '2026-W28': { F5PRO: 1510, FP4: 1200, F5S: 790, K5: 1010, M1: 640 },
  '2026-W29': { F5PRO: 1480, FP4: 1280, F5S: 850, K5: 960, M1: 680 },
  '2026-W30': { F5PRO: 1590, FP4: 1340, F5S: 880, K5: 1040, M1: 700 },
  '2026-W31': { F5PRO: null, FP4: null, F5S: null, K5: null, M1: null },
};

const productIssues: Record<string, string[]> = {
  F5PRO: ['摇杆偏移', '无法正常开机', '阻尼调节环松动', 'LTRT异响', 'ABXY键手感问题'],
  FP4: ['摇杆异响', '十字键断触', '无线连接不上', '摇杆阻尼不一致', 'L3R3键卡键'],
  F5S: ['外观瑕疵', '摇杆偏移', '接收器断连', 'ABXY键断触', '充不进电'],
  K5: ['十字键异响', '摇杆偏移', 'LBRB异响', '无法正常开机', '按键失灵'],
  M1: ['蓝牙连接不上', '摇杆卡涩', '握把震动异响', '按键失灵', '外壳问题'],
};

const categories = ['质量', '软件', '七天无理由', '客因', '设计'];
const platforms = ['京东', '抖音', '天猫'];

function mulberry32(seed: number) {
  return function random() {
    let t = (seed += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function buildMockRecords(): AfterSalesRecord[] {
  const random = mulberry32(20260804);
  const records: AfterSalesRecord[] = [];
  let id = 1;

  WEEKS.forEach((week, weekIndex) => {
    PRODUCTS.forEach((product, productIndex) => {
      const count = 24 + productIndex * 4 + weekIndex * 3;
      for (let i = 0; i < count; i += 1) {
        const category = categories[Math.floor(random() * categories.length)];
        const issueList = productIssues[product];
        const issue = issueList[Math.floor(random() * issueList.length)];
        const afterSalesType = random() > 0.12 ? '退货' : '换货';
        const day = 1 + ((weekIndex * 7 + i) % 31);
        records.push({
          id: `AS-${String(id).padStart(6, '0')}`,
          week,
          month: weekIndex < 1 ? '2026-07' : '2026-08',
          date: `2026-${weekIndex < 1 ? '07' : '08'}-${String(day).padStart(2, '0')}`,
          afterSalesType,
          product,
          productModel: product === 'F5PRO' ? '黑武士5Pro' : product === 'FP4' ? '冰原狼4' : product === 'F5S' ? '黑武士5S' : product === 'K5' ? '八爪鱼5' : '沙漠狐',
          orderNo: `${3358000000000020 + id}`,
          sn: random() > 0.16 ? `NL${product.slice(0, 2)}26${String(id).padStart(6, '0')}` : '',
          platform: platforms[Math.floor(random() * platforms.length)],
          productLine: '手柄线',
          returnCategory: category,
          returnReason: category === '质量' ? issue.split('偏移')[0] || issue : category,
          actualIssue: category === '质量' || category === '软件' ? issue : category === '七天无理由' ? '静默' : '主观/体验',
          sku: product === 'F5PRO' && random() > 0.72 ? 'F5P龙珠版' : product === 'F5PRO' ? 'F5P' : product,
          customerReason: `${issue}，影响正常使用，希望尽快处理`,
          source: '飞书电子表格',
        });
        id += 1;
      }
    });
  });

  return records;
}

export const mockRecords = buildMockRecords();

export type TopIssue = {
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

export const topIssuesSeed: TopIssue[] = PRODUCTS.flatMap((product, productIndex) =>
  productIssues[product].slice(0, 3).map((issue, issueIndex) => ({
    id: `ISSUE-${product}-${issueIndex}`,
    week: '2026-W31',
    product,
    issue,
    returns: 8 + productIndex * 2 + issueIndex * 3,
    status: issueIndex === 0 ? '新增上榜' : issueIndex === 1 ? '分析中' : '长期存在',
    nature: issueIndex < 2 ? '本周TOP' : '重点追踪',
    summary: issueIndex === 0 ? '本周退货集中上升，已安排样机复测。' : '持续跟踪平台反馈与生产批次。',
    improvementSn: issueIndex === 1 ? `IMP-${product}-2608` : '',
    note: '',
  })),
);

export const sourceConfigs = [
  {
    id: 'sheet',
    name: '2026数据汇总表格 · 全平台数据明细',
    type: '飞书电子表格',
    records: 71073,
    lastSync: '2026-08-04 14:49',
    status: '正常',
  },
  {
    id: 'base',
    name: '售后周会仪表盘 · ① 售后周会',
    type: '飞书多维表格',
    records: 86,
    lastSync: '2026-08-04 14:50',
    status: '正常',
  },
];
