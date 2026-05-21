# Rush SDK - 企业级请求封装

## 核心特性

### 1. 用户权限管理
- 细粒度权限控制（User/Role/Group/System）
- 权限作用域（Global/Resource/Action/Data）
- 权限条件验证
- 权限过期机制
- 权限缓存

### 2. 数据权限
- 字段级权限控制
- 操作级别限制（读/写/删/改）
- 数据验证规则
- 数据过滤器
- 类型、长度、模式验证

### 3. 队列跳跃与异常检验
- 多级 rush 级别（Critical/High/Normal/Low）
- 优先级队列计算
- 位置预估
- 等待时间计算
- 依赖关系处理

### 4. 格式兼容与乱码处理
- 自动编码检测
- 多编码支持（UTF-8/GBK/GB2312/BIG5）
- 常见乱码自动修复
- Unicode 规范化（NFC/NFD/NFKC/NFKD）
- 数据类型验证

### 5. 参数安全与攻击防护
- SQL 注入检测
- XSS 防护
- 命令注入防护
- 路径遍历检测
- CSRF 保护
- 参数白名单/黑名单
- 请求大小限制

### 6. 异常存储与重试机制
- 本地错误持久化
- IndexedDB/LocalStorage 支持
- 自动重试逻辑
- 可配置重试次数和延迟
- 错误统计与分析

### 7. 备份方案
- 多端点支持
- 健康检查
- 熔断器模式
- 自动故障转移
- 手动故障恢复

### 8. 本地缓存
- 多级缓存策略
- 内存/LocalStorage/IndexedDB
- TTL 自动过期
- LRU 淘汰
- 压缩支持

### 9. 端侧配置回传
- 客户端信息收集
- 性能指标
- 错误追踪
- 安全事件
- 请求统计

## 安装

```bash
npm install @foundation/rush-sdk
# 或
yarn add @foundation/rush-sdk
# 或
pnpm add @foundation/rush-sdk
```

## 快速开始

```typescript
import { createRushClient } from '@foundation/rush-sdk';

const client = createRushClient({
  baseURL: 'https://api.example.com',
  timeout: 30000,
  retryAttempts: 3,
  enableCache: true,
  enableTelemetry: true,
  securityLevel: 'high',
});

const response = await client.get('/users/123');
console.log(response.data);
```

## 高级配置

```typescript
const client = createRushClient({
  baseURL: 'https://api.example.com',
  timeout: 60000,
  retryAttempts: 5,
  retryDelay: 2000,
  enableCache: true,
  cacheTTL: 600000,
  enableBackup: true,
  backupURL: 'https://backup.example.com',
  enableTelemetry: true,
  securityLevel: 'high',
  tokenRefreshURL: 'https://auth.example.com/refresh',
  onError: (error) => {
    console.error('Request failed:', error);
  },
  onRetry: (attempt, error) => {
    console.log(`Retrying: attempt ${attempt}`);
  },
  onFallback: (reason) => {
    console.log('Using backup endpoint');
  },
});
```

## 权限管理

```typescript
const permissions = [
  {
    id: 'user_read',
    name: 'read_users',
    type: 'role',
    scope: 'action',
    action: 'read',
    expiresAt: Date.now() + 3600000,
  },
];

await client.setPermissions(permissions);

const request = {
  url: '/users',
  method: 'POST',
  permissions: [permissions[0]],
};
```

## 数据权限

```typescript
const dataPermissions = [
  {
    field: 'email',
    operations: ['read', 'write'],
    validation: {
      required: true,
      type: 'string',
      pattern: /^[^\s@]+@[^\s@]+\.[^\s@]+$/,
    },
  },
];

await client.setDataPermissions(dataPermissions);
```

## Rush 队列跳跃

```typescript
const validation = await client.validateQueueJump({
  requestId: 'req_12345',
  rushLevel: 'critical',
  userPriority: 85,
});

if (validation.valid) {
  const response = await client.post('/rush/purchase', data, {
    rushLevel: 'critical',
    enableQueueJump: true,
  });
}
```

## 错误处理

```typescript
try {
  const response = await client.get('/critical-data');
} catch (error) {
  const rushError = error as RushError;
  
  if (rushError.securityIssues?.length) {
    console.error('Security issues:', rushError.securityIssues);
  }
  
  if (rushError.permissionIssues?.length) {
    console.error('Permission issues:', rushError.permissionIssues);
  }
  
  await client.errorStorage.store(rushError);
}
```

## 重试失败请求

```typescript
const errors = await client.getStoredErrors(10);
if (errors.length > 0) {
  const response = await client.retryError(errors[0].requestId);
}
```

## 拦截器

```typescript
client.addRequestInterceptor(async (config) => {
  config.headers['X-Custom-Header'] = 'value';
  return config;
});

client.addResponseInterceptor(async (response) => {
  console.log('Response received:', response.status);
  return response;
});

client.addErrorInterceptor(async (error) => {
  if (error.code === 'UNAUTHORIZED') {
    await refreshToken();
  }
  return error;
});
```

## 性能监控

```typescript
const metrics = await client.getMetrics();
console.log('Request count:', metrics.requestMetrics.totalRequests);
console.log('Success rate:', metrics.requestMetrics.successfulRequests / metrics.requestMetrics.totalRequests);
console.log('Average response time:', metrics.requestMetrics.averageResponseTime);
console.log('Cache hit rate:', getCacheHitRate());
```

## API 参考

### RushConfig
- `baseURL`: string - 基础 URL
- `timeout`: number - 请求超时（毫秒）
- `retryAttempts`: number - 重试次数
- `retryDelay`: number - 重试延迟（毫秒）
- `enableCache`: boolean - 启用缓存
- `cacheTTL`: number - 缓存 TTL（毫秒）
- `enableBackup`: boolean - 启用备份
- `backupURL`: string - 备份 URL
- `enableTelemetry`: boolean - 启用遥测
- `securityLevel`: 'high' | 'medium' | 'low' - 安全级别
- `tokenRefreshURL`: string - Token 刷新 URL
- `onError`: (error: RushError) => void - 错误回调
- `onRetry`: (attempt: number, error: Error) => void - 重试回调
- `onFallback`: (reason: string) => void - 故障转移回调

### RushRequest
- `url`: string - 请求 URL
- `method`: 'GET' | 'POST' | 'PUT' | 'DELETE' | 'PATCH'
- `data`: any - 请求数据
- `params`: Record<string, any> - URL 参数
- `headers`: Record<string, string> - 请求头
- `permissions`: Permission[] - 权限列表
- `dataPermissions`: DataPermission[] - 数据权限
- `rushLevel`: 'critical' | 'high' | 'normal' | 'low' - Rush 级别
- `enableQueueJump`: boolean - 启用队列跳跃
- `bypassCache`: boolean - 绕过缓存
- `securityContext`: SecurityContext - 安全上下文

### RushResponse
- `success`: boolean - 是否成功
- `data`: any - 响应数据
- `status`: number - HTTP 状态码
- `statusText`: string - 状态文本
- `requestId`: string - 请求 ID
- `timestamp`: number - 时间戳
- `responseTime`: number - 响应时间
- `cacheHit`: boolean - 是否命中缓存
- `fromBackup`: boolean - 是否来自备份

### RushError
- `code`: string - 错误码
- `message`: string - 错误消息
- `status`: number - HTTP 状态码
- `requestId`: string - 请求 ID
- `timestamp`: number - 时间戳
- `retryable`: boolean - 是否可重试
- `fallbackable`: boolean - 是否可故障转移
- `securityIssues`: SecurityIssue[] - 安全问题
- `permissionIssues`: PermissionIssue[] - 权限问题
- `formatIssues`: FormatIssue[] - 格式问题

## 许可证

MIT
