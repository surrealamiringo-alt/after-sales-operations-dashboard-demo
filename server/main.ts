import { NestFactory } from '@nestjs/core';
import { Logger } from '@nestjs/common';
import { configureApp } from '@lark-apaas/fullstack-nestjs-core';
import { join } from 'path';
import { __express as hbsExpressEngine } from 'hbs';

import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';

async function bootstrap() {
  process.env.MIAODA_STANDALONE = '1';
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    abortOnError: process.env.NODE_ENV !== 'development',
  });
  if (process.env.MIAODA_STANDALONE === '1') {
    app.enableCors({ origin: ['http://localhost:3000','http://127.0.0.1:3000'] });
  } else {
    await configureApp(app, {
      disableSwagger: true,
    });
  }
  const logger = new Logger('Bootstrap');
  const host = '127.0.0.1';
  const port = Number(process.env.SERVER_PORT || '3000');

  // 注册静态资源与视图引擎。独立本地模式不依赖妙搭平台的静态资源模块。
  if (process.env.MIAODA_STANDALONE === '1') {
    app.useStaticAssets(join(process.cwd(), 'dist/client'), { index: false });
  }
  app.setBaseViewsDir(join(process.cwd(), 'dist/client'));
  app.setViewEngine('html');
  app.engine('html', hbsExpressEngine);

  await app.listen(port, host);
  logger.log(`Server running on ${host}:${port}`);
  logger.log(`API endpoints ready at http://${host}:${port}/api`);
}

bootstrap();
