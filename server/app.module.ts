import { APP_FILTER } from '@nestjs/core';
import { Module } from '@nestjs/common';


import { GlobalExceptionFilter } from './common/filters/exception.filter';
import { QualityModule } from './modules/quality/quality.module';
import { ViewModule } from './modules/view/view.module';


@Module({
  imports: [
    // 妙搭环境启用平台能力；本地独立模式只启动业务 API。

    // ====== @route-section: business-modules START ======
    QualityModule,
    // ====== @route-section: business-modules END ======

    // ⚠️ @route-order: last
    // ViewModule is the fallback route module, must be registered last.
    ViewModule,
  ],
  providers: [
    {
      provide: APP_FILTER,
      useClass: GlobalExceptionFilter,
    },
  ],
})
export class AppModule {}
