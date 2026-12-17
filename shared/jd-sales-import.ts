import {
  findJdSubModelRule,
  isExcludedMarketplaceSku,
  findProductSubModelRuleByKeyword,
  normalizeJdSku,
  type ProductSubModelRule,
} from './product-submodels';

export type JdSalesImportLine = {
  sku: unknown;
  quantity: unknown;
  descriptions?: unknown[];
};

export type JdSalesImportResult = {
  quantitiesByProduct: Record<string, number>;
  quantitiesBySubModel: Record<string, Record<string, number>>;
  recognizedRowCount: number;
  unknownSkus: string[];
  unmatchedSubModelSkus: string[];
  incompleteProductIds: string[];
};

function importedQuantity(value: unknown) {
  const numeric = Number(
    String(value ?? '')
      .replace(/,/gu, '')
      .trim(),
  );
  return Number.isFinite(numeric) && numeric >= 0 ? Math.floor(numeric) : null;
}

/**
 * Aggregate JD upload rows without silently moving an unresolved SKU into a
 * product's standard model.  Exact SKU rules win; product-scoped name
 * keywords are only a fallback.
 */
export function aggregateJdSalesImport(
  lines: JdSalesImportLine[],
  products: readonly string[],
  skuToProduct: ReadonlyMap<string, string>,
  configured: ProductSubModelRule[] = [],
): JdSalesImportResult {
  const quantitiesByProduct = Object.fromEntries(
    products.map((product) => [product, 0]),
  );
  const quantitiesBySubModel = Object.fromEntries(
    products.map((product) => [product, {}]),
  ) as Record<string, Record<string, number>>;
  const unknownSkus = new Set<string>();
  const unmatchedSubModelSkus = new Set<string>();
  const incompleteProductIds = new Set<string>();
  let recognizedRowCount = 0;

  for (const line of lines) {
    const rawSku = String(line.sku ?? '').trim();
    if (isExcludedMarketplaceSku(rawSku)) { unknownSkus.add(rawSku); continue; }
    const normalizedSku = normalizeJdSku(rawSku);
    const exactRule = findJdSubModelRule(normalizedSku, configured);
    const mappedProductId =
      exactRule?.productId ?? skuToProduct.get(normalizedSku);
    if (!mappedProductId || !products.includes(mappedProductId)) {
      if (rawSku) unknownSkus.add(rawSku);
      continue;
    }
    const quantity = importedQuantity(line.quantity);
    if (quantity == null) continue;

    const keywordRule =
      exactRule ??
      findProductSubModelRuleByKeyword(
        mappedProductId,
        ...(line.descriptions ?? []),
      );
    quantitiesByProduct[mappedProductId] =
      (quantitiesByProduct[mappedProductId] ?? 0) + quantity;
    if (keywordRule?.productId === mappedProductId) {
      quantitiesBySubModel[mappedProductId] ??= {};
      quantitiesBySubModel[mappedProductId][keywordRule.subModel] =
        (quantitiesBySubModel[mappedProductId][keywordRule.subModel] ?? 0) +
        quantity;
    } else {
      incompleteProductIds.add(mappedProductId);
      unmatchedSubModelSkus.add(rawSku || normalizedSku || '空 SKU');
    }
    recognizedRowCount += 1;
  }

  return {
    quantitiesByProduct,
    quantitiesBySubModel,
    recognizedRowCount,
    unknownSkus: [...unknownSkus],
    unmatchedSubModelSkus: [...unmatchedSubModelSkus],
    incompleteProductIds: [...incompleteProductIds],
  };
}
