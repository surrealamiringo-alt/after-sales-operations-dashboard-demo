import {
  BadGatewayException,
  HttpException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { isAxiosError } from 'axios';

interface FeishuSourceError {
  code?: number;
  msg?: string;
}

function safeSummary(value: string): string {
  return value
    .replace(/Bearer\s+[^\s"']+/giu, 'Bearer [已隐藏]')
    .replace(
      /((?:app_secret|appSecret|access_token|tenant_access_token|refresh_token)\s*[=:]\s*)[^\s,;]+/giu,
      '$1[已隐藏]',
    )
    .split('\n')[0]
    .slice(0, 400);
}

export function feishuSourceException(
  sourceName: string,
  payload: FeishuSourceError | undefined,
  httpStatus?: number,
): BadGatewayException {
  const code: number | undefined = payload?.code;
  const context: string = code != null
    ? `飞书错误码 ${code}`
    : httpStatus != null ? `HTTP ${httpStatus}` : '飞书请求失败';
  let reason: string;
  if (code === 131006 || httpStatus === 403) {
    reason = '同步应用缺少源表或知识库节点的读取权限。请源表所有者给同步应用授予查看权限；个人账号可查看不代表应用已授权';
  } else if (code === 131012) {
    reason = '源知识库节点已删除，请核对数据源地址';
  } else if (code === 131013 || code === 131014) {
    reason = '源地址无效或已不属于该知识库，请核对数据源地址';
  } else if (httpStatus === 429 || code === 99991400) {
    reason = '飞书请求过于频繁，请稍后重试';
  } else {
    reason = payload?.msg ? safeSummary(payload.msg) : '源服务暂时不可用，请稍后重试';
  }
  return new BadGatewayException(`${sourceName}同步中断（${context}）：${reason}。`);
}

/** Replace transport errors before they reach logs or API responses. */
export function sourceSyncException(
  error: unknown,
  sourceName: string,
): HttpException {
  if (error instanceof HttpException) return error;
  if (isAxiosError<FeishuSourceError>(error)) {
    if (!error.response) {
      return new ServiceUnavailableException(
        `${sourceName}同步中断：源服务连接超时或网络不可用，请稍后重试。`,
      );
    }
    return feishuSourceException(sourceName, error.response.data, error.response.status);
  }
  const summary: string = error instanceof Error
    ? safeSummary(error.message)
    : '数据源读取或写入未完成，请查看同步记录并重试';
  return new ServiceUnavailableException(`${sourceName}同步中断：${summary}`);
}
