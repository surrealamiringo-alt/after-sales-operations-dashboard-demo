import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Res,
} from '@nestjs/common';
import { NeedLogin } from '@lark-apaas/fullstack-nestjs-core';
import type { Response } from 'express';
import type {
  ProductIssueProgressRequest,
  ProductMappingPatchRequest,
  ProductMappingSaveRequest,
  ProductMappingUpsertRequest,
  CreateCatalogProductRequest,
  RefurbIssueMappingUpsertRequest,
  ReturnRateImportRequest,
  TicketEfficiencyPublishRequest,
  TopIssueDto,
  WeeklySalesSaveRequest,
} from '@shared/api.interface';
import { QualityService } from './quality.service';

@Controller('api/quality')
export class QualityController {
  constructor(private readonly qualityService: QualityService) {}

  @Get('bootstrap')
  async getBootstrap() {
    await this.qualityService.refreshAfterSalesSources();
    return this.qualityService.getBootstrap();
  }

  @Get('analytics/records')
  async getAnalyticsRecords(@Query('weeks') weeks?: string) {
    await this.qualityService.refreshAfterSalesSources();
    return this.qualityService.getAnalyticsRecords(
      weeks?.split(',').filter(Boolean),
    );
  }

  @Get('analysis/top-issues')
  getTopIssueTrend(
    @Query('weeks') weeks?: string,
    @Query('month') month?: string,
    @Query('products') products?: string,
    @Query('platform') platform?: string,
    @Query('sku') sku?: string,
    @Query('limit') limit?: string,
  ) {
    return this.qualityService.getTopIssueTrend(
      weeks?.split(',').filter(Boolean),
      month,
      products?.split(',').filter(Boolean),
      platform,
      limit ? Number(limit) : undefined,
      sku,
    );
  }

  @Get('analysis/return-hierarchy')
  getReturnHierarchyAnalysis(
    @Query('weeks') weeks?: string,
    @Query('products') products?: string,
    @Query('platforms') platforms?: string,
    @Query('afterSalesTypes') afterSalesTypes?: string,
  ) {
    return this.qualityService.getReturnHierarchyAnalysis({
      weeks: weeks?.split(',').filter(Boolean) ?? [],
      products: products?.split(',').filter(Boolean),
      platforms: platforms?.split(',').filter(Boolean),
      afterSalesTypes: afterSalesTypes?.split(',').filter(Boolean),
    });
  }

  @Get('analysis/return-rate-trend')
  getReturnRateTrend(@Query('products') products?: string) {
    return this.qualityService.getReturnRateTrend(
      products?.split(',').filter(Boolean),
    );
  }

  @Get('analysis/return-rate-snapshot')
  getReturnRateSnapshot(
    @Query('week') week?: string,
    @Query('periodDays') periodDays?: string,
    @Query('dimension') dimension?: string,
    @Query('product') product?: string,
    @Query('subModel') subModel?: string,
  ) {
    return this.qualityService.getReturnRateSnapshot({
      week,
      periodDays: periodDays ? Number(periodDays) : undefined,
      dimension,
      product,
      subModel,
    });
  }

  @NeedLogin()
  @Post('analysis/return-rate-imports')
  importReturnRatePeriod(@Body() payload: ReturnRateImportRequest) {
    return this.qualityService.importReturnRatePeriod(payload);
  }

  @Get('analysis/refurb-comparison')
  getRefurbComparison(
    @Query('weeks') weeks?: string,
    @Query('products') products?: string,
    @Query('sku') sku?: string,
    @Query('category') category?: string,
  ) {
    return this.qualityService.getRefurbComparison({
      weeks: weeks?.split(',').filter(Boolean),
      products: products?.split(',').filter(Boolean),
      sku,
      category,
    });
  }

  @NeedLogin()
  @Post('analysis/refurb-issue-mappings')
  saveRefurbIssueMapping(@Body() payload: RefurbIssueMappingUpsertRequest) {
    return this.qualityService.saveRefurbIssueMapping(payload);
  }

  @Get('analysis/sn-risk')
  getSnRiskAnalysis(
    @Query('weeks') weeks?: string,
    @Query('products') products?: string,
    @Query('returnCategories') returnCategories?: string,
  ) {
    return this.qualityService.getSnRiskAnalysis(
      weeks?.split(',').filter(Boolean),
      products?.split(',').filter(Boolean),
      returnCategories?.split(',').filter(Boolean),
    );
  }

  @Get('records')
  async getAfterSalesRecords(
    @Query()
    query: {
      page?: string;
      pageSize?: string;
      week?: string;
      weeks?: string;
      product?: string;
      products?: string;
      productModel?: string;
      sku?: string;
      afterSalesType?: string;
      afterSalesTypes?: string;
      platform?: string;
      platforms?: string;
      returnCategory?: string;
      returnCategories?: string;
      returnReason?: string;
      actualIssue?: string;
      productionBatch?: string;
      keyword?: string;
      dateFrom?: string;
      dateTo?: string;
      sortBy?: string;
      sortOrder?: 'asc' | 'desc';
      standardOnly?: string;
      trackingOnly?: string;
    },
  ) {
    await this.qualityService.refreshAfterSalesSources();
    return this.qualityService.getAfterSalesRecords(query);
  }

  @Get('post-improvement/issue-options')
  getPostImprovementIssueOptions(@Query('product') product: string) {
    return this.qualityService.getPostImprovementIssueOptions(product);
  }

  @Get('post-improvement/returns')
  getPostImprovementReturns(
    @Query() query: {
      product: string;
      issue: string;
      improvementWeek: string;
      page?: string;
      pageSize?: string;
    },
  ) {
    return this.qualityService.getPostImprovementReturns(query);
  }

  @Get('records/export')
  exportAfterSalesRecords(
    @Query()
    query: {
      week?: string;
      product?: string;
      productModel?: string;
      sku?: string;
      afterSalesType?: string;
      platform?: string;
      returnCategory?: string;
      returnReason?: string;
      keyword?: string;
      dateFrom?: string;
      dateTo?: string;
    },
    @Res() response: Response,
  ) {
    const result = this.qualityService.exportAfterSalesRecords(query);
    const date = new Date().toISOString().slice(0, 10);
    response.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    response.setHeader(
      'Content-Disposition',
      `attachment; filename*=UTF-8''${encodeURIComponent(`售后明细-${date}.xlsx`)}`,
    );
    response.setHeader('X-Export-Count', String(result.count));
    response.send(result.buffer);
  }

  @Get('filters')
  async getFilterOptions() {
    await this.qualityService.refreshAfterSalesSources();
    return this.qualityService.getFilterOptions();
  }

  @Get('product-mappings')
  getProductMappings() {
    return this.qualityService.getProductMappings();
  }

  @NeedLogin()
  @Post('catalog-products')
  createCatalogProduct(@Body() payload: CreateCatalogProductRequest) {
    return this.qualityService.createCatalogProduct(payload);
  }

  @NeedLogin()
  @Put('product-mappings')
  saveProductMappings(@Body() payload: ProductMappingSaveRequest) {
    return this.qualityService.saveProductMappings(payload);
  }

  @NeedLogin()
  @Post('product-mappings')
  createProductMapping(@Body() payload: ProductMappingUpsertRequest) {
    return this.qualityService.createProductMapping(payload);
  }

  @NeedLogin()
  @Patch('product-mappings/:mappingId')
  updateProductMapping(
    @Param('mappingId') mappingId: string,
    @Body() patch: ProductMappingPatchRequest,
  ) {
    return this.qualityService.updateProductMapping(mappingId, patch);
  }

  @NeedLogin()
  @Delete('product-mappings/:mappingId')
  deleteProductMapping(@Param('mappingId') mappingId: string) {
    return this.qualityService.deleteProductMapping(mappingId);
  }

  @Get('sample-shipments')
  getSampleShipmentRecords(
    @Query()
    query: {
      page?: string;
      pageSize?: string;
      product?: string;
      issueType?: string;
      sender?: string;
      recipient?: string;
      keyword?: string;
      dateFrom?: string;
      dateTo?: string;
      sortBy?: string;
      sortOrder?: 'asc' | 'desc';
    },
  ) {
    return this.qualityService.getSampleShipmentRecords(query);
  }

  @Get('sample-shipments/filters')
  getSampleShipmentFilterOptions() {
    return this.qualityService.getSampleShipmentFilterOptions();
  }

  @Get('sample-shipments/:recordId/source-link')
  getSampleShipmentRecordLink(@Param('recordId') recordId: string) {
    return this.qualityService.getSampleShipmentRecordLink(recordId);
  }

  @Get('sample-shipments/:recordId/attachments/:fileToken')
  async downloadSampleShipmentAttachment(
    @Param('recordId') recordId: string,
    @Param('fileToken') fileToken: string,
    @Res() response: Response,
  ) {
    const result = await this.qualityService.downloadSampleShipmentAttachment(
      recordId,
      fileToken,
    );
    response.setHeader('Content-Type', result.contentType);
    response.setHeader(
      'Content-Disposition',
      `inline; filename*=UTF-8''${encodeURIComponent(result.name)}`,
    );
    response.send(result.buffer);
  }

  @Get('dashboard/monthly')
  getMonthlyDashboard(
    @Query('month') month: string,
    @Query('products') products?: string,
    @Query('platform') platform?: string,
    @Query('sku') sku?: string,
  ) {
    return this.qualityService.getMonthlyDashboard(
      month,
      products?.split(',').filter(Boolean),
      platform,
      sku,
    );
  }

  @Get('analysis/product')
  getProductAnalysis(
    @Query('product') product: string,
    @Query('week') week: string,
    @Query('weeks') weeks?: string,
    @Query('month') month?: string,
    @Query('platform') platform?: string,
  ) {
    return this.qualityService.getProductAnalysis(
      product,
      week,
      weeks?.split(',').filter(Boolean),
      month,
      platform,
    );
  }

  @Get('dashboard/weekly')
  getWeeklyDashboard(
    @Query('weeks') weeks?: string,
    @Query('week') legacyWeek?: string,
    @Query('products') products?: string,
    @Query('platform') platform?: string,
    @Query('returnCategory') returnCategory?: string,
    @Query('sku') sku?: string,
  ) {
    return this.qualityService.getWeeklyDashboard(
      weeks?.split(',').filter(Boolean) ?? (legacyWeek ? [legacyWeek] : []),
      products?.split(',').filter(Boolean),
      platform,
      returnCategory,
      sku,
    );
  }

  @Get('dashboard/ticket-efficiency')
  getTicketEfficiencyDashboard(@Query('week') week?: string) {
    return this.qualityService.getTicketEfficiencyDashboard(week);
  }

  @NeedLogin()
  @Post('dashboard/ticket-efficiency/publish')
  publishTicketEfficiencyBrief(
    @Body() payload: TicketEfficiencyPublishRequest,
  ) {
    return this.qualityService.publishTicketEfficiencyBrief(payload);
  }

  @Get('sales/weekly')
  getWeeklySales(@Query('week') week: string) {
    return this.qualityService.getWeeklySales(week);
  }

  @Get('improvement-reports/weekly')
  getWeeklyImprovementReports() {
    return this.qualityService.getWeeklyImprovementReports();
  }

  @Get('improvement-reports/runs')
  getWeeklyImprovementRuns() {
    return this.qualityService.getWeeklyImprovementRuns();
  }

  @Post('improvement-reports/weekly')
  generateWeeklyImprovementReport(@Body() payload?: { week?: string }) {
    return this.qualityService.generateWeeklyImprovementReport(payload?.week);
  }

  @Post('improvement-reports/weekly/backfill')
  backfillWeeklyImprovementReports(@Body() payload?: { beforeWeek?: string }) {
    return this.qualityService.backfillWeeklyImprovementReports(
      payload?.beforeWeek,
    );
  }

  @Put('sales/weekly/:week')
  saveWeeklySales(
    @Param('week') week: string,
    @Body() payload: WeeklySalesSaveRequest,
  ) {
    return this.qualityService.saveWeeklySales(week, payload);
  }

  @Patch('issues/:issueId')
  updateIssue(
    @Param('issueId') issueId: string,
    @Body() patch: Partial<TopIssueDto>,
  ) {
    return this.qualityService.updateIssue(issueId, patch);
  }

  @Put('issues/progress')
  saveIssueProgress(@Body() payload: ProductIssueProgressRequest) {
    return this.qualityService.saveIssueProgress(payload);
  }

  @Post('sync/:sourceId')
  syncSource(@Param('sourceId') sourceId: string) {
    return this.qualityService.syncSource(sourceId);
  }
}
