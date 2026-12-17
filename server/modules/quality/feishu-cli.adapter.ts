import { Injectable, Logger } from '@nestjs/common';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { promises as fs } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import type {
  AfterSalesRecordDto,
  ReturnRateRecordDto,
  SampleShipmentAttachmentDto,
  SampleShipmentRecordDto,
  TopIssueDto,
  WeeklySalesDto,
} from '@shared/api.interface';
import {
  canonicalSubModel,
  normalizeProductFamily,
  SUBMODELS_BY_PRODUCT,
} from '@shared/product-submodels';

const execFileAsync = promisify(execFile);

const SHEET_URL =
  '#demo';
const SHEET_ID = 'demoResource';
const BASE_TOKEN = 'demoResource';
const TOP_ISSUE_TABLE_ID = 'demoResource';
const SAMPLE_SHIPMENT_TABLE_ID = 'demoResource';
const SAMPLE_SHIPMENT_VIEW_ID = 'demoResource';
const RETURN_RATE_BASE_TOKEN = 'demoResource';
const RETURN_RATE_TABLE_ID = 'demoResource';
const RETURN_RATE_VIEW_ID = 'demoResource';

type CliEnvelope<T> = {
  ok: boolean;
  data: T;
  error?: { message?: string; hint?: string };
};

type SheetCsvData = {
  annotated_csv: string;
  revision: number;
  current_region: string;
  has_more: boolean;
};

type SheetWorkbookData = {
  sheets: Array<{
    sheet_id: string;
    row_count: number;
  }>;
};

type BaseRecordPage = {
  data: unknown[][];
  fields: string[];
  record_id_list: string[];
  has_more: boolean;
};

type RecordShareLinkEnvelope = {
  record_share_links: Record<string, string>;
};

type AttachmentDownloadEnvelope = {
  downloaded: Array<{
    content_type?: string;
    name?: string;
    saved_path: string;
  }>;
};

type ParsedCsvRow = {
  rowNumber: number;
  values: string[];
};

function firstValue(value: unknown): string {
  if (Array.isArray(value)) return value.length ? String(value[0] ?? '') : '';
  return value == null ? '' : String(value);
}

function userNames(value: unknown): string {
  if (!Array.isArray(value)) return firstValue(value);
  return value
    .map((item) => {
      if (item && typeof item === 'object' && 'name' in item) {
        return String((item as { name?: unknown }).name ?? '').trim();
      }
      return String(item ?? '').trim();
    })
    .filter(Boolean)
    .join('、');
}

function sampleShipmentAttachments(
  value: unknown,
): SampleShipmentAttachmentDto[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => {
      if (!item || typeof item !== 'object') return null;
      const attachment = item as Record<string, unknown>;
      const fileToken = String(attachment.file_token ?? '').trim();
      const name = String(attachment.name ?? '').trim();
      const size = Number(attachment.size ?? 0);
      if (!fileToken && !name) return null;
      return {
        fileToken,
        name,
        size: Number.isFinite(size) ? size : 0,
      };
    })
    .filter((item): item is SampleShipmentAttachmentDto => item != null);
}

export function normalizeProduct(model: string, sku = '') {
  const normalizedModel = normalizeProductFamily(model);
  if (SUBMODELS_BY_PRODUCT[normalizedModel]) return normalizedModel;
  const normalizedSku = normalizeProductFamily(sku);
  return SUBMODELS_BY_PRODUCT[normalizedSku] ? normalizedSku : normalizedModel;
}

const COLOR_VARIANTS = new Set([
  '黑',
  '白',
  '灰',
  '蓝',
  '粉',
  '红',
  '绿',
  '黄',
  '紫',
  '橙',
  '银',
  '金',
]);
const COLLABORATION_PATTERN =
  /EVA|龙珠|明末|明日|影之刃|终末地|绝区零|绫波零/i;

export function classifyReturnRateVariant(
  sku: string,
): Pick<ReturnRateRecordDto, 'isStandardVariant' | 'variantType'> {
  const normalized = sku.trim();
  if (COLLABORATION_PATTERN.test(normalized)) {
    return { isStandardVariant: false, variantType: '联名款' };
  }
  if (/^标准(?:版|款)?$/i.test(normalized)) {
    return { isStandardVariant: true, variantType: '标准版' };
  }
  if (
    COLOR_VARIANTS.has(normalized) ||
    /^(黑色|白色|灰色|蓝色|粉色|红色|绿色|黄色|紫色|橙色)$/.test(normalized)
  ) {
    return { isStandardVariant: true, variantType: '颜色款' };
  }
  return { isStandardVariant: true, variantType: '其他标准款' };
}

export function parseDate(value: string) {
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (/^\d{13}$/.test(trimmed)) {
    const timestampDate = new Date(Number(trimmed));
    return Number.isNaN(timestampDate.getTime()) ? null : timestampDate;
  }
  const parts = trimmed.match(
    /^(\d{4})[/-](\d{1,2})[/-](\d{1,2})(?:[ T](\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?$/,
  );
  if (parts) {
    const [, year, month, day, hour = '0', minute = '0', second = '0'] = parts;
    const normalized = `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}T${hour.padStart(2, '0')}:${minute.padStart(2, '0')}:${second.padStart(2, '0')}+08:00`;
    const date = new Date(normalized);
    return Number.isNaN(date.getTime()) ? null : date;
  }
  const date = new Date(trimmed);
  return Number.isNaN(date.getTime()) ? null : date;
}

function shanghaiDateParts(date: Date) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const read = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((part) => part.type === type)?.value ?? 0);
  return {
    year: read('year'),
    month: read('month'),
    day: read('day'),
  };
}

export function formatShanghaiDate(date: Date) {
  const { year, month, day } = shanghaiDateParts(date);
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export function mondayWeekNumber(date: Date) {
  const { year, month, day } = shanghaiDateParts(date);
  const currentDate = Date.UTC(year, month - 1, day);
  const yearStart = Date.UTC(year, 0, 1);
  const dayOfYear = Math.floor((currentDate - yearStart) / 86400000) + 1;
  const mondayOffset = (new Date(yearStart).getUTCDay() + 6) % 7;
  const week = Math.floor((dayOfYear + mondayOffset - 1) / 7) + 1;
  return {
    yearWeek: `${year}-W${String(week).padStart(2, '0')}`,
    yearMonth: `${year}-${String(month).padStart(2, '0')}`,
  };
}

function parseAnnotatedCsv(input: string): ParsedCsvRow[] {
  const records: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;

  for (let index = 0; index < input.length; index += 1) {
    const character = input[index];
    if (quoted) {
      if (character === '"' && input[index + 1] === '"') {
        field += '"';
        index += 1;
      } else if (character === '"') {
        quoted = false;
      } else {
        field += character;
      }
      continue;
    }
    if (character === '"') {
      quoted = true;
    } else if (character === ',') {
      row.push(field);
      field = '';
    } else if (character === '\n') {
      row.push(field.replace(/\r$/, ''));
      records.push(row);
      row = [];
      field = '';
    } else {
      field += character;
    }
  }
  if (field || row.length) {
    row.push(field.replace(/\r$/, ''));
    records.push(row);
  }

  return records
    .map((values) => {
      const match = values[0]?.match(/^\[row=(\d+)\]\s?(.*)$/s);
      if (!match) return null;
      return {
        rowNumber: Number(match[1]),
        values: [match[2], ...values.slice(1)],
      };
    })
    .filter((item): item is ParsedCsvRow => item != null);
}

@Injectable()
export class FeishuCliAdapter {
  private readonly logger = new Logger(FeishuCliAdapter.name);

  isAvailable() {
    return (
      process.env.MIAODA_STANDALONE === '1' &&
      process.env.DEMO_ENABLE_EXTERNAL_SYNC === 'yes'
    );
  }

  async readAfterSalesRecords(): Promise<{
    records: AfterSalesRecordDto[];
    revision: string;
    totalRows: number;
    skipped: number;
    latestWeek?: string;
    syncedWeeks?: string[];
  }> {
    const workbook = await this.run<SheetWorkbookData>([
      'sheets',
      '+workbook-info',
      '--url',
      SHEET_URL,
      '--as',
      'user',
    ]);
    const sheet = workbook.data.sheets.find(
      (item) => item.sheet_id === SHEET_ID,
    );
    if (!sheet) {
      throw new Error(`飞书电子表格中未找到工作表：${SHEET_ID}`);
    }
    const lastRow = Math.max(1, sheet.row_count);
    const envelope = await this.run<SheetCsvData>([
      'sheets',
      '+csv-get',
      '--url',
      SHEET_URL,
      '--sheet-id',
      SHEET_ID,
      '--range',
      `A1:N${lastRow}`,
      '--max-chars',
      '100000000',
      '--as',
      'user',
    ]);
    if (envelope.data.has_more) {
      throw new Error('飞书电子表格返回被截断，请提高同步读取上限');
    }
    const rows = parseAnnotatedCsv(envelope.data.annotated_csv);
    const header = rows.find((row) => row.rowNumber === 1)?.values ?? [];
    const fieldIndex = new Map(header.map((name, index) => [name, index]));
    const requiredFields = ['时间', '售后类型', '商品型号'];
    const missingFields = requiredFields.filter(
      (name) => !fieldIndex.has(name),
    );
    if (!fieldIndex.has('订单号') && !fieldIndex.has('原始单号')) {
      missingFields.push('订单号/原始单号');
    }
    if (missingFields.length) {
      throw new Error(`飞书电子表格缺少必要字段：${missingFields.join('、')}`);
    }
    const read = (values: string[], name: string) =>
      values[fieldIndex.get(name) ?? -1]?.trim() ?? '';
    const readAny = (values: string[], names: string[]) => {
      for (const name of names) {
        const value = read(values, name);
        if (value) return value;
      }
      return '';
    };

    const records: AfterSalesRecordDto[] = [];
    let skipped = 0;
    for (const row of rows) {
      if (row.rowNumber === 1) continue;
      const dateText = read(row.values, '时间');
      const occurredAt = parseDate(dateText);
      if (!occurredAt) {
        skipped += 1;
        continue;
      }
      const { yearWeek, yearMonth } = mondayWeekNumber(occurredAt);
      const model = read(row.values, '商品型号');
      const rawSku = readAny(row.values, ['商品子型号', 'SKU']);
      const product = normalizeProduct(model, rawSku);
      const sku = canonicalSubModel(product, rawSku);
      records.push({
        id: `sheet-${SHEET_ID}-${row.rowNumber}`,
        sourceId: 'sheet',
        week: yearWeek,
        month: yearMonth,
        date: formatShanghaiDate(occurredAt),
        afterSalesType: (read(row.values, '售后类型') ||
          '退货') as AfterSalesRecordDto['afterSalesType'],
        product,
        productModel: model,
        orderNo: readAny(row.values, ['订单号', '原始单号']),
        sn: read(row.values, 'SN码'),
        platform: readAny(row.values, ['渠道', '平台']),
        productLine: read(row.values, '产品线（客服）'),
        returnCategory: read(row.values, '退货类型（客服）'),
        returnReason: read(row.values, '退货原因'),
        actualIssue: readAny(row.values, ['实际备注', '用户备注', '退货原因']),
        sku,
        customerReason: read(row.values, '客户退因'),
        source: '飞书电子表格',
      });
    }
    if (!records.length && skipped > 0) {
      throw new Error(
        `飞书电子表格有 ${skipped} 行日期无法解析，未生成任何有效记录`,
      );
    }
    return {
      records,
      revision: String(envelope.data.revision),
      totalRows: Math.max(0, rows.length - 1),
      skipped,
    };
  }

  async readTopIssues() {
    const issues: TopIssueDto[] = [];
    const salesCandidates = new Map<string, Set<number>>();
    let offset = 0;
    let hasMore = true;

    while (hasMore) {
      const envelope = await this.run<BaseRecordPage>([
        'base',
        '+record-list',
        '--base-token',
        BASE_TOKEN,
        '--table-id',
        TOP_ISSUE_TABLE_ID,
        '--limit',
        '200',
        '--offset',
        String(offset),
        '--format',
        'json',
        '--as',
        'user',
      ]);
      const fieldIndex = new Map(
        envelope.data.fields.map((name, index) => [name, index]),
      );
      const read = (values: unknown[], name: string) =>
        values[fieldIndex.get(name) ?? -1];

      envelope.data.data.forEach((values, index) => {
        const recordId = envelope.data.record_id_list[index];
        const date = parseDate(firstValue(read(values, '日期')));
        const weekLabel = firstValue(read(values, '周'));
        const weekNumber = Number(weekLabel.replace(/\D/g, ''));
        const year = date?.getFullYear() ?? 2026;
        const productName = firstValue(read(values, '产品名'));
        const issueName = firstValue(read(values, 'TOP问题描述'));
        const product = normalizeProduct(productName);
        const salesValue = Number(read(values, '销量'));
        const week = weekNumber
          ? `${year}-W${String(weekNumber).padStart(2, '0')}`
          : '';
        if (week && Number.isFinite(salesValue) && salesValue >= 0) {
          const key = `${week}\u0000${product}`;
          const valuesForProduct =
            salesCandidates.get(key) ?? new Set<number>();
          valuesForProduct.add(salesValue);
          salesCandidates.set(key, valuesForProduct);
        }
        if (!recordId || !issueName || !weekNumber) return;
        issues.push({
          id: recordId,
          week,
          product,
          issue: issueName,
          returns: Number(read(values, '退货量') ?? 0),
          status: (firstValue(read(values, '问题状态')) ||
            '分析中') as TopIssueDto['status'],
          nature: firstValue(read(values, '问题性质')).startsWith('重点追踪')
            ? '重点追踪'
            : '本周TOP',
          summary: firstValue(read(values, '本周概述')),
          improvementSn: firstValue(read(values, '改善SN')),
          note: firstValue(read(values, '备注')),
        });
      });
      hasMore = envelope.data.has_more;
      offset += envelope.data.data.length;
      if (!envelope.data.data.length) break;
    }
    const conflicts = Array.from(salesCandidates.entries()).filter(
      ([, values]) => values.size > 1,
    );
    if (conflicts.length) {
      throw new Error(
        `售后周会表存在同周同产品销量冲突：${conflicts
          .map(
            ([key, values]) =>
              `${key.replace('\u0000', ' / ')} = ${Array.from(values).join('、')}`,
          )
          .join('；')}`,
      );
    }
    const sales: WeeklySalesDto = {};
    salesCandidates.forEach((values, key) => {
      const [week, product] = key.split('\u0000');
      sales[week] ??= {};
      sales[week][product] = Array.from(values)[0];
    });
    return {
      issues,
      sales,
      salesEntries: salesCandidates.size,
    };
  }

  async readReturnRateRecords() {
    const records: ReturnRateRecordDto[] = [];
    let offset = 0;
    let hasMore = true;
    let skipped = 0;

    while (hasMore) {
      const envelope = await this.run<BaseRecordPage>([
        'base',
        '+record-list',
        '--base-token',
        RETURN_RATE_BASE_TOKEN,
        '--table-id',
        RETURN_RATE_TABLE_ID,
        '--view-id',
        RETURN_RATE_VIEW_ID,
        '--limit',
        '200',
        '--offset',
        String(offset),
        '--format',
        'json',
        '--as',
        'user',
      ]);
      const fieldIndex = new Map(
        envelope.data.fields.map((name, index) => [name, index]),
      );
      const read = (values: unknown[], name: string) =>
        values[fieldIndex.get(name) ?? -1];

      envelope.data.data.forEach((values, index) => {
        const id = envelope.data.record_id_list[index];
        const date = parseDate(firstValue(read(values, '日期')));
        const weekLabel = firstValue(read(values, '周'));
        const weekNumber = Number(weekLabel.replace(/\D/g, ''));
        const spu = firstValue(read(values, 'SPU'));
        const sku = firstValue(read(values, 'SKU'));
        const returnRate = Number(read(values, 'SKU品退率'));
        const thresholdValue = Number(read(values, '红线品退率'));
        if (
          !id ||
          !date ||
          !weekNumber ||
          !spu ||
          !Number.isFinite(returnRate)
        ) {
          skipped += 1;
          return;
        }
        records.push({
          id,
          date: formatShanghaiDate(date),
          week: `${shanghaiDateParts(date).year}-W${String(weekNumber).padStart(2, '0')}`,
          spu,
          sku,
          returnRate,
          threshold: Number.isFinite(thresholdValue) ? thresholdValue : null,
          ...classifyReturnRateVariant(sku),
        });
      });
      hasMore = envelope.data.has_more;
      offset += envelope.data.data.length;
      if (!envelope.data.data.length) break;
    }
    return { records, skipped };
  }

  async readSampleShipmentRecords() {
    const records: SampleShipmentRecordDto[] = [];
    let offset = 0;
    let hasMore = true;

    while (hasMore) {
      const envelope = await this.run<BaseRecordPage>([
        'base',
        '+record-list',
        '--base-token',
        BASE_TOKEN,
        '--table-id',
        SAMPLE_SHIPMENT_TABLE_ID,
        '--view-id',
        SAMPLE_SHIPMENT_VIEW_ID,
        '--limit',
        '200',
        '--offset',
        String(offset),
        '--format',
        'json',
        '--as',
        'user',
      ]);
      const fieldIndex = new Map(
        envelope.data.fields.map((name, index) => [name, index]),
      );
      const read = (values: unknown[], name: string) =>
        values[fieldIndex.get(name) ?? -1];

      envelope.data.data.forEach((values, index) => {
        const id = envelope.data.record_id_list[index];
        if (!id) return;
        const quantity = Number(read(values, '数量') ?? 0);
        records.push({
          id,
          product: firstValue(read(values, '寄送产品')),
          issueType: firstValue(read(values, '问题类型')),
          quantity: Number.isFinite(quantity) ? quantity : 0,
          trackingNo: firstValue(read(values, '快递单号')),
          sender: userNames(read(values, '寄送人')),
          recipient: userNames(read(values, '收件人')),
          analysisProgress: firstValue(read(values, '分析进展')),
          updatedAt: firstValue(read(values, '最新更新时间')),
          attachments: sampleShipmentAttachments(read(values, 'SN附件')),
          source: '飞书多维表格',
        });
      });
      hasMore = envelope.data.has_more;
      offset += envelope.data.data.length;
      if (!envelope.data.data.length) break;
    }

    return { records };
  }

  async getSampleShipmentRecordLink(recordId: string) {
    const envelope = await this.run<RecordShareLinkEnvelope>([
      'base',
      '+record-share-link-create',
      '--base-token',
      BASE_TOKEN,
      '--table-id',
      SAMPLE_SHIPMENT_TABLE_ID,
      '--record-ids',
      recordId,
      '--format',
      'json',
      '--as',
      'user',
    ]);
    return envelope.data.record_share_links[recordId] ?? '';
  }

  async downloadSampleShipmentAttachment(recordId: string, fileToken: string) {
    const directory = await fs.mkdtemp(join(tmpdir(), 'after-sales-shipment-'));
    const outputName = 'attachment';
    try {
      const envelope = await this.run<AttachmentDownloadEnvelope>(
        [
          'base',
          '+record-download-attachment',
          '--base-token',
          BASE_TOKEN,
          '--table-id',
          SAMPLE_SHIPMENT_TABLE_ID,
          '--record-id',
          recordId,
          '--file-token',
          fileToken,
          '--output',
          `./${outputName}`,
          '--overwrite',
          '--format',
          'json',
          '--as',
          'user',
        ],
        directory,
      );
      const downloaded = envelope.data.downloaded[0];
      if (!downloaded?.saved_path) {
        throw new Error('飞书未返回附件文件');
      }
      return {
        buffer: await fs.readFile(downloaded.saved_path),
        contentType: downloaded.content_type || 'application/octet-stream',
        name: downloaded.name || 'attachment',
      };
    } finally {
      await fs.rm(directory, { recursive: true, force: true });
    }
  }

  private async run<T>(args: string[], cwd = process.cwd()) {
    const command = process.platform === 'win32' ? 'lark-cli.cmd' : 'lark-cli';
    try {
      const { stdout } = await execFileAsync(command, args, {
        cwd,
        env: {
          ...process.env,
          LARKSUITE_CLI_NO_UPDATE_NOTIFIER: '1',
          LARKSUITE_CLI_NO_SKILLS_NOTIFIER: '1',
        },
        maxBuffer: 128 * 1024 * 1024,
        windowsHide: true,
        shell: process.platform === 'win32',
      });
      const parsed = JSON.parse(stdout) as CliEnvelope<T>;
      if (!parsed.ok)
        throw new Error(
          parsed.error?.hint || parsed.error?.message || '飞书读取失败',
        );
      return parsed;
    } catch (error) {
      this.logger.error(
        `飞书 CLI 调用失败：${args.slice(0, 2).join(' ')}`,
        error,
      );
      throw error;
    }
  }
}
