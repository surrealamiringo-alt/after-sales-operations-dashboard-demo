import { Controller, Get, Render, Req } from '@nestjs/common';
import type { Request } from 'express';

@Controller()
export class ViewController {

  @Get(['/', '*'])
  @Render('index')
  async render(@Req() req: Request): Promise<Record<string, string>>  {
    // you can add custom render params here
    const platformData = req.__platform_data__ ?? {};
    return {
      // don't delete this line, it's used by client to get platform info
      __platform__: JSON.stringify(platformData),
      appName: '售后运营看板',
      appDescription: '电商服务板块售后品质分析与问题追踪系统',
      appAvatar: '/favicon.svg',
      currentUrl: req.originalUrl,
      basename: String(platformData.basename ?? '/'),
      csrfToken: String(platformData.csrfToken ?? req.csrfToken ?? ''),
    };
  }
}
