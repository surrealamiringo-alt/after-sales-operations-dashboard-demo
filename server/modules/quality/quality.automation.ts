import { Logger } from '@nestjs/common';
import {
  Automation,
  BindTrigger,
} from '@lark-apaas/fullstack-nestjs-core';
import { QualityService } from './quality.service';
import { AFTER_SALES_SOURCE_IDS } from '@shared/after-sales-sources';

@Automation()
export class QualityAutomationService {
  private readonly logger = new Logger(QualityAutomationService.name);

  constructor(private readonly qualityService: QualityService) {}

  @BindTrigger('weekly-quality-data-sync')
  async syncWeeklyQualityData(): Promise<void> {
    this.logger.log('开始分别同步手柄、B9、BS3、FS68 及猫抖销量');
    // Each source commits independently. An unavailable source is reported
    // after the remaining sources have had a chance to save their updates.
    try {
      await this.qualityService.syncAllSources([...AFTER_SALES_SOURCE_IDS, 'warehouse-sales']);
    } finally {
      await this.qualityService.ensureWeeklyImprovementReport();
    }
    this.logger.log('每周各售后来源及猫抖销量独立同步完成');
  }

  @BindTrigger('weekly-quality-reference-sync')
  async syncWeeklyQualityReferenceData(): Promise<void> {
    this.logger.log('开始执行每周售后辅助数据自动同步');
    await this.qualityService.syncAllSources([
      'base',
      'return-rate-base',
      'sample-shipment-base',
    ]);
    await this.qualityService.ensureWeeklyImprovementReport();
    this.logger.log('每周售后辅助数据自动同步完成');
  }

}
