import { HttpService } from '@nestjs/axios';
import { BadRequestException, Inject, Injectable, Optional } from '@nestjs/common';
import FormData from 'form-data';
import {
  DRIZZLE_DATABASE,
  type PostgresJsDatabase,
} from '@lark-apaas/fullstack-nestjs-core';
import {
  returnRateSource,
  sampleShipmentSource,
  topIssueSource,
} from '@server/database/schema';
import type {
  AfterSalesRecordDto,
  AfterSalesSourceId,
  ProductMappingDto,
  RefurbishmentRecordDto,
  ReturnRateRecordDto,
  SampleShipmentAttachmentDto,
  SampleShipmentRecordDto,
  TicketRecordDto,
  TopIssueDto,
  WeeklySalesDto,
} from '@shared/api.interface';
import {
  canonicalSubModel,
  normalizeProductVariant,
} from '@shared/product-submodels';
import {
  classifyReturnRateVariant,
  formatShanghaiDate,
  mondayWeekNumber,
  normalizeProduct,
  parseDate,
} from './feishu-cli.adapter';
import { normalizeRefurbIssue } from './refurb-comparison';
import { mapTicketSourceRecord, TICKET_SOURCE } from './ticket-source';
import { feishuSourceException } from './source-sync-error';
import { BASE_AFTER_SALES_SOURCES } from '@shared/after-sales-sources';

const SHEET_WIKI_TOKEN = 'demoResource';
const SHEET_ID = 'demoResource';
const SHEET_COLUMN_COUNT = 21;
const SHEET_CHUNK_ROWS = 450;
const SHEET_READ_MAX_ATTEMPTS = 3;
const BASE_READ_MAX_ATTEMPTS = 4;
const BASE_READ_RETRY_DELAYS_MS = [500, 1500, 4000] as const;
const REFURB_WIKI_TOKEN = 'demoResource';
const REFURB_SHEET_ID = 'demoResource';
const REFURB_COLUMN_COUNT = 14;
const PRODUCT_CATALOG_SPREADSHEET_TOKEN = 'demoResource';
const PRODUCT_CATALOG_SELF_OPERATED_SHEET_ID = 'demoResource';
const FEISHU_API_BASE_URL = 'https://open.feishu.cn/open-apis';

function isRetryableCloudError(error: unknown): boolean {
  const candidate = error as {
    code?: string;
    response?: { status?: number };
  };
  const status = candidate.response?.status;
  if (status != null && [408, 425, 429, 500, 502, 503, 504].includes(status)) {
    return true;
  }
  return [
    'ECONNABORTED',
    'ECONNRESET',
    'ETIMEDOUT',
    'EAI_AGAIN',
    'ENETUNREACH',
    'EPIPE',
  ].includes(candidate.code ?? '');
}

function isRetryableBaseResponse(code: number, message: string): boolean {
  return (
    [99991400, 99991401, 99991403].includes(code) ||
    /(429|rate|too many|timeout|temporar|internal|频繁|限流|超时|暂时)/iu.test(
      message,
    )
  );
}

export type ProductCatalogMappingCandidate = {
  productId: 'GPA6' | 'GPA6PRO';
  aliases: Array<{
    aliasType: ProductMappingDto['aliasType'];
    aliasValue: string;
    note: string;
  }>;
};

type TopIssueSourceRow = typeof topIssueSource.$inferSelect;
type SampleShipmentSourceRow = typeof sampleShipmentSource.$inferSelect;

type FeishuTokenResponse = {
  code: number;
  msg: string;
  tenant_access_token?: string;
};

type FeishuImageResponse = {
  code: number;
  msg: string;
  data?: {
    image_key?: string;
  };
};

type FeishuMessageResponse = {
  code: number;
  msg: string;
  data?: {
    message_id?: string;
  };
};

type WikiNodeResponse = {
  code: number;
  msg: string;
  data?: {
    node?: {
      obj_token?: string;
    };
  };
};

type SheetMetaResponse = {
  code: number;
  msg: string;
  data?: {
    sheets?: Array<{
      sheet_id?: string;
      grid_properties?: {
        row_count?: number;
      };
    }>;
  };
};

type SheetValuesResponse = {
  code: number;
  msg: string;
  data?: {
    revision?: number;
    valueRange?: {
      values?: unknown[][];
    };
  };
};

function previousIsoWeek(yearWeek: string): string {
  const match = /^(\d{4})-W(\d{2})$/.exec(yearWeek);
  if (!match) return yearWeek;
  const year = Number(match[1]);
  const week = Number(match[2]);
  const januaryFourth = new Date(Date.UTC(year, 0, 4));
  const januaryFourthDay = januaryFourth.getUTCDay() || 7;
  const monday = new Date(januaryFourth);
  monday.setUTCDate(
    januaryFourth.getUTCDate() -
      (januaryFourthDay - 1) +
      (week - 1) * 7 -
      7,
  );
  return mondayWeekNumber(monday).yearWeek;
}

function numberValue(value: string | number | null | undefined): number {
  const result = Number(value ?? 0);
  return Number.isFinite(result) ? result : 0;
}

function optionalNumber(
  value: string | number | null | undefined,
): number | null {
  if (value == null || value === '') return null;
  const result = Number(value);
  return Number.isFinite(result) ? result : null;
}

function percentageValue(value: unknown): number | null {
  const text = cellText(value);
  if (!text) return null;
  const parsed = Number(text.replace('%', ''));
  if (!Number.isFinite(parsed)) return null;
  return text.includes('%') ? parsed / 100 : parsed;
}

function parseYearWeek(
  yearLabel: string | null,
  weekLabel: string | null,
  dateValue?: Date | string | null,
): string {
  const year = Number(String(yearLabel ?? '').replace(/\D/gu, ''));
  const week = Number(String(weekLabel ?? '').replace(/\D/gu, ''));
  if (year > 0 && week > 0) {
    return `${year}-W${String(week).padStart(2, '0')}`;
  }
  const date =
    dateValue instanceof Date ? dateValue : parseDate(String(dateValue ?? ''));
  return date ? mondayWeekNumber(date).yearWeek : '';
}

function validIssueStatus(value: string | null): TopIssueDto['status'] {
  const statuses: TopIssueDto['status'][] = [
    '新增上榜',
    '长期存在',
    '已解决',
    '搁置',
    '分析中',
  ];
  return statuses.includes(value as TopIssueDto['status'])
    ? (value as TopIssueDto['status'])
    : '分析中';
}

function attachmentName(path: string): string {
  const value = path.split('/').at(-1) ?? '附件';
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function shipmentAttachments(
  value: string[] | string | null,
): SampleShipmentAttachmentDto[] {
  const paths = Array.isArray(value)
    ? value
    : String(value ?? '')
        .replace(/^[{]|[}]$/gu, '')
        .split(',')
        .map((item: string) => item.trim())
        .filter(Boolean);
  return paths.map((path: string) => ({
    fileToken: path,
    name: attachmentName(path),
    size: 0,
  }));
}

function cellText(value: unknown): string {
  if (value == null) return '';
  if (Array.isArray(value)) return cellText(value[0]);
  if (typeof value === 'object') {
    const record = value as Record<string, unknown>;
    return cellText(
      record.text ?? record.name ?? record.value ?? record.link ?? '',
    );
  }
  return String(value).trim();
}

export function normalizeBaseReturnCategory(value: unknown): string {
  const category = cellText(value);
  return category === '散热线质量' ? '质量' : category;
}

// Registered only in the cloud runtime through QualityModule's conditional provider list.
/* eslint-disable @darraghor/nestjs-typed/injectable-should-be-provided */
@Injectable()
export class CloudSourceAdapter {
  constructor(
    @Optional()
    @Inject(DRIZZLE_DATABASE)
    private readonly db: PostgresJsDatabase,
    private readonly httpService: HttpService,
  ) {}

  isAvailable(): boolean {
    return process.env.MIAODA_STANDALONE !== '1';
  }

  isSheetConfigured(): boolean {
    return Boolean(
      process.env.DEMO_FEISHU_APP_ID?.trim() &&
      process.env.DEMO_FEISHU_APP_SECRET?.trim(),
    );
  }

  async readTopIssues(): Promise<{
    issues: TopIssueDto[];
    sales: WeeklySalesDto;
    salesEntries: number;
  }> {
    const rows: TopIssueSourceRow[] = await this.db
      .select()
      .from(topIssueSource);
    const issues: TopIssueDto[] = [];
    const salesCandidates = new Map<string, Set<number>>();

    rows.forEach((row: TopIssueSourceRow) => {
      const week = parseYearWeek(row.year, row.week, row.appDate);
      const product = normalizeProduct(row.productName ?? '');
      const salesValue = optionalNumber(row.salesVolume);
      if (week && salesValue != null && salesValue >= 0) {
        const key = `${week}\u0000${product}`;
        const values = salesCandidates.get(key) ?? new Set<number>();
        values.add(salesValue);
        salesCandidates.set(key, values);
      }

      const descriptions = row.topIssueDesc?.filter(Boolean) ?? [];
      descriptions.forEach((description: string, index: number) => {
        if (!row.baseRecordId || !week || !description.trim()) return;
        issues.push({
          id:
            descriptions.length > 1
              ? `${row.baseRecordId}-${index + 1}`
              : row.baseRecordId,
          week,
          product,
          issue: description.trim(),
          returns: numberValue(row.returnVolume),
          status: validIssueStatus(row.issueStatus),
          nature: row.issueNature?.startsWith('重点追踪')
            ? '重点追踪'
            : '本周TOP',
          summary: row.weekOverview ?? '',
          improvementSn: row.improveSn ?? '',
          note: row.appRemark ?? '',
        });
      });
    });

    const conflicts = Array.from(salesCandidates.entries()).filter(
      ([, values]: [string, Set<number>]) => values.size > 1,
    );
    if (conflicts.length > 0) {
      throw new Error(
        `售后周会表存在同周同产品销量冲突：${conflicts
          .map(
            ([key, values]: [string, Set<number>]) =>
              `${key.replace('\u0000', ' / ')} = ${Array.from(values).join('、')}`,
          )
          .join('；')}`,
      );
    }

    const sales: WeeklySalesDto = {};
    salesCandidates.forEach((values: Set<number>, key: string) => {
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

  async readReturnRateRecords(): Promise<{
    records: ReturnRateRecordDto[];
    skipped: number;
  }> {
    const rows = await this.db
      .select({
        baseRecordId: returnRateSource.baseRecordId,
        appDate: returnRateSource.appDate,
        appSpu: returnRateSource.appSpu,
        appSku: returnRateSource.appSku,
        skuReturnRate: returnRateSource.skuReturnRate,
        redLineReturnRate: returnRateSource.redLineReturnRate,
        appWeek: returnRateSource.appWeek,
        appYear: returnRateSource.appYear,
      })
      .from(returnRateSource);
    let skipped = 0;
    const records = rows
      .map((row): ReturnRateRecordDto | null => {
        const date = row.appDate ? parseDate(String(row.appDate)) : null;
        const week = parseYearWeek(row.appYear, row.appWeek, row.appDate);
        const returnRate = optionalNumber(row.skuReturnRate);
        if (
          !row.baseRecordId ||
          !date ||
          !week ||
          !row.appSpu ||
          returnRate == null
        ) {
          skipped += 1;
          return null;
        }
        const sku = row.appSku ?? '';
        return {
          id: row.baseRecordId,
          date: formatShanghaiDate(date),
          week,
          spu: row.appSpu,
          sku,
          returnRate,
          threshold: optionalNumber(row.redLineReturnRate),
          ...classifyReturnRateVariant(sku),
        };
      })
      .filter(
        (row: ReturnRateRecordDto | null): row is ReturnRateRecordDto =>
          row != null,
      );
    return { records, skipped };
  }

  async readSampleShipmentRecords(): Promise<{
    records: SampleShipmentRecordDto[];
  }> {
    const rows: SampleShipmentSourceRow[] = await this.db
      .select()
      .from(sampleShipmentSource);
    const records = rows
      .filter((row: SampleShipmentSourceRow) => Boolean(row.baseRecordId))
      .map((row: SampleShipmentSourceRow): SampleShipmentRecordDto => {
        const updatedDate = row.latestUpdateTime
          ? parseDate(String(row.latestUpdateTime))
          : null;
        return {
          id: row.baseRecordId!,
          product: row.sendProduct ?? '',
          issueType: row.issueType ?? '',
          quantity: numberValue(row.quantity),
          trackingNo: row.expressNumber ?? '',
          sender: row.sender ?? '',
          recipient: row.recipient ?? '',
          analysisProgress: row.analysisProgress ?? '',
          updatedAt: updatedDate ? formatShanghaiDate(updatedDate) : '',
          attachments: shipmentAttachments(row.snAttachment),
          source: '飞书多维表格',
        };
      });
    return { records };
  }

  async readAfterSalesRecords(): Promise<{
    records: AfterSalesRecordDto[];
    revision: string;
    totalRows: number;
    skipped: number;
    latestWeek?: string;
    syncedWeeks?: string[];
  }> {
    if (!this.isSheetConfigured()) {
      throw new Error(
        '电子表格自动同步尚未配置飞书应用凭证。请在正式应用环境变量中设置 DEMO_FEISHU_APP_ID、DEMO_FEISHU_APP_SECRET，并将源表授权给该飞书应用。',
      );
    }
    const token = await this.getTenantAccessToken();
    const spreadsheetToken = await this.resolveSpreadsheetToken(token);
    const rowCount = await this.getSheetRowCount(token, spreadsheetToken);
    let revision = '';
    let header: string[] | undefined;
    let fieldIndex: Map<string, number> | undefined;
    const records: AfterSalesRecordDto[] = [];
    let skipped = 0;
    let totalRows = 0;
    let latestWeek = '';
    let syncedWeeks: string[] = [];

    const readRow = (row: unknown[], name: string): string =>
      cellText(row[fieldIndex?.get(name) ?? -1]);
    const readAny = (row: unknown[], names: string[]): string => {
      for (const name of names) {
        const value = readRow(row, name);
        if (value) return value;
      }
      return '';
    };
    const processRows = (
      rows: unknown[][],
      startRow: number,
      includesHeader: boolean,
      selectedWeeks?: ReadonlySet<string>,
    ): void => {
      const dataRows = includesHeader ? rows.slice(1) : rows;
      const rowsToProcess = dataRows
        .map((row, rowIndex) => ({ row, rowIndex }))
        .filter(({ row }) => {
          if (!selectedWeeks) return true;
          const occurredAt = parseDate(readRow(row, '时间'));
          return occurredAt
            ? selectedWeeks.has(mondayWeekNumber(occurredAt).yearWeek)
            : false;
        });
      totalRows += rowsToProcess.length;
      rowsToProcess.forEach(({ row, rowIndex }) => {
        const occurredAt = parseDate(readRow(row, '时间'));
        if (!occurredAt) {
          skipped += 1;
          return;
        }
        const { yearWeek, yearMonth } = mondayWeekNumber(occurredAt);
        const productModel = readRow(row, '商品型号');
        const rawSku = readAny(row, ['商品子型号', 'SKU']);
        const product = normalizeProduct(productModel, rawSku);
        const sku = canonicalSubModel(product, rawSku);
        const sourceRowNumber =
          (includesHeader ? startRow + 1 : startRow) + rowIndex;
        records.push({
          id: `sheet-${SHEET_ID}-${sourceRowNumber}`,
          sourceId: 'sheet',
          week: yearWeek,
          month: yearMonth,
          date: formatShanghaiDate(occurredAt),
          afterSalesType: (readRow(row, '售后类型') ||
            '退货') as AfterSalesRecordDto['afterSalesType'],
          product,
          productModel,
          orderNo: readAny(row, ['订单号', '原始单号']),
          sn: readRow(row, 'SN码'),
          platform: readAny(row, ['渠道', '平台']),
          productLine: readRow(row, '产品线（客服）'),
          returnCategory: readRow(row, '退货类型（客服）'),
          returnReason: readRow(row, '退货原因'),
          actualIssue: readAny(row, ['实际备注', '用户备注', '退货原因']),
          sku,
          customerReason: readRow(row, '客户退因'),
          source: '飞书电子表格',
        });
      });
    };

    // Fetch the first chunk to establish the header, then keep four workers
    // processing subsequent chunks immediately. This preserves throughput
    // without retaining every raw cell array in memory.
    // For large sheets only the header is needed up front. Small sheets can
    // still be read in one request so the same code path handles them safely.
    const firstEndRow =
      rowCount > SHEET_CHUNK_ROWS ? Math.min(rowCount, 2) : rowCount;
    const firstResponse = await this.getSheetValues(
      token,
      spreadsheetToken,
      1,
      firstEndRow,
    );
    const firstRows = firstResponse.data?.valueRange?.values ?? [];
    if (firstResponse.data?.revision != null) {
      revision = String(firstResponse.data.revision);
    }
    header = (firstRows[0] ?? []).map(cellText);
    fieldIndex = new Map(
      header.map((name: string, index: number) => [name, index]),
    );
    const requiredFields = ['时间', '售后类型', '商品型号'];
    const missingFields = requiredFields.filter(
      (name: string) => !fieldIndex?.has(name),
    );
    if (!fieldIndex.has('订单号') && !fieldIndex.has('原始单号')) {
      missingFields.push('订单号/原始单号');
    }
    if (missingFields.length > 0) {
      throw new Error(`飞书电子表格缺少必要字段：${missingFields.join('、')}`);
    }
    const weekInRows = (rows: unknown[][], includesHeader = false): string[] =>
      rows
        .slice(includesHeader ? 1 : 0)
        .map((row) => {
          const occurredAt = parseDate(readRow(row, '时间'));
          return occurredAt ? mondayWeekNumber(occurredAt).yearWeek : '';
        })
        .filter(Boolean);

    if (rowCount <= firstEndRow) {
      const firstWeeks = weekInRows(firstRows, true);
      latestWeek = [...new Set(firstWeeks)].sort().at(-1) ?? '';
      if (!latestWeek) throw new Error('飞书电子表格没有可用的日期记录');
      syncedWeeks = [latestWeek, previousIsoWeek(latestWeek)];
      processRows(firstRows, 1, true, new Set(syncedWeeks));
    } else {
      // The sheet is append-ordered by occurrence time. Read backwards from
      // the tail until the latest week is found, then stop at the first older
      // week. This avoids downloading the historical rows on every sync.
      let endRow = rowCount;
      let latestRows: unknown[][] = [];
      let latestStartRow = 0;
      while (endRow > firstEndRow && !latestWeek) {
        const startRow = Math.max(firstEndRow + 1, endRow - SHEET_CHUNK_ROWS + 1);
        const response = await this.getSheetValues(
          token,
          spreadsheetToken,
          startRow,
          endRow,
        );
        const rows = response.data?.valueRange?.values ?? [];
        const weeks = weekInRows(rows);
        latestWeek = [...new Set(weeks)].sort().at(-1) ?? '';
        if (response.data?.revision != null) revision = String(response.data.revision);
        if (latestWeek) {
          latestRows = rows;
          latestStartRow = startRow;
          break;
        }
        endRow = startRow - 1;
      }
      if (!latestWeek) throw new Error('飞书电子表格没有可用的日期记录');

      syncedWeeks = [latestWeek, previousIsoWeek(latestWeek)];
      const syncedWeekSet = new Set(syncedWeeks);
      processRows(latestRows, latestStartRow, false, syncedWeekSet);
      let previousEndRow = latestStartRow - 1;
      let shouldContinue = true;
      while (shouldContinue && previousEndRow > firstEndRow) {
        const startRow = Math.max(firstEndRow + 1, previousEndRow - SHEET_CHUNK_ROWS + 1);
        const response = await this.getSheetValues(
          token,
          spreadsheetToken,
          startRow,
          previousEndRow,
        );
        const rows = response.data?.valueRange?.values ?? [];
        if (response.data?.revision != null) revision = String(response.data.revision);
        const weeks = weekInRows(rows);
        processRows(rows, startRow, false, syncedWeekSet);
        shouldContinue = !weeks.some((week) => week < syncedWeeks[1]);
        previousEndRow = startRow - 1;
      }
      if (shouldContinue) processRows(firstRows, 1, true, syncedWeekSet);
    }
    return {
      records,
      revision,
      totalRows,
      skipped,
      latestWeek,
      syncedWeeks,
    };
  }

  private async requestBaseRecordsPage(
    token: string,
    source: { baseToken: string; tableId: string; name: string },
    params: URLSearchParams,
  ): Promise<{
    data: {
      code: number;
      msg: string;
      data?: {
        items?: Array<{
          record_id?: string;
          id?: string;
          fields?: Record<string, unknown>;
        }>;
        has_more?: boolean;
        page_token?: string;
        total?: number;
        revision?: number;
      };
    };
  }> {
    let lastError: unknown;
    for (let attempt = 1; attempt <= BASE_READ_MAX_ATTEMPTS; attempt += 1) {
      let retry = false;
      try {
        const response = await this.httpService.axiosRef.get<{
          code: number;
          msg: string;
          data?: {
            items?: Array<{
              record_id?: string;
              id?: string;
              fields?: Record<string, unknown>;
            }>;
            has_more?: boolean;
            page_token?: string;
            total?: number;
            revision?: number;
          };
        }>(
          `${FEISHU_API_BASE_URL}/bitable/v1/apps/${source.baseToken}/tables/${source.tableId}/records?${params.toString()}`,
          { headers: { Authorization: `Bearer ${token}` }, timeout: 30_000 },
        );
        if (response.data.code === 0) return response;
        lastError = feishuSourceException(source.name, response.data);
        retry = isRetryableBaseResponse(response.data.code, response.data.msg);
      } catch (error) {
        lastError = error;
        retry = isRetryableCloudError(error);
      }
      if (!retry || attempt >= BASE_READ_MAX_ATTEMPTS) break;
      await new Promise((resolve) =>
        setTimeout(
          resolve,
          BASE_READ_RETRY_DELAYS_MS[attempt - 1] ??
            BASE_READ_RETRY_DELAYS_MS.at(-1)!,
        ),
      );
    }
    throw lastError ?? new Error(`读取${source.name}失败`);
  }

  async readTicketRecords(): Promise<{
    records: TicketRecordDto[];
    revision: string;
    totalRows: number;
    skippedRecords: number;
    closeTimeAvailable: boolean;
    sourceUrl: string;
    sourceName: string;
  }> {
    if (!this.isSheetConfigured()) {
      throw new Error(
        '工单看板自动同步尚未配置飞书应用凭证。请设置 DEMO_FEISHU_APP_ID、DEMO_FEISHU_APP_SECRET，并将工单记录系统授权给该飞书应用。',
      );
    }
    const token = await this.getTenantAccessToken();
    const records: TicketRecordDto[] = [];
    let pageToken = '';
    let revision = '';
    let totalRows = 0;
    do {
      const params = new URLSearchParams({
        page_size: '500',
      });
      if (pageToken) params.set('page_token', pageToken);
      const response = await this.requestBaseRecordsPage(token, TICKET_SOURCE, params);
      const payload = response.data.data;
      const items = payload?.items ?? [];
      totalRows = payload?.total ?? totalRows + items.length;
      if (payload?.revision != null) revision = String(payload.revision);
      items.forEach((item, index) => {
        const id = item.record_id ?? item.id ?? TICKET_SOURCE.tableId + '-' + index;
        const record = mapTicketSourceRecord(id, item.fields ?? {});
        if (record) records.push(record);
      });
      pageToken = payload?.has_more ? String(payload.page_token ?? '') : '';
      if (payload?.has_more && !pageToken) {
        throw new Error(`读取${TICKET_SOURCE.name}分页游标为空`);
      }
    } while (pageToken);
    return { records, revision, totalRows, skippedRecords: totalRows - records.length,
      closeTimeAvailable: false, sourceUrl: TICKET_SOURCE.url, sourceName: TICKET_SOURCE.name };
  }

  async sendTicketEfficiencyImage(
    chatId: string,
    imageDataUrl: string,
    week: string,
  ): Promise<{ messageId: string }> {
    if (!/^oc_[A-Za-z0-9]+$/u.test(chatId)) {
      throw new BadRequestException(
        '群聊 ID 格式不正确，请重新从群聊选择器中选择目标群。',
      );
    }
    const matched = /^data:image\/png;base64,(.+)$/u.exec(imageDataUrl);
    if (!matched?.[1]) {
      throw new BadRequestException('快报图片格式不正确，请重新生成后再发送。');
    }
    const image = Buffer.from(matched[1], 'base64');
    if (!image.length) {
      throw new BadRequestException('快报图片内容为空，请重新生成后再发送。');
    }
    if (image.length > 10 * 1024 * 1024) {
      throw new BadRequestException('快报图片超过 10MB，请缩小页面后重新发送。');
    }

    const token = await this.getTenantAccessToken();
    const form = new FormData();
    form.append('image_type', 'message');
    form.append('image', image, {
      filename: `ticket-efficiency-${week}.png`,
      contentType: 'image/png',
    });
    const upload = await this.httpService.axiosRef.post<FeishuImageResponse>(
      `${FEISHU_API_BASE_URL}/im/v1/images`,
      form,
      {
        headers: {
          Authorization: `Bearer ${token}`,
          ...form.getHeaders(),
        },
        maxBodyLength: 11 * 1024 * 1024,
        timeout: 30_000,
      },
    );
    const imageKey = upload.data.data?.image_key;
    if (upload.data.code !== 0 || !imageKey) {
      throw new BadRequestException(
        `快报图片上传失败：${upload.data.msg || upload.data.code}`,
      );
    }

    const message = await this.httpService.axiosRef.post<FeishuMessageResponse>(
      `${FEISHU_API_BASE_URL}/im/v1/messages`,
      {
        receive_id: chatId,
        msg_type: 'image',
        content: JSON.stringify({ image_key: imageKey }),
      },
      {
        params: { receive_id_type: 'chat_id' },
        headers: { Authorization: `Bearer ${token}` },
        timeout: 15_000,
      },
    );
    const messageId = message.data.data?.message_id;
    if (message.data.code !== 0 || !messageId) {
      throw new BadRequestException(
        `群消息发送失败：${message.data.msg || message.data.code}。请确认应用机器人已加入该群聊，并具备发送消息权限。`,
      );
    }
    return { messageId };
  }

  async readSupplementalAfterSalesRecords(
    sourceId: Exclude<AfterSalesSourceId, 'sheet'>,
  ) {
    const source = BASE_AFTER_SALES_SOURCES.find((item) => item.id === sourceId);
    if (!source) throw new BadRequestException('未找到独立售后数据源');
    const token = await this.getTenantAccessToken();
    return this.readBaseAfterSalesRecords(token, source);
  }

  private async readBaseAfterSalesRecords(
    token: string,
    source: (typeof BASE_AFTER_SALES_SOURCES)[number],
  ): Promise<{
    records: AfterSalesRecordDto[];
    revision: string;
    totalRows: number;
    skipped: number;
  }> {
    const records: AfterSalesRecordDto[] = [];
    let pageToken = '';
    let totalRows = 0;
    let skipped = 0;
    let lastRevision = '';

    do {
      const params = new URLSearchParams({ page_size: '500' });
      if (pageToken) params.set('page_token', pageToken);
      const response = await this.requestBaseRecordsPage(token, source, params);
      const payload = response.data.data;
      if (!payload || !Array.isArray(payload.items)) {
        throw new Error(`${source.name}返回的记录格式无效，已保留历史数据`);
      }
      const items = payload?.items ?? [];
      totalRows = payload?.total ?? totalRows + items.length;
      if (payload?.revision != null) lastRevision = String(payload.revision);
      items.forEach((item, index) => {
        const fields = item.fields ?? {};
        const occurredAt = parseDate(String(fields['时间'] ?? ''));
        if (!occurredAt) {
          skipped += 1;
          return;
        }
        const { yearWeek, yearMonth } = mondayWeekNumber(occurredAt);
        const productModel = cellText(fields['商品型号']);
        const rawSku =
          cellText(fields['Sku'] ?? fields['SKU'] ?? fields['商品子型号']) ||
          (/EVA|绫波零/iu.test(productModel) ? productModel : '');
        const product = normalizeProduct(productModel, rawSku);
        const sku = canonicalSubModel(product, rawSku);
        const recordId = String(
          item.record_id ?? item.id ?? `${source.tableId}-${index}`,
        );
        records.push({
          id: `base-${source.tableId}-${recordId}`,
          sourceId: source.id,
          week: yearWeek,
          month: yearMonth,
          date: formatShanghaiDate(occurredAt),
          afterSalesType: (cellText(fields['售后类型']) ||
            '退货') as AfterSalesRecordDto['afterSalesType'],
          product,
          productModel,
          orderNo: cellText(fields['订单号'] ?? fields['原始单号']),
          sn: cellText(fields['SN码']),
          platform: cellText(fields['渠道'] ?? fields['平台']),
          productLine: cellText(fields['产品线（客服）']) || source.productLine,
          returnCategory: normalizeBaseReturnCategory(
            fields['退换类型（客服）'] ?? fields['退货类型（客服）'],
          ),
          returnReason: cellText(fields['退货原因']),
          actualIssue: cellText(
            fields['实际备注'] ?? fields['用户备注'] ?? fields['退货原因'],
          ),
          sku,
          customerReason: cellText(fields['客户退因']),
          source: '飞书多维表格',
        });
      });
      pageToken = payload?.has_more ? String(payload.page_token ?? '') : '';
      if (payload?.has_more && !pageToken) {
        throw new Error(`读取${source.name}分页游标为空`);
      }
    } while (pageToken);

    return { records, revision: lastRevision, totalRows, skipped };
  }

  async readRefurbishmentRecords(): Promise<{
    records: RefurbishmentRecordDto[];
    revision: string;
    totalRows: number;
    skipped: number;
  }> {
    if (!this.isSheetConfigured()) {
      throw new Error(
        '翻新明细自动同步尚未配置飞书应用凭证。请设置 DEMO_FEISHU_APP_ID、DEMO_FEISHU_APP_SECRET，并将售后维修周报授权给该应用。',
      );
    }
    const token = await this.getTenantAccessToken();
    const spreadsheetToken = await this.resolveRefurbSpreadsheetToken(token);
    const rowCount = await this.getRefurbSheetRowCount(token, spreadsheetToken);
    const ranges: Array<{ startRow: number; endRow: number }> = [];
    for (let startRow = 1; startRow <= rowCount; startRow += SHEET_CHUNK_ROWS) {
      ranges.push({
        startRow,
        endRow: Math.min(rowCount, startRow + SHEET_CHUNK_ROWS - 1),
      });
    }
    const responses = await Promise.all(
      ranges.map(({ startRow, endRow }) =>
        this.getRefurbSheetValues(token, spreadsheetToken, startRow, endRow),
      ),
    );
    const rows = responses.flatMap(
      (response) => response.data?.valueRange?.values ?? [],
    );
    const revision = String(
      Math.max(
        ...responses.map((response) => Number(response.data?.revision ?? 0)),
      ),
    );
    const header = (rows[0] ?? []).map(cellText);
    const fieldIndex = new Map(header.map((name, index) => [name, index]));
    const indexOf = (...names: string[]) =>
      names
        .map((name) => fieldIndex.get(name) ?? -1)
        .find((index) => index >= 0) ?? -1;
    const indexes = {
      date: indexOf('日期'),
      week: indexOf('周别', '周次'),
      product: indexOf('产品型号', '产品'),
      totalInput: indexOf('总投数量'),
      totalDefects: indexOf('不良总数'),
      category: indexOf('类别'),
      issue: indexOf('不良问题描述', '不良问题'),
      quantity: indexOf('数量'),
      defectRate: indexOf('不良率'),
      defectShare: indexOf('占不良总数比'),
      note: indexOf('备注'),
    };
    const missing = [
      ['产品型号', indexes.product],
      ['不良问题描述', indexes.issue],
      ['数量', indexes.quantity],
    ].filter(([, index]) => Number(index) < 0);
    if (missing.length) {
      throw new Error(
        `翻新明细缺少必要字段：${missing.map(([name]) => name).join('、')}`,
      );
    }

    const filled = {
      date: '',
      week: '',
      product: '',
      totalInput: '',
      totalDefects: '',
      category: '',
    };
    const records: RefurbishmentRecordDto[] = [];
    let skipped = 0;
    rows.slice(1).forEach((row, offset) => {
      (Object.keys(filled) as Array<keyof typeof filled>).forEach((key) => {
        const value = cellText(row[indexes[key]]);
        if (value) filled[key] = value;
      });
      const issue = cellText(row[indexes.issue]);
      const quantity = numberValue(cellText(row[indexes.quantity]));
      if (!issue && !filled.product) return;
      if (!issue || !filled.product || quantity <= 0) {
        skipped += 1;
        return;
      }
      const date = parseDate(filled.date);
      const explicitWeek = filled.week.match(/W\s*(\d{1,2})|(\d{1,2})\s*周/iu);
      const fallbackWeek = filled.week.match(/\d{1,2}/gu)?.at(-1);
      const weekNumber = Number(
        explicitWeek?.[1] ?? explicitWeek?.[2] ?? fallbackWeek ?? 0,
      );
      const weekYear =
        Number(filled.week.match(/20\d{2}/u)?.[0]) || date?.getFullYear();
      const week =
        weekYear && weekNumber > 0 && weekNumber <= 53
          ? `${weekYear}-W${String(weekNumber).padStart(2, '0')}`
          : parseYearWeek('', '', date);
      const normalized = normalizeRefurbIssue(issue);
      const productVariant = normalizeProductVariant(filled.product);
      records.push({
        id: `sheet-${REFURB_SHEET_ID}-${offset + 2}`,
        week,
        date: date ? formatShanghaiDate(date) : '',
        product: productVariant.productId,
        productModel: filled.product,
        sku: productVariant.subModel,
        category: filled.category || '未分类',
        issue,
        normalizedIssue: normalized.canonical,
        quantity,
        totalInput: numberValue(filled.totalInput),
        totalDefects: numberValue(filled.totalDefects),
        defectRate: percentageValue(row[indexes.defectRate]),
        defectShare: percentageValue(row[indexes.defectShare]),
        note: cellText(row[indexes.note]),
      });
    });
    return {
      records,
      revision,
      totalRows: Math.max(0, rows.length - 1),
      skipped,
    };
  }

  async readProductCatalogMappings(): Promise<{
    mappings: ProductCatalogMappingCandidate[];
    totalRows: number;
    skipped: number;
    revision: string;
  }> {
    if (!this.isSheetConfigured()) {
      throw new Error(
        '商品目录自动同步尚未配置飞书应用凭证。请在正式应用环境变量中设置 DEMO_FEISHU_APP_ID、DEMO_FEISHU_APP_SECRET。',
      );
    }
    const token = await this.getTenantAccessToken();
    const selfOperated = await this.getCatalogSheetValues(
      token, PRODUCT_CATALOG_SELF_OPERATED_SHEET_ID, 'A5:L84',
    );
    const candidates = new Map<string, ProductCatalogMappingCandidate>();
    let skipped = 0;
    const collect = (rows: unknown[][], sourceName: string) => {
      const header = (rows[0] ?? []).map(cellText);
      const indexOf = (...names: string[]) =>
        names.map((name) => header.indexOf(name)).find((index) => index >= 0) ??
        -1;
      const skuIndex = indexOf('SKU');
      const productIndex = indexOf('系列', '商品型号', '商品名', '颜色');
      const materialIndex = indexOf('物料号', '主品物料号', '所属spu');
      const barcodeIndex = indexOf('69码');
      if (skuIndex < 0 || productIndex < 0) {
        throw new Error(
          `${sourceName}缺少 SKU 或商品名字段，无法建立 GPA 映射`,
        );
      }
      rows.slice(1).forEach((row) => {
        const productName = cellText(row[productIndex]);
        const normalizedName = productName.replace(/\s+/gu, '');
        const productId =
          normalizedName.toLocaleUpperCase() === '八爪鱼6PRO'
            ? 'GPA6PRO'
            : normalizedName === '八爪鱼6'
              ? 'GPA6'
              : null;
        if (!productId) return;
        const aliases = [
          {
            aliasType: 'model' as const,
            aliasValue: productName,
            note: `${sourceName}商品名`,
          },
          {
            aliasType: 'sku' as const,
            aliasValue: cellText(row[skuIndex]),
            note: `${sourceName} SKU`,
          },
          ...(materialIndex >= 0 && cellText(row[materialIndex])
            ? [
                {
                  aliasType: 'subModel' as const,
                  aliasValue: cellText(row[materialIndex]),
                  note: `${sourceName}物料号/SPU`,
                },
              ]
            : []),
          ...(barcodeIndex >= 0 && cellText(row[barcodeIndex])
            ? [
                {
                  aliasType: 'sku' as const,
                  aliasValue: cellText(row[barcodeIndex]),
                  note: `${sourceName} 69码`,
                },
              ]
            : []),
        ].filter((alias) => alias.aliasValue);
        if (!aliases.length) {
          skipped += 1;
          return;
        }
        const current = candidates.get(productId);
        if (!current) {
          candidates.set(productId, { productId, aliases });
          return;
        }
        const known = new Set(
          current.aliases.map(
            (alias) => `${alias.aliasType}\u0000${alias.aliasValue}`,
          ),
        );
        aliases.forEach((alias) => {
          const key = `${alias.aliasType}\u0000${alias.aliasValue}`;
          if (!known.has(key)) current.aliases.push(alias);
        });
      });
      return Math.max(0, rows.length - 1);
    };
    const totalRows =
      collect(selfOperated.data?.valueRange?.values ?? [], '京东价格总表');
    return {
      mappings: Array.from(candidates.values()),
      totalRows,
      skipped,
      revision: String(selfOperated.data?.revision ?? 0),
    };
  }

  private async getTenantAccessToken(): Promise<string> {
    const response = await this.httpService.axiosRef.post<FeishuTokenResponse>(
      `${FEISHU_API_BASE_URL}/auth/v3/tenant_access_token/internal`,
      {
        app_id: process.env.DEMO_FEISHU_APP_ID?.trim(),
        app_secret: process.env.DEMO_FEISHU_APP_SECRET?.trim(),
      },
      { timeout: 15_000 },
    );
    if (response.data.code !== 0 || !response.data.tenant_access_token) {
      throw new Error(
        `飞书应用鉴权失败：${response.data.msg || response.data.code}`,
      );
    }
    return response.data.tenant_access_token;
  }

  private async resolveSpreadsheetToken(token: string): Promise<string> {
    const response = await this.httpService.axiosRef.get<WikiNodeResponse>(
      `${FEISHU_API_BASE_URL}/wiki/v2/spaces/get_node`,
      {
        params: { token: SHEET_WIKI_TOKEN },
        headers: { Authorization: `Bearer ${token}` },
        timeout: 15_000,
      },
    );
    const spreadsheetToken = response.data.data?.node?.obj_token;
    if (response.data.code !== 0 || !spreadsheetToken) {
      throw feishuSourceException('售后电子表格', response.data);
    }
    return spreadsheetToken;
  }

  private async resolveRefurbSpreadsheetToken(token: string): Promise<string> {
    const response = await this.httpService.axiosRef.get<WikiNodeResponse>(
      `${FEISHU_API_BASE_URL}/wiki/v2/spaces/get_node`,
      {
        params: { token: REFURB_WIKI_TOKEN },
        headers: { Authorization: `Bearer ${token}` },
        timeout: 15_000,
      },
    );
    const spreadsheetToken = response.data.data?.node?.obj_token;
    if (response.data.code !== 0 || !spreadsheetToken) {
      throw feishuSourceException('售后维修周报', response.data);
    }
    return spreadsheetToken;
  }

  private async getSheetRowCount(
    token: string,
    spreadsheetToken: string,
  ): Promise<number> {
    const response = await this.httpService.axiosRef.get<SheetMetaResponse>(
      `${FEISHU_API_BASE_URL}/sheets/v3/spreadsheets/${spreadsheetToken}/sheets/query`,
      {
        headers: { Authorization: `Bearer ${token}` },
        timeout: 15_000,
      },
    );
    const sheet = response.data.data?.sheets?.find(
      (item) => item.sheet_id === SHEET_ID,
    );
    const rowCount = sheet?.grid_properties?.row_count;
    if (response.data.code !== 0 || !rowCount) {
      throw new Error(
        `无法读取售后电子表格结构：${response.data.msg || response.data.code}`,
      );
    }
    return rowCount;
  }

  private async getRefurbSheetRowCount(
    token: string,
    spreadsheetToken: string,
  ): Promise<number> {
    const response = await this.httpService.axiosRef.get<SheetMetaResponse>(
      `${FEISHU_API_BASE_URL}/sheets/v3/spreadsheets/${spreadsheetToken}/sheets/query`,
      { headers: { Authorization: `Bearer ${token}` }, timeout: 15_000 },
    );
    const rowCount = response.data.data?.sheets?.find(
      (item) => item.sheet_id === REFURB_SHEET_ID,
    )?.grid_properties?.row_count;
    if (response.data.code !== 0 || !rowCount) {
      throw new Error(
        `无法读取翻新明细结构：${response.data.msg || response.data.code}`,
      );
    }
    return rowCount;
  }

  private async getSheetValues(
    token: string,
    spreadsheetToken: string,
    startRow: number,
    endRow: number,
  ): Promise<SheetValuesResponse> {
    const endColumn = String.fromCharCode(64 + SHEET_COLUMN_COUNT);
    const range = encodeURIComponent(
      `${SHEET_ID}!A${startRow}:${endColumn}${endRow}`,
    );
    let lastError: unknown;
    for (let attempt = 1; attempt <= SHEET_READ_MAX_ATTEMPTS; attempt += 1) {
      try {
        const response =
          await this.httpService.axiosRef.get<SheetValuesResponse>(
            `${FEISHU_API_BASE_URL}/sheets/v2/spreadsheets/${spreadsheetToken}/values/${range}`,
            {
              params: {
                valueRenderOption: 'ToString',
                dateTimeRenderOption: 'FormattedString',
              },
              headers: { Authorization: `Bearer ${token}` },
              timeout: 30_000,
            },
          );
        if (response.data.code === 0) return response.data;
        lastError = new Error(
          `读取售后电子表格失败：${response.data.msg || response.data.code}`,
        );
      } catch (error) {
        lastError = error;
      }
      if (attempt < SHEET_READ_MAX_ATTEMPTS) {
        await new Promise((resolve) => setTimeout(resolve, attempt * 500));
      }
    }
    throw lastError;
  }

  private async getRefurbSheetValues(
    token: string,
    spreadsheetToken: string,
    startRow: number,
    endRow: number,
  ): Promise<SheetValuesResponse> {
    const endColumn = String.fromCharCode(64 + REFURB_COLUMN_COUNT);
    const range = encodeURIComponent(
      `${REFURB_SHEET_ID}!A${startRow}:${endColumn}${endRow}`,
    );
    const response = await this.httpService.axiosRef.get<SheetValuesResponse>(
      `${FEISHU_API_BASE_URL}/sheets/v2/spreadsheets/${spreadsheetToken}/values/${range}`,
      {
        params: {
          valueRenderOption: 'ToString',
          dateTimeRenderOption: 'FormattedString',
        },
        headers: { Authorization: `Bearer ${token}` },
        timeout: 30_000,
      },
    );
    if (response.data.code !== 0) {
      throw new Error(
        `读取翻新明细失败：${response.data.msg || response.data.code}`,
      );
    }
    return response.data;
  }

  private async getCatalogSheetValues(
    token: string,
    sheetId: string,
    range: string,
  ): Promise<SheetValuesResponse> {
    const encodedRange = encodeURIComponent(`${sheetId}!${range}`);
    let lastError: unknown;
    for (let attempt = 1; attempt <= SHEET_READ_MAX_ATTEMPTS; attempt += 1) {
      try {
        const response =
          await this.httpService.axiosRef.get<SheetValuesResponse>(
            `${FEISHU_API_BASE_URL}/sheets/v2/spreadsheets/${PRODUCT_CATALOG_SPREADSHEET_TOKEN}/values/${encodedRange}`,
            {
              params: {
                valueRenderOption: 'ToString',
                dateTimeRenderOption: 'FormattedString',
              },
              headers: { Authorization: `Bearer ${token}` },
              timeout: 30_000,
            },
          );
        if (response.data.code === 0) return response.data;
        lastError = new Error(
          `读取商品目录失败：${response.data.msg || response.data.code}`,
        );
      } catch (error) {
        lastError = error;
      }
      if (attempt < SHEET_READ_MAX_ATTEMPTS) {
        await new Promise((resolve) => setTimeout(resolve, attempt * 500));
      }
    }
    throw lastError;
  }
}
/* eslint-enable @darraghor/nestjs-typed/injectable-should-be-provided */
