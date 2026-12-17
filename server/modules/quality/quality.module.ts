import { ImprovementHistoryService } from './improvement-history.service';
import { ImprovementHistoryController } from './improvement-history.controller';
import { Module } from '@nestjs/common';
import { HttpModule } from '@nestjs/axios';
import { QualityController } from './quality.controller';
import { QualityService } from './quality.service';
import { QualityStore } from './quality.store';
import { FeishuCliAdapter } from './feishu-cli.adapter';
import { CloudSourceAdapter } from './cloud-source.adapter';
import { QualityAutomationService } from './quality.automation';
import { WarehouseSalesAdapter } from './warehouse-sales.adapter';

@Module({
  imports: [HttpModule],
  controllers: [QualityController, ImprovementHistoryController],
  providers: [
    QualityService,
    ImprovementHistoryService,
    QualityStore,
    FeishuCliAdapter,
    CloudSourceAdapter,
    WarehouseSalesAdapter,
    QualityAutomationService,
  ],
  exports: [QualityService],
})
export class QualityModule {}
