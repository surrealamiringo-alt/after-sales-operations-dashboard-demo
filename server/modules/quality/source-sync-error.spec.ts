import { BadGatewayException, ServiceUnavailableException } from '@nestjs/common';
import { AxiosError, AxiosHeaders } from 'axios';
import { feishuSourceException, sourceSyncException } from './source-sync-error';

describe('source synchronization errors', () => {
  it('preserves the upstream permission code without retaining credentials or the Axios request', () => {
    const config = {
      headers: new AxiosHeaders({ Authorization: 'Bearer private-test-token' }),
    };
    const upstream = new AxiosError('Request failed with status code 400', 'ERR_BAD_REQUEST', config, undefined, {
      status: 400,
      statusText: 'Bad Request',
      headers: {},
      config,
      data: { code: 131006, msg: 'permission denied: node permission denied' },
    });
    const result = sourceSyncException(upstream, '售后主表');
    expect(result).toBeInstanceOf(BadGatewayException);
    expect(result.getStatus()).toBe(502);
    expect(result.message).toContain('131006');
    expect(result.message).toContain('知识库节点的读取权限');
    expect(result.message).toContain('个人账号可查看不代表应用已授权');
    expect(result.cause).toBeUndefined();
    expect(JSON.stringify(result)).not.toContain('private-test-token');
    expect(JSON.stringify(result.getResponse())).not.toContain('Authorization');
  });

  it('handles business errors returned with HTTP 200 in the same way', () => {
    const result = feishuSourceException('售后主表', { code: 131006, msg: 'denied' });
    expect(result.message).toContain('131006');
    expect(result.message).toContain('授予查看权限');
  });

  it('distinguishes source deletion, invalid addresses and network failures', () => {
    expect(feishuSourceException('售后', { code: 131012 }).message).toContain('已删除');
    expect(feishuSourceException('售后', { code: 131013 }).message).toContain('源地址无效');
    const result = sourceSyncException(new AxiosError('timeout', 'ETIMEDOUT'), '售后');
    expect(result).toBeInstanceOf(ServiceUnavailableException);
    expect(result.message).toContain('连接超时');
  });

  it('keeps existing HTTP exceptions and only exposes a short redacted fallback', () => {
    const configured = new ServiceUnavailableException('通道未配置');
    expect(sourceSyncException(configured, '售后')).toBe(configured);
    const result = sourceSyncException(new Error('读取失败 Bearer private-token\nrequest details'), '售后');
    expect(result.message).toContain('[已隐藏]');
    expect(result.message).not.toContain('private-token');
    expect(result.message).not.toContain('request details');
  });
});
