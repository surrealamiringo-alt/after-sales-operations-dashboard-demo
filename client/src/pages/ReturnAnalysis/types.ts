interface ReturnAnalysisFilters {
  weeks: string[];
  products: string[];
  platforms: string[];
  afterSalesTypes: string[];
}

interface ReturnAnalysisPath {
  category: string;
  reason: string;
  actualIssue: string;
}

export type { ReturnAnalysisFilters, ReturnAnalysisPath };
