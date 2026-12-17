/* eslint-disable */
/** auto generated, do not edit */
import { sql } from 'drizzle-orm';
import { bigint, boolean, date, foreignKey, index, integer, jsonb, numeric, pgTable, text, uniqueIndex, uuid, varchar, customType } from "drizzle-orm/pg-core"

export const customTimestamptz = customType<{
  data: Date;
  driverData: string;
  config: { precision?: number };
}>({
  dataType(config) {
    const precision = typeof config?.precision !== 'undefined'
      ? ` (${config.precision})`
      : '';
    return `timestamptz${precision}`;
  },
  toDriver(value: Date | string | number) {
    if (value == null) return value as any;
    if (typeof value === 'number') return new Date(value).toISOString();
    if (typeof value === 'string') return value;
    if (value instanceof Date) return value.toISOString();
    throw new Error('Invalid timestamp value');
  },
  fromDriver(value: string | Date): Date {
    if (value instanceof Date) return value;
    return new Date(value);
  },
});

export const userProfile = customType<{
  data: string;
  driverData: string;
}>({
  dataType() {
    return 'user_profile';
  },
  toDriver(value: string) {
    return sql`ROW(${value})::user_profile`;
  },
  fromDriver(value: string) {
    const [userId] = value.slice(1, -1).split(',');
    return userId.trim();
  },
});

export type FileAttachment = {
  bucket_id: string;
  file_path: string;
};

export const fileAttachment = customType<{
  data: FileAttachment;
  driverData: string;
}>({
  dataType() {
    return 'file_attachment';
  },
  toDriver(value: FileAttachment) {
    return sql`ROW(${value.bucket_id},${value.file_path})::file_attachment`;
  },
  fromDriver(value: string): FileAttachment {
    const [bucketId, filePath] = value.slice(1, -1).split(',');
    return { bucket_id: bucketId.trim(), file_path: filePath.trim() };
  },
});

export function escapeLiteral(str: string): string {
  return "'" + str.replace(/'/g, "''") + "'";
}

export const userProfileArray = customType<{
  data: string[];
  driverData: string;
}>({
  dataType() {
    return 'user_profile[]';
  },
  toDriver(value: string[]) {
    if (!value || value.length === 0) {
      return sql`'{}'::user_profile[]`;
    }
    const elements = value.map(id => `ROW(${escapeLiteral(id)})::user_profile`).join(',');
    return sql.raw(`ARRAY[${elements}]::user_profile[]`);
  },
  fromDriver(value: string): string[] {
    if (!value || value === '{}') return [];
    const inner = value.slice(1, -1);
    const matches = inner.match(/\([^)]*\)/g) || [];
    return matches.map(m => m.slice(1, -1).split(',')[0].trim());
  },
});

export const fileAttachmentArray = customType<{
  data: FileAttachment[];
  driverData: string;
}>({
  dataType() {
    return 'file_attachment[]';
  },
  toDriver(value: FileAttachment[]) {
    if (!value || value.length === 0) {
      return sql`'{}'::file_attachment[]`;
    }
    const elements = value.map(f =>
      `ROW(${escapeLiteral(f.bucket_id)},${escapeLiteral(f.file_path)})::file_attachment`
    ).join(',');
    return sql.raw(`ARRAY[${elements}]::file_attachment[]`);
  },
  fromDriver(value: string): FileAttachment[] {
    if (!value || value === '{}') return [];
    const inner = value.slice(1, -1);
    const matches = inner.match(/\([^)]*\)/g) || [];
    return matches.map(m => {
      const [bucketId, filePath] = m.slice(1, -1).split(',');
      return { bucket_id: bucketId.trim(), file_path: filePath.trim() };
    });
  },
});

// Synced table: data is auto-synced from external source. Do not rename or delete this table.
export const returnRateSource = pgTable("return_rate_source", {
  id: uuid("id").primaryKey().unique().defaultRandom(),
  // Synced field: auto-synced, do not modify or delete
  baseRecordId: varchar("base_record_id").unique(),
  // Synced field: auto-synced, do not modify or delete
  appDate: date("app_date"),
  // Synced field: auto-synced, do not modify or delete
  appSpu: text("app_spu"),
  // Synced field: auto-synced, do not modify or delete
  spuComprehensiveReturnRate: numeric("spu_comprehensive_return_rate"),
  // Synced field: auto-synced, do not modify or delete
  appSku: text("app_sku"),
  // Synced field: auto-synced, do not modify or delete
  skuReturnRate: numeric("sku_return_rate"),
  // Synced field: auto-synced, do not modify or delete
  redLineReturnRate: numeric("red_line_return_rate"),
  // Synced field: auto-synced, do not modify or delete
  appWeek: text("app_week"),
  // Synced field: auto-synced, do not modify or delete
  appYear: text("app_year"),
  // Synced field: auto-synced, do not modify or delete
  skuCode: bigint("sku_code", { mode: 'number' }),
  // System field: Creation time (auto-filled, do not modify)
  createdAt: customTimestamptz("_created_at", { precision: 6 }).notNull().default(sql`now()`),
  // System field: Creator (auto-filled, do not modify)
  createdBy: userProfile("_created_by"),
  // System field: Update time (auto-filled, do not modify)
  updatedAt: customTimestamptz("_updated_at", { precision: 6 }).notNull().default(sql`now()`),
  // System field: Updater (auto-filled, do not modify)
  updatedBy: userProfile("_updated_by"),
}, (table) => [
  uniqueIndex("demoRef1038").on(table.id),
  uniqueIndex("demoRef1039").on(table.baseRecordId),
]);

// Synced table: data is auto-synced from external source. Do not rename or delete this table.
export const sampleShipmentSource = pgTable("sample_shipment_source", {
  id: uuid("id").primaryKey().unique().defaultRandom(),
  // Synced field: auto-synced, do not modify or delete
  baseRecordId: varchar("base_record_id").unique(),
  // Synced field: auto-synced, do not modify or delete
  sendProduct: text("send_product"),
  // Synced field: auto-synced, do not modify or delete
  issueType: text("issue_type"),
  // Synced field: auto-synced, do not modify or delete
  expressNumber: text("express_number"),
  // Synced field: auto-synced, do not modify or delete
  recipient: userProfile("recipient"),
  // Synced field: auto-synced, do not modify or delete
  analysisProgress: text("analysis_progress"),
  // Synced field: auto-synced, do not modify or delete
  quantity: bigint("quantity", { mode: 'number' }),
  // Synced field: auto-synced, do not modify or delete
  snAttachment: text("sn_attachment").array(),
  // Synced field: auto-synced, do not modify or delete
  sender: userProfile("sender"),
  // Synced field: auto-synced, do not modify or delete
  latestUpdateTime: date("latest_update_time"),
  // System field: Creation time (auto-filled, do not modify)
  createdAt: customTimestamptz("_created_at", { precision: 6 }).notNull().default(sql`now()`),
  // System field: Creator (auto-filled, do not modify)
  createdBy: userProfile("_created_by"),
  // System field: Update time (auto-filled, do not modify)
  updatedAt: customTimestamptz("_updated_at", { precision: 6 }).notNull().default(sql`now()`),
  // System field: Updater (auto-filled, do not modify)
  updatedBy: userProfile("_updated_by"),
}, (table) => [
  uniqueIndex("demoRef1040").on(table.id),
  uniqueIndex("demoRef1041").on(table.baseRecordId),
]);

// Synced table: data is auto-synced from external source. Do not rename or delete this table.
export const topIssueSource = pgTable("top_issue_source", {
  id: uuid("id").primaryKey().unique().defaultRandom(),
  // Synced field: auto-synced, do not modify or delete
  baseRecordId: varchar("base_record_id").unique(),
  // Synced field: auto-synced, do not modify or delete
  appDate: customTimestamptz("app_date", { precision: 6 }),
  // Synced field: auto-synced, do not modify or delete
  productName: text("product_name"),
  // Synced field: auto-synced, do not modify or delete
  topIssueDesc: text("top_issue_desc").array(),
  // Synced field: auto-synced, do not modify or delete
  returnRate: numeric("return_rate"),
  // Synced field: auto-synced, do not modify or delete
  originalSound: text("original_sound").array(),
  // Synced field: auto-synced, do not modify or delete
  weekOverview: text("week_overview"),
  // Synced field: auto-synced, do not modify or delete
  improveSn: text("improve_sn"),
  // Synced field: auto-synced, do not modify or delete
  issueStatus: text("issue_status"),
  // Synced field: auto-synced, do not modify or delete
  appRemark: text("app_remark"),
  // Synced field: auto-synced, do not modify or delete
  issueTrendTag: text("issue_trend_tag"),
  // Synced field: auto-synced, do not modify or delete
  feedbackVolume: bigint("feedback_volume", { mode: 'number' }),
  // Synced field: auto-synced, do not modify or delete
  productLine: text("product_line"),
  // Synced field: auto-synced, do not modify or delete
  returnVolume: bigint("return_volume", { mode: 'number' }),
  // Synced field: auto-synced, do not modify or delete
  salesVolume: bigint("sales_volume", { mode: 'number' }),
  // Synced field: auto-synced, do not modify or delete
  issueNature: text("issue_nature"),
  // Synced field: auto-synced, do not modify or delete
  week: text("week"),
  // Synced field: auto-synced, do not modify or delete
  year: text("year"),
  // System field: Creation time (auto-filled, do not modify)
  createdAt: customTimestamptz("_created_at", { precision: 6 }).notNull().default(sql`now()`),
  // System field: Creator (auto-filled, do not modify)
  createdBy: userProfile("_created_by"),
  // System field: Update time (auto-filled, do not modify)
  updatedAt: customTimestamptz("_updated_at", { precision: 6 }).notNull().default(sql`now()`),
  // System field: Updater (auto-filled, do not modify)
  updatedBy: userProfile("_updated_by"),
}, (table) => [
  uniqueIndex("demoRef1042").on(table.id),
  uniqueIndex("demoRef1043").on(table.baseRecordId),
]);

export const systemSettings = pgTable("system_settings", {
  settingKey: text("setting_key").primaryKey(),
  settingValue: jsonb("setting_value").notNull(),
  updatedAt: customTimestamptz("updated_at", { precision: 6 }).notNull().default(sql`CURRENT_TIMESTAMP`),
});

export const syncJobs = pgTable("sync_jobs", {
  id: text("id").primaryKey(),
  sourceType: text("source_type").notNull(),
  sourceId: text("source_id").notNull(),
  sourceName: text("source_name").notNull(),
  status: text("status").notNull(),
  totalCount: integer("total_count").notNull().default(0),
  insertedCount: integer("inserted_count").notNull().default(0),
  updatedCount: integer("updated_count").notNull().default(0),
  skippedCount: integer("skipped_count").notNull().default(0),
  failedCount: integer("failed_count").notNull().default(0),
  sourceRevision: text("source_revision"),
  errorSummary: text("error_summary"),
  startedAt: customTimestamptz("started_at", { precision: 6 }).notNull(),
  finishedAt: customTimestamptz("finished_at", { precision: 6 }),
  createdAt: customTimestamptz("created_at", { precision: 6 }).notNull().default(sql`CURRENT_TIMESTAMP`),
});

export const topIssues = pgTable("top_issues", {
  id: text("id").primaryKey(),
  sourceRecordId: text("source_record_id").unique(),
  yearWeek: text("year_week").notNull(),
  productLine: text("product_line"),
  productId: text("product_id").notNull(),
  issueName: text("issue_name").notNull(),
  issueNature: text("issue_nature"),
  issueStatus: text("issue_status"),
  returnQuantity: integer("return_quantity").notNull().default(0),
  salesQuantity: integer("sales_quantity"),
  weeklySummary: text("weekly_summary"),
  improvementSn: text("improvement_sn"),
  note: text("note"),
  rawPayload: jsonb("raw_payload"),
  createdAt: customTimestamptz("created_at", { precision: 6 }).notNull().default(sql`CURRENT_TIMESTAMP`),
  updatedAt: customTimestamptz("updated_at", { precision: 6 }).notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  uniqueIndex("top_issues_source_record_id_key").on(table.sourceRecordId),
  index("idx_top_issues_week_product").on(table.yearWeek, table.productId),
]);

export const weeklySales = pgTable("weekly_sales", {
  id: text("id").primaryKey(),
  yearWeek: text("year_week").notNull(),
  productId: text("product_id").notNull(),
  sku: text("sku"),
  skuKey: text("sku_key").notNull(),
  salesQuantity: integer("sales_quantity"),
  note: text("note"),
  revision: integer("revision").notNull().default(1),
  enteredBy: text("entered_by"),
  createdAt: customTimestamptz("created_at", { precision: 6 }).notNull().default(sql`CURRENT_TIMESTAMP`),
  updatedAt: customTimestamptz("updated_at", { precision: 6 }).notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  uniqueIndex("weekly_sales_year_week_product_id_sku_key_key").on(table.yearWeek, table.productId, table.skuKey),
]);

export const afterSalesRecords = pgTable("after_sales_records", {
  id: text("id").primaryKey(),
  sourceType: text("source_type").notNull(),
  sourceRecordKey: text("source_record_key").notNull(),
  syncBatchId: text("sync_batch_id").notNull(),
  sourceRevision: text("source_revision"),
  sourceRowNumber: integer("source_row_number"),
  occurredAt: customTimestamptz("occurred_at", { precision: 6 }),
  sourceWeekLabel: text("source_week_label"),
  yearWeek: text("year_week").notNull(),
  yearMonth: text("year_month").notNull(),
  afterSalesType: text("after_sales_type"),
  productModel: text("product_model"),
  productId: text("product_id"),
  sku: text("sku"),
  orderNo: text("order_no"),
  snCode: text("sn_code"),
  platform: text("platform"),
  productLine: text("product_line"),
  returnCategory: text("return_category"),
  returnReason: text("return_reason"),
  actualIssue: text("actual_issue"),
  customerReason: text("customer_reason"),
  packingAt: customTimestamptz("packing_at", { precision: 6 }),
  businessDedupeKey: text("business_dedupe_key"),
  rawPayload: jsonb("raw_payload"),
  createdAt: customTimestamptz("created_at", { precision: 6 }).notNull().default(sql`CURRENT_TIMESTAMP`),
  updatedAt: customTimestamptz("updated_at", { precision: 6 }).notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  uniqueIndex("after_sales_records_source_type_source_record_key_key").on(table.sourceType, table.sourceRecordKey),
  index("idx_after_sales_week_product").on(table.yearWeek, table.productId),
  index("idx_after_sales_month_product").on(table.yearMonth, table.productId),
  index("idx_after_sales_quality").on(table.yearWeek, table.afterSalesType, table.returnCategory),
  index("idx_after_sales_order").on(table.orderNo),
  index("idx_after_sales_sn").on(table.snCode),
]);

export const productAliases = pgTable("product_aliases", {
  id: text("id").primaryKey(),
  productId: text("product_id").notNull(),
  aliasType: text("alias_type").notNull(),
  aliasValue: text("alias_value").notNull(),
  createdAt: customTimestamptz("created_at", { precision: 6 }).notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  uniqueIndex("product_aliases_alias_type_alias_value_key").on(table.aliasType, table.aliasValue),
  foreignKey({
    columns: [table.productId],
    foreignColumns: [products.id],
    name: "product_aliases_product_id_fkey",
  }),
]);

export const products = pgTable("products", {
  id: text("id").primaryKey(),
  name: text("name").notNull().unique(),
  displayOrder: integer("display_order").notNull().default(0),
  productLine: text("product_line").notNull().default('手柄线'),
  enabled: boolean("enabled").notNull().default(true),
  createdAt: customTimestamptz("created_at", { precision: 6 }).notNull().default(sql`CURRENT_TIMESTAMP`),
  updatedAt: customTimestamptz("updated_at", { precision: 6 }).notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  uniqueIndex("products_name_key").on(table.name),
]);

// table aliases
export const afterSalesRecordsTable = afterSalesRecords;
export const productAliasesTable = productAliases;
export const productsTable = products;
export const returnRateSourceTable = returnRateSource;
export const sampleShipmentSourceTable = sampleShipmentSource;
export const syncJobsTable = syncJobs;
export const systemSettingsTable = systemSettings;
export const topIssueSourceTable = topIssueSource;
export const topIssuesTable = topIssues;
export const weeklySalesTable = weeklySales;
