import { Injectable, Logger } from '@nestjs/common';
import { createHash } from 'crypto';
import { createServer, type Server } from 'net';
import type { Duplex } from 'stream';
import { Client as PgClient } from 'pg';
import { Client as SshClient } from 'ssh2';
import type {
  WeeklySalesDto,
  WeeklySubModelSalesDto,
} from '@shared/api.interface';
import {
  SUBMODELS_BY_PRODUCT,
  canonicalSubModel,
  findWarehouseSubModelRule,
  type ProductSubModelRule,
} from '@shared/product-submodels';

export type WarehousePlatform = '抖音' | '天猫';

export type WarehouseSalesResult = {
  available: boolean;
  values: Record<WarehousePlatform, WeeklySalesDto>;
  subModelValues: Record<WarehousePlatform, WeeklySubModelSalesDto>;
  subModelAvailable: boolean;
  reason: 'available' | 'not-configured' | 'unavailable';
  recordCount: number;
};

type WarehouseConfig = {
  sshHost: string;
  sshPort: number;
  sshUser: string;
  sshFingerprint: string;
  sshPrivateKey: string;
  postgresHost: string;
  postgresPort: number;
  postgresDatabase: string;
  postgresUser: string;
  postgresPassword: string;
  salesQuery: string;
};

type WarehouseSalesRow = {
  year_week: unknown;
  platform: unknown;
  product_id?: unknown;
  sub_model?: unknown;
  item_code?: unknown;
  sales_quantity: unknown;
};

const CACHE_TTL_MS = 5 * 60 * 1000;
const CONNECTION_TIMEOUT_MS = 8000;
const RETRY_DELAY_MS = 350;
const EMPTY_VALUES: Record<WarehousePlatform, WeeklySalesDto> = {
  抖音: {},
  天猫: {},
};
const EMPTY_SUB_MODEL_VALUES: Record<
  WarehousePlatform,
  WeeklySubModelSalesDto
> = {
  抖音: {},
  天猫: {},
};
export const WAREHOUSE_SALES_QUERY = `
SELECT
  to_char(business_date, 'IYYY-"W"IW') AS year_week,
  channel_l1 AS platform,
  goods_no AS item_code,
  SUM(outbound_qty) AS sales_quantity
FROM demo_outbound
WHERE to_char(business_date, 'IYYY-"W"IW') = ANY($1::text[])
  AND channel_l1 = ANY($2::text[])
  AND cardinality($3::text[]) > 0
GROUP BY 1, 2, 3
`;
const PRODUCT_ALIASES = new Map<string, string>([
  ['GPA6', 'GPA6'],
  ['八爪鱼6', 'GPA6'],
  ['GPA6PRO', 'GPA6PRO'],
  ['八爪鱼6PRO', 'GPA6PRO'],
  ['F5PRO', 'F5PRO'],
  ['黑武士5PRO', 'F5PRO'],
  ['FP4', 'FP4'],
  ['冰原狼4', 'FP4'],
  ['F5S', 'F5S'],
  ['黑武士5S', 'F5S'],
  ['F5SP', 'F5SP'],
  ['F5SPRO', 'F5SP'],
  ['黑武士5SP', 'F5SP'],
  ['黑武士5SPRO', 'F5SP'],
  ['K5', 'K5'],
  ['八爪鱼5', 'K5'],
  ['M1', 'M1'],
  ['沙漠狐', 'M1'],
]);
const PRODUCT_QUERY_ALIASES: Record<string, string[]> = {
  GPA6: ['GPA6', '八爪鱼6'],
  GPA6PRO: ['GPA6PRO', '八爪鱼6Pro'],
  F5PRO: ['F5PRO', '黑武士5PRO'],
  FP4: ['FP4', '冰原狼4'],
  F5S: ['F5S', '黑武士5S'],
  F5SP: ['F5SP', 'F5SPro', '黑武士5SP', '黑武士5SPro'],
  K5: ['K5', '八爪鱼5'],
  M1: ['M1', '沙漠狐'],
};

function normalizeProduct(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const normalized = value
    .normalize('NFKC')
    .trim()
    .replace(/\s+/gu, '')
    .toLocaleUpperCase();
  return PRODUCT_ALIASES.get(normalized) ?? null;
}

function normalizeFingerprint(value: string): string {
  return value
    .replace(/^SHA256:/iu, '')
    .replace(/=+$/u, '')
    .trim();
}


function warehouseErrorLabel(error: unknown): string {
  if (!(error instanceof Error)) return 'UnknownError';
  const code = Reflect.get(error, 'code');
  if (typeof code === 'string' && code.trim()) return code;
  return error.message || error.name;
}

function isTransientWarehouseError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  const code = Reflect.get(error, 'code');
  const details = [
    error.name,
    error.message,
    typeof code === 'string' ? code : '',
  ].join(' ');
  return /WarehouseConnectionTimeout|timeout|timed out|ECONNRESET|ECONNREFUSED|EPIPE|ENETUNREACH|EHOSTUNREACH|ETIMEDOUT|connection terminated/iu.test(
    details,
  );
}

@Injectable()
export class WarehouseSalesAdapter {
  private readonly logger = new Logger(WarehouseSalesAdapter.name);
  private readonly cache = new Map<
    string,
    { expiresAt: number; result: WarehouseSalesResult }
  >();

  async getWeeklySales(
    weeks: string[],
    platforms: WarehousePlatform[],
    products: string[],
    configured: ProductSubModelRule[] = [],
  ): Promise<WarehouseSalesResult> {
    return this.loadWeeklySales(weeks, platforms, products, false, configured);
  }

  async refreshWeeklySales(
    weeks: string[],
    platforms: WarehousePlatform[],
    products: string[],
    configured: ProductSubModelRule[] = [],
  ): Promise<WarehouseSalesResult> {
    return this.loadWeeklySales(weeks, platforms, products, true, configured);
  }

  private async loadWeeklySales(
    weeks: string[],
    platforms: WarehousePlatform[],
    products: string[],
    forceRefresh: boolean,
    configured: ProductSubModelRule[],
  ): Promise<WarehouseSalesResult> {
    const selectedWeeks = [...new Set(weeks)].sort();
    const selectedPlatforms = [
      ...new Set(platforms),
    ].sort() as WarehousePlatform[];
    const selectedProducts = [...new Set(products)].sort();
    const cacheKey = [
      selectedWeeks.join(','),
      selectedPlatforms.join(','),
      selectedProducts.join(','),
      JSON.stringify(configured),
    ].join('|');
    const cached = this.cache.get(cacheKey);
    if (!forceRefresh && cached && cached.expiresAt > Date.now()) {
      return cached.result;
    }

    const config = this.readConfig();
    if (!config) {
      return {
        available: false,
        values: structuredClone(EMPTY_VALUES),
        subModelValues: structuredClone(EMPTY_SUB_MODEL_VALUES),
        subModelAvailable: false,
        reason: 'not-configured',
        recordCount: 0,
      };
    }

    try {
      const rows = await this.querySalesWithRetry(
        config,
        selectedWeeks,
        selectedPlatforms,
        selectedProducts,
      );
      const built = this.buildValues(
        rows,
        selectedWeeks,
        selectedPlatforms,
        selectedProducts,
        configured,
      );
      const result: WarehouseSalesResult = {
        available: true,
        values: built.values,
        subModelValues: built.subModelValues,
        subModelAvailable: built.subModelAvailable,
        reason: 'available',
        recordCount: rows.length,
      };
      this.cache.set(cacheKey, {
        expiresAt: Date.now() + CACHE_TTL_MS,
        result,
      });
      return result;
    } catch (error) {
      this.logger.warn(
        `模拟出库数据 销量读取失败，已按数据源不可用降级：${warehouseErrorLabel(
          error,
        )}`,
      );
      return {
        available: false,
        values: structuredClone(EMPTY_VALUES),
        subModelValues: structuredClone(EMPTY_SUB_MODEL_VALUES),
        subModelAvailable: false,
        reason: 'unavailable',
        recordCount: 0,
      };
    }
  }

  private async querySalesWithRetry(
    config: WarehouseConfig,
    weeks: string[],
    platforms: WarehousePlatform[],
    products: string[],
  ): Promise<WarehouseSalesRow[]> {
    try {
      return await this.querySales(config, weeks, platforms, products);
    } catch (error) {
      if (!isTransientWarehouseError(error)) throw error;
      this.logger.warn(
        `模拟出库数据 销量读取遇到短暂连接故障，正在自动重试：${warehouseErrorLabel(error)}`,
      );
      await new Promise<void>((resolve) => {
        setTimeout(resolve, RETRY_DELAY_MS);
      });
      return this.querySales(config, weeks, platforms, products);
    }
  }

  private readConfig(): WarehouseConfig | null {
    const salesQuery = WAREHOUSE_SALES_QUERY;
    const sshPrivateKeyBase64 =
      process.env.DEMO_DW_SSH_PRIVATE_KEY_B64?.trim();
    const values = [
      process.env.DEMO_DW_SSH_HOST,
      process.env.DEMO_DW_SSH_USER,
      process.env.DEMO_DW_SSH_HOST_FINGERPRINT,
      sshPrivateKeyBase64,
      process.env.DEMO_DW_POSTGRES_HOST,
      process.env.DEMO_DW_POSTGRES_DATABASE,
      process.env.DEMO_DW_POSTGRES_USER,
      process.env.DEMO_DW_POSTGRES_PASSWORD,
      salesQuery,
    ];
    if (values.some((value) => !value)) return null;

    const sshPort = Number(process.env.DEMO_DW_SSH_PORT ?? 22);
    const postgresPort = Number(
      process.env.DEMO_DW_POSTGRES_PORT ?? 5432,
    );
    if (!Number.isInteger(sshPort) || !Number.isInteger(postgresPort)) {
      return null;
    }

    return {
      sshHost: process.env.DEMO_DW_SSH_HOST as string,
      sshPort,
      sshUser: process.env.DEMO_DW_SSH_USER as string,
      sshFingerprint: normalizeFingerprint(
        process.env.DEMO_DW_SSH_HOST_FINGERPRINT as string,
      ),
      sshPrivateKey: Buffer.from(
        sshPrivateKeyBase64 as string,
        'base64',
      ).toString('utf8'),
      postgresHost: process.env.DEMO_DW_POSTGRES_HOST as string,
      postgresPort,
      postgresDatabase: process.env.DEMO_DW_POSTGRES_DATABASE as string,
      postgresUser: process.env.DEMO_DW_POSTGRES_USER as string,
      postgresPassword: process.env.DEMO_DW_POSTGRES_PASSWORD as string,
      salesQuery: salesQuery as string,
    };
  }

  private querySales(
    config: WarehouseConfig,
    weeks: string[],
    platforms: WarehousePlatform[],
    products: string[],
  ): Promise<WarehouseSalesRow[]> {
    return new Promise((resolve, reject) => {
      const ssh = new SshClient();
      let proxy: Server | undefined;
      let settled = false;
      const timeout = setTimeout(() => {
        finish(() => reject(new Error('WarehouseConnectionTimeout')));
      }, CONNECTION_TIMEOUT_MS);
      const finish = (action: () => void) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        proxy?.close();
        ssh.end();
        action();
      };

      ssh.once('ready', () => {
        proxy = createServer((socket) => {
          socket.on('error', () => undefined);
          ssh.forwardOut(
            socket.localAddress ?? '127.0.0.1',
            socket.localPort ?? 0,
            config.postgresHost,
            config.postgresPort,
            (tunnelError: Error | undefined, stream: Duplex) => {
              if (tunnelError) {
                socket.destroy(tunnelError);
                return;
              }
              stream.once('error', (error) => socket.destroy(error));
              socket.once('close', () => stream.end());
              socket.pipe(stream).pipe(socket);
            },
          );
        });
        proxy.once('error', (error) => finish(() => reject(error)));
        proxy.listen(0, '127.0.0.1', () => {
          const address = proxy?.address();
          if (!address || typeof address === 'string') {
            finish(() => reject(new Error('WarehouseProxyUnavailable')));
            return;
          }
          const postgres = new PgClient({
            host: '127.0.0.1',
            port: address.port,
            user: config.postgresUser,
            password: config.postgresPassword,
            database: config.postgresDatabase,
            connectionTimeoutMillis: CONNECTION_TIMEOUT_MS,
            query_timeout: CONNECTION_TIMEOUT_MS,
            statement_timeout: CONNECTION_TIMEOUT_MS,
          });
          void this.runReadOnlyQuery(
            postgres,
            config.salesQuery,
            weeks,
            platforms,
            products,
          ).then(
            (rows) => finish(() => resolve(rows)),
            (queryError: unknown) => finish(() => reject(queryError)),
          );
        });
      });
      ssh.once('error', (error: Error) => {
        finish(() => reject(error));
      });
      ssh.connect({
        host: config.sshHost,
        port: config.sshPort,
        username: config.sshUser,
        privateKey: config.sshPrivateKey,
        readyTimeout: CONNECTION_TIMEOUT_MS,
        keepaliveInterval: 3000,
        hostVerifier: (key: Buffer) =>
          normalizeFingerprint(
            createHash('sha256').update(key).digest('base64'),
          ) === config.sshFingerprint,
      });
    });
  }

  private async runReadOnlyQuery(
    postgres: PgClient,
    query: string,
    weeks: string[],
    platforms: WarehousePlatform[],
    products: string[],
  ): Promise<WarehouseSalesRow[]> {
    await postgres.connect();
    try {
      await postgres.query('BEGIN READ ONLY');
      const result = await postgres.query<WarehouseSalesRow>(query, [
        weeks,
        platforms,
        products.flatMap(
          (product) => PRODUCT_QUERY_ALIASES[product] ?? [product],
        ),
      ]);
      await postgres.query('ROLLBACK');
      return result.rows;
    } catch (error) {
      await postgres.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      await postgres.end().catch(() => undefined);
    }
  }

  private buildValues(
    rows: WarehouseSalesRow[],
    weeks: string[],
    platforms: WarehousePlatform[],
    products: string[],
    configured: ProductSubModelRule[] = [],
  ): {
    values: Record<WarehousePlatform, WeeklySalesDto>;
    subModelValues: Record<WarehousePlatform, WeeklySubModelSalesDto>;
    subModelAvailable: boolean;
  } {
    const values = structuredClone(EMPTY_VALUES);
    const subModelValues = structuredClone(EMPTY_SUB_MODEL_VALUES);
    const configuredMaterials = new Map(configured.flatMap((rule) =>
      rule.warehouseItemCodes.map((code) => [code, rule] as const),
    ));
    const configuredByProduct = new Map(configured.map((rule) => [rule.productId, rule]));
    const coveredWeeks = new Set(
      rows.map((row) => `${row.platform}|${row.year_week}`),
    );
    platforms.forEach((platform) => {
      weeks.forEach((week) => {
        // An entirely absent platform-week means the warehouse has not loaded
        // that period yet. Do not report its sales as a real zero.
        if (!coveredWeeks.has(`${platform}|${week}`)) return;
        values[platform][week] = Object.fromEntries(
          products.filter((product) => !configuredByProduct.has(product) ||
            configured.some((rule) => rule.productId === product && rule.warehouseItemCodes.length))
            .map((product) => [product, 0]),
        );
        subModelValues[platform][week] = Object.fromEntries(
          products.map((product) => [
            product,
            Object.fromEntries(
              [...(SUBMODELS_BY_PRODUCT[product] ?? []),
                ...configured.filter((rule) => rule.productId === product && rule.warehouseItemCodes.length)
                  .map((rule) => rule.subModel)].map((subModel) => [
                subModel,
                0,
              ]),
            ),
          ]),
        );
      });
    });
    // loadWeeklySales only accepts the bundled item_code query or an override
    // that explicitly exposes item_code/sub_model, so a returned zero is a
    // real zero rather than an unknown variant split.
    const subModelAvailable = true;
    rows.forEach((row) => {
      const platform = row.platform;
      const week = row.year_week;
      const itemRule = findWarehouseSubModelRule(row.item_code) ??
        configuredMaterials.get(String(row.item_code ?? '').trim().toUpperCase());
      const product = itemRule?.productId ?? normalizeProduct(row.product_id);
      const rawSubModel =
        itemRule?.subModel ??
        (product && typeof row.sub_model === 'string'
          ? canonicalSubModel(product, row.sub_model, configured)
          : '');
      const quantity = Number(row.sales_quantity);
      if (
        (platform !== '抖音' && platform !== '天猫') ||
        typeof week !== 'string' ||
        !weeks.includes(week) ||
        !platforms.includes(platform) ||
        !product ||
        !products.includes(product) ||
        !Number.isFinite(quantity)
      ) {
        return;
      }
      const current = values[platform][week]?.[product] ?? 0;
      values[platform][week][product] = current + quantity;
      if (rawSubModel) {
        subModelValues[platform][week] ??= {};
        subModelValues[platform][week][product] ??= {};
        const currentSubModel =
          subModelValues[platform][week][product][rawSubModel] ?? 0;
        subModelValues[platform][week][product][rawSubModel] =
          currentSubModel + quantity;
      }
    });
    return { values, subModelValues, subModelAvailable };
  }
}
