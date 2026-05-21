# Rush SDK 架构设计

## 整体架构

```
┌─────────────────────────────────────────────────────────────────┐
│                         Rush SDK                                │
├─────────────────────────────────────────────────────────────────┤
│  ┌─────────────┐  ┌─────────────┐  ┌──────────────────────┐   │
│  │ RushClient  │  │Permissions  │  │SecurityValidator     │   │
│  │ - Request   │  │Manager      │  │- SQL/XSS Injection   │   │
│  │ - Response  │  │- User/Role  │  │- CSRF Protection     │   │
│  │ - Error     │  │- Data       │  │- Request Validation  │   │
│  │ Interceptors│  │- Conditions │  │- Rate Limiting        │   │
│  └──────┬──────┘  └──────┬──────┘  └──────────┬───────────┘   │
│         │                │                     │                │
│         └────────────────┼────────────────────┘                │
│                          │                                     │
│  ┌───────────────────────┼────────────────────────────────┐    │
│  │                    Core Modules                         │    │
│  ├───────────────────────┼────────────────────────────────┤    │
│  │                       │                                │    │
│  │  ┌────────────┐  ┌────┴─────┐  ┌────────────┐          │    │
│  │  │ErrorStorage│  │Telemetry │  │FormatHandler│         │    │
│  │  │- Local     │  │Collector │  │- Encoding   │         │    │
│  │  │  Storage   │  │- Metrics │  │- Validation │         │    │
│  │  │- Retry     │  │- Client  │  │- Normalize  │         │    │
│  │  │  Queue     │  │  Info    │  │- Garbled Fix│         │    │
│  │  └────────────┘  └──────────┘  └────────────┘          │    │
│  │                                                          │    │
│  │  ┌────────────┐  ┌────────────┐  ┌────────────┐        │    │
│  │  │CacheManager│  │BackupMgr   │  │QueueJump   │        │    │
│  │  │- Memory    │  │- Circuit   │  │Validator   │        │    │
│  │  │- LocalStore│  │  Breaker   │  │- Priority  │        │    │
│  │  │- IndexedDB │  │- Health    │  │- Position  │        │    │
│  │  │- TTL       │  │  Check     │  │- Wait Time │        │    │
│  │  └────────────┘  └────────────┘  └────────────┘        │    │
│  └─────────────────────────────────────────────────────────┘    │
└─────────────────────────────────────────────────────────────────┘
```

## 核心模块详解

### 1. RushClient - 请求引擎

**职责**：
- 统一请求封装
- 拦截器管理
- 重试逻辑
- 全局配置管理

**关键特性**：
- 支持 GET/POST/PUT/DELETE/PATCH
- 自动添加 X-Request-ID
- Token 自动注入
- Rush 级别标记
- 请求/响应拦截

**流程**：
```
请求 → 拦截器处理 → 权限验证 → 安全检查 → 缓存检查 → 发送请求
  ↓                                                              ↓
存储错误 ← 错误处理 ← 响应拦截 ← 安全验证 ← 缓存存储 ← 接收响应
```

### 2. PermissionManager - 权限管理

**权限类型**：
- User Permission：用户级别权限
- Role Permission：角色级别权限
- Group Permission：组级别权限
- System Permission：系统级别权限

**权限作用域**：
- Global：全局权限
- Resource：资源级别
- Action：操作级别
- Data：数据级别

**数据结构**：
```typescript
{
  id: string;
  name: string;
  type: 'user' | 'role' | 'group' | 'system';
  scope: 'global' | 'resource' | 'action' | 'data';
  resource?: string;
  action?: string;
  conditions?: PermissionCondition[];
  expiresAt?: number;
}
```

### 3. DataPermission - 数据权限

**字段级控制**：
- 操作限制（读/写/删/改）
- 数据验证规则
- 过滤器配置

**验证类型**：
- Type Validation：类型验证
- Length Validation：长度验证
- Pattern Validation：正则验证
- Range Validation：范围验证
- Custom Validation：自定义验证

### 4. SecurityValidator - 安全层

**防护类型**：

**4.1 SQL 注入防护**
```typescript
pattern: /(\b(SELECT|INSERT|UPDATE|DELETE|DROP|UNION|ALTER|CREATE|TRUNCATE|EXEC)\b)|(--)|(\bOR\b.*=.*\bOR\b)/
```

**4.2 XSS 防护**
- Script 标签检测
- Event Handler 检测
- JavaScript Protocol 检测

**4.3 命令注入防护**
- 系统命令检测
- Shell 特殊字符转义

**4.4 路径遍历防护**
- ../ 检测
- URL 编码绕过检测

**4.5 其他防护**
- LDAP 注入
- XML 注入
- 模板注入
- Null Byte 注入
- Email Header 注入

**安全级别**：
- High：拦截所有中高危问题
- Medium：拦截高危和严重问题
- Low：仅拦截严重问题

### 5. ErrorStorage - 错误存储

**存储策略**：
- LocalStorage：持久化存储
- Memory：内存缓存
- 自动压缩
- 自动清理

**容量管理**：
- 最大存储数量：1000
- 自动清理 10% 最旧数据
- 手动清理接口

**错误数据结构**：
```typescript
{
  code: string;
  message: string;
  status?: number;
  requestId?: string;
  timestamp: number;
  retryable?: boolean;
  fallbackable?: boolean;
  securityIssues?: SecurityIssue[];
  permissionIssues?: PermissionIssue[];
  formatIssues?: FormatIssue[];
}
```

### 6. CacheManager - 缓存管理

**缓存策略**：
- Memory Cache：默认内存缓存
- LocalStorage：持久化缓存
- IndexedDB：大数据量缓存

**特性**：
- TTL 自动过期
- LRU 淘汰算法
- 存储空间限制
- 手动失效
- 统计监控

**性能优化**：
- Key Hash：减少存储大小
- 压缩支持：减少存储占用
- 分层存储：冷热数据分离

### 7. BackupManager - 备份管理

**熔断器模式**：
```
Closed: 正常请求
  ↓ (失败次数 >= 阈值)
Open: 拒绝请求
  ↓ (超时后)
Half-Open: 允许一个请求
  ↓ (成功/失败)
Closed/Open
```

**健康检查**：
- 定期检查备份端点
- 自动状态更新
- 手动触发检查

**故障转移**：
- 自动切换到健康端点
- 支持多备份端点
- 优先级排序

**故障恢复**：
- 自动恢复到主端点
- 可配置恢复延迟
- 健康检查通过后恢复

### 8. FormatHandler - 格式处理

**编码检测**：
- UTF-8 检测
- GBK/GB2312 检测
- BIG5 检测
- ISO-8859-1 检测

**乱码修复**：
- 常见编码错误修复
- Unicode 规范化
- 特殊字符处理

**数据规范化**：
- Unicode 规范化（NFC/NFD/NFKC/NFKD）
- 字符串清理
- HTML 实体处理

### 9. TelemetryCollector - 遥测收集

**客户端信息**：
- 平台和操作系统
- 浏览器信息
- 设备类型
- 屏幕分辨率
- 网络类型
- SDK 版本
- 时区和语言

**性能指标**：
- DNS 时间
- TCP 时间
- TLS 时间
- TTFB
- 下载时间
- 总响应时间

**百分位数**：
- P50：中位数
- P95：95 分位
- P99：99 分位

**错误统计**：
- 网络错误
- 超时错误
- 服务器错误
- 客户端错误
- 安全错误
- 权限错误
- 格式错误

**安全指标**：
- 验证失败
- 注入尝试
- 签名失败
- Token 刷新
- 会话失效
- 阻止请求

### 10. QueueJump - 队列跳跃

**Rush 级别**：
- Critical：关键业务，优先级乘数 0.1
- High：高优先级，乘数 0.3
- Normal：普通优先级，乘数 1
- Low：低优先级，乘数 2

**优先级计算**：
```typescript
adjustedPosition = position / rushMultiplier
estimatedWait = position * baseTimePerRequest
```

**验证流程**：
1. 检查权限
2. 验证优先级
3. 资源检查
4. 依赖检查
5. 返回队列位置

## 请求流程

```
1. 创建请求
   ├─ 生成 Request ID
   ├─ 时间戳标记
   └─ 安全上下文注入

2. 请求拦截
   ├─ 添加请求拦截器
   ├─ 权限验证
   ├─ 安全检查
   └─ 数据规范化

3. 缓存检查
   ├─ 生成缓存 Key
   ├─ 检查缓存
   ├─ TTL 验证
   └─ 返回缓存或继续

4. 发送请求
   ├─ 添加认证 Token
   ├─ 重试逻辑
   ├─ 超时处理
   └─ 错误捕获

5. 响应处理
   ├─ 响应拦截器
   ├─ 格式验证
   ├─ 编码处理
   └─ 缓存存储

6. 错误处理
   ├─ 错误拦截器
   ├─ 错误分类
   ├─ 错误存储
   ├─ 故障转移检查
   └─ 通知回调
```

## 安全防护层级

```
┌─────────────────────────────────────────┐
│           Layer 1: Network              │
│  - HTTPS/TLS                            │
│  - Request Validation                   │
│  - Rate Limiting                        │
└────────────────┬────────────────────────┘
                 │
┌────────────────▼────────────────────────┐
│         Layer 2: Application           │
│  - Authentication                       │
│  - Authorization                        │
│  - Session Management                   │
└────────────────┬────────────────────────┘
                 │
┌────────────────▼────────────────────────┐
│          Layer 3: Data                 │
│  - Input Validation                     │
│  - Output Encoding                      │
│  - SQL Injection Prevention             │
└────────────────┬────────────────────────┘
                 │
┌────────────────▼────────────────────────┐
│         Layer 4: Business               │
│  - Permission Checks                    │
│  - Data Permissions                     │
│  - Rush Level Validation                │
└─────────────────────────────────────────┘
```

## 性能优化策略

### 1. 缓存优化
- 多级缓存：Memory → LocalStorage → IndexedDB
- 智能淘汰：LRU + TTL
- 压缩存储：减少空间占用
- 批量操作：减少 IO

### 2. 网络优化
- 连接复用
- 请求合并
- 智能重试（指数退避）
- 故障转移

### 3. 内存优化
- 对象池
- 弱引用
- 定时清理
- 增量 GC

### 4. 渲染优化
- 异步处理
- Web Worker
- 节流防抖
- 虚拟列表

## 监控和告警

### 实时监控
- 请求成功率
- 响应时间分布
- 错误率趋势
- 缓存命中率
- 安全事件

### 告警规则
- 错误率 > 5%
- 响应时间 > 1s
- 安全事件发生
- 权限验证失败
- 备份激活

### 日志收集
- 错误日志
- 性能日志
- 安全日志
- 操作日志

## 容灾设计

### 多级降级
1. 关闭非核心功能
2. 启用简化模式
3. 切换备份服务
4. 返回缓存数据
5. 显示友好错误

### 数据保护
- 请求数据备份
- 响应数据缓存
- 错误日志持久化
- 关键操作记录

### 恢复策略
- 自动重试
- 手动重试
- 备份恢复
- 数据修复

## 最佳实践

### 1. 初始化配置
```typescript
const client = createRushClient({
  baseURL: 'https://api.example.com',
  securityLevel: 'high',
  enableCache: true,
  enableTelemetry: true,
});
```

### 2. 权限管理
```typescript
await client.setPermissions(userPermissions);
await client.setDataPermissions(dataPermissions);
```

### 3. 错误处理
```typescript
try {
  const response = await client.request(config);
} catch (error) {
  if (error.fallbackable) {
    // 故障转移
  }
  if (error.retryable) {
    // 重试
  }
  // 存储错误
  await client.errorStorage.store(error);
}
```

### 4. 性能监控
```typescript
const metrics = await client.getMetrics();
if (metrics.requestMetrics.averageResponseTime > 1000) {
  alert('Performance degradation detected');
}
```

### 5. 安全审计
```typescript
const errors = await client.getStoredErrors(100);
const securityIssues = errors.filter(e => e.securityIssues?.length > 0);
if (securityIssues.length > 0) {
  notifySecurityTeam(securityIssues);
}
```

## 未来规划

### 短期
- [ ] WebSocket 支持
- [ ] GraphQL 支持
- [ ] Streaming 支持
- [ ] 离线支持

### 中期
- [ ] 服务端渲染优化
- [ ] 微前端集成
- [ ] A/B Testing 框架
- [ ] Feature Flags

### 长期
- [ ] AI 驱动的安全检测
- [ ] 智能缓存预测
- [ ] 自动性能优化
- [ ] 端到端加密

## 技术栈

- TypeScript 5.x
- Axios
- Axios-retry
- LocalStorage/IndexedDB
- Web Workers
- Service Workers

## 浏览器兼容性

- Chrome/Edge 90+
- Firefox 88+
- Safari 14+
- iOS Safari 14+
- Android Chrome 90+

## 许可证

MIT License
