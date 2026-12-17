import { Body, Controller, Get, Param, Post, Put, Req } from '@nestjs/common';
import { NeedLogin } from '@lark-apaas/fullstack-nestjs-core';
import type { ImprovementHistorySaveRequest } from '@shared/api.interface';
import { ImprovementHistoryService } from './improvement-history.service';

@Controller('api/quality/improvement-history')
export class ImprovementHistoryController {
  constructor(private readonly service: ImprovementHistoryService) {}

  @Get()
  list() { return this.service.list(); }

  @Get('options')
  options() { return this.service.options(); }

  @NeedLogin()
  @Post()
  create(
    @Body() body: ImprovementHistorySaveRequest,
    @Req() req: { userContext?: { userId?: string } },
  ) { return this.service.save(body, req.userContext?.userId ?? ''); }

  @NeedLogin()
  @Put(':id')
  update(
    @Param('id') id: string,
    @Body() body: ImprovementHistorySaveRequest,
    @Req() req: { userContext?: { userId?: string } },
  ) { return this.service.save(body, req.userContext?.userId ?? '', id); }

  @NeedLogin()
  @Post(':id/restore')
  restore(
    @Param('id') id: string,
    @Body() body: { expectedRevision: number; targetRevision: number; reason: string },
    @Req() req: { userContext?: { userId?: string } },
  ) {
    return this.service.restore(id, body.expectedRevision, body.targetRevision, body.reason,
      req.userContext?.userId ?? '');
  }
}
