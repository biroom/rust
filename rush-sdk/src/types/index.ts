export interface RushConfig {
  baseURL: string;
  timeout?: number;
  retryAttempts?: number;
  retryDelay?: number;
  enableCache?: boolean;
  cacheTTL?: number;
  enableBackup?: boolean;
  backupURL?: string;
  enableTelemetry?: boolean;
  securityLevel?: 'high' | 'medium' | 'low';
  tokenRefreshURL?: string;
  onError?: (error: RushError) => void;
  onWarning?: (warning: RushWarning) => void;
  onSuccess?: (response: RushResponse) => void;
  onRetry?: (attempt: number, error: Error) => void;
  onFallback?: (reason: string) => void;
  onPermissionDenied?: (permission: Permission) => void;
}

export interface RushRequest<T = any> {
  url: string;
  method: 'GET' | 'POST' | 'PUT' | 'DELETE' | 'PATCH';
  data?: T;
  params?: Record<string, any>;
  headers?: Record<string, string>;
  permissions?: Permission[];
  dataPermissions?: DataPermission[];
  rushLevel?: 'critical' | 'high' | 'normal' | 'low';
  enableQueueJump?: boolean;
  bypassCache?: boolean;
  backupEnabled?: boolean;
  securityContext?: SecurityContext;
  requestId?: string;
  timestamp?: number;
  source?: ClientInfo;
}

export interface RushResponse<T = any> {
  success: boolean;
  data?: T;
  status: number;
  statusText: string;
  headers: Record<string, string>;
  requestId: string;
  timestamp: number;
  responseTime: number;
  cacheHit?: boolean;
  fromBackup?: boolean;
  securityVerified?: boolean;
  permissionsValid?: boolean;
  dataPermissionsValid?: boolean;
  formatValid?: boolean;
  encodingCorrect?: boolean;
  telemetryData?: TelemetryData;
}

export interface RushError extends Error {
  code: string;
  status?: number;
  requestId?: string;
  timestamp: number;
  retryable?: boolean;
  fallbackable?: boolean;
  stored?: boolean;
  originalError?: Error;
  context?: Record<string, any>;
  securityIssues?: SecurityIssue[];
  permissionIssues?: PermissionIssue[];
  formatIssues?: FormatIssue[];
}

export interface RushWarning {
  code: string;
  message: string;
  timestamp: number;
  severity: 'low' | 'medium' | 'high';
  context?: Record<string, any>;
}

export interface Permission {
  id: string;
  name: string;
  type: 'user' | 'role' | 'group' | 'system';
  scope: 'global' | 'resource' | 'action' | 'data';
  resource?: string;
  action?: string;
  conditions?: PermissionCondition[];
  expiresAt?: number;
  metadata?: Record<string, any>;
}

export interface DataPermission {
  field: string;
  operations: ('read' | 'write' | 'delete' | 'update')[];
  filter?: DataFilter;
  validation?: DataValidation;
}

export interface DataFilter {
  allowedValues?: any[];
  deniedValues?: any[];
  range?: { min?: any; max?: any };
  pattern?: RegExp;
  custom?: (value: any) => boolean;
}

export interface DataValidation {
  required?: boolean;
  type?: 'string' | 'number' | 'boolean' | 'array' | 'object' | 'date';
  minLength?: number;
  maxLength?: number;
  pattern?: RegExp;
  custom?: (value: any) => boolean;
}

export interface PermissionCondition {
  field: string;
  operator: 'eq' | 'ne' | 'gt' | 'gte' | 'lt' | 'lte' | 'in' | 'notIn' | 'contains' | 'startsWith' | 'endsWith';
  value: any;
}

export interface SecurityContext {
  token?: string;
  refreshToken?: string;
  userId?: string;
  sessionId?: string;
  ip?: string;
  deviceId?: string;
  userAgent?: string;
  fingerprint?: string;
  signatures?: RequestSignature[];
}

export interface RequestSignature {
  type: 'hmac' | 'rsa' | 'jwt';
  algorithm?: string;
  value: string;
  timestamp: number;
}

export interface SecurityIssue {
  type: 'injection' | 'xss' | 'csrf' | 'tampering' | 'replay' | 'brute_force' | 'invalid_signature';
  severity: 'critical' | 'high' | 'medium' | 'low';
  message: string;
  field?: string;
  details?: string;
}

export interface PermissionIssue {
  type: 'missing' | 'expired' | 'insufficient' | 'denied';
  permission: Permission;
  required: Permission;
  reason?: string;
}

export interface FormatIssue {
  type: 'encoding' | 'schema' | 'type' | 'range' | 'pattern';
  field: string;
  expected: any;
  received: any;
  message: string;
}

export interface TelemetryData {
  clientInfo: ClientInfo;
  requestMetrics: RequestMetrics;
  performanceMetrics: PerformanceMetrics;
  errorMetrics: ErrorMetrics;
  securityMetrics: SecurityMetrics;
}

export interface ClientInfo {
  platform: string;
  os: string;
  osVersion: string;
  browser?: string;
  browserVersion?: string;
  deviceType: 'desktop' | 'mobile' | 'tablet' | 'unknown';
  deviceModel?: string;
  screenResolution?: string;
  networkType?: string;
  sdkVersion: string;
  appVersion?: string;
  locale: string;
  timezone: string;
}

export interface RequestMetrics {
  totalRequests: number;
  successfulRequests: number;
  failedRequests: number;
  cachedRequests: number;
  retriedRequests: number;
  backupActivatedRequests: number;
  averageResponseTime: number;
  p50ResponseTime: number;
  p95ResponseTime: number;
  p99ResponseTime: number;
}

export interface PerformanceMetrics {
  dnsTime: number;
  tcpTime: number;
  tlsTime: number;
  ttfb: number;
  downloadTime: number;
  totalTime: number;
  renderTime?: number;
}

export interface ErrorMetrics {
  totalErrors: number;
  networkErrors: number;
  timeoutErrors: number;
  serverErrors: number;
  clientErrors: number;
  securityErrors: number;
  permissionErrors: number;
  formatErrors: number;
  retryAttempts: number;
  fallbackActivations: number;
}

export interface SecurityMetrics {
  validationFailures: number;
  injectionAttempts: number;
  signatureFailures: number;
  tokenRefreshes: number;
  sessionInvalidations: number;
  blockedRequests: number;
}

export interface CacheStrategy {
  enabled: boolean;
  ttl: number;
  storage: 'memory' | 'localStorage' | 'IndexedDB';
  keyPrefix?: string;
  maxSize?: number;
  compression?: boolean;
  varyBy?: string[];
}

export interface BackupConfig {
  enabled: boolean;
  endpoints: string[];
  healthCheckInterval: number;
  failbackEnabled: boolean;
  circuitBreakerThreshold: number;
  circuitBreakerTimeout: number;
}

export interface ErrorStorage {
  store(error: RushError): Promise<void>;
  retrieve(requestId: string): Promise<RushError | null>;
  list(limit?: number, offset?: number): Promise<RushError[]>;
  clear(requestId?: string): Promise<void>;
}

export interface QueueJumpRequest {
  requestId: string;
  rushLevel: 'critical' | 'high' | 'normal' | 'low';
  userPriority: number;
  resource?: string;
  estimatedDuration?: number;
  dependencies?: string[];
}

export interface QueueJumpValidation {
  valid: boolean;
  reasons: string[];
  warnings: string[];
  priority: number;
  position?: number;
  estimatedWait?: number;
}

export interface EncodingConfig {
  defaultEncoding: string;
  fallbackEncodings: string[];
  autoDetect: boolean;
  strictMode: boolean;
  normalization: 'NFC' | 'NFD' | 'NFKC' | 'NFKD';
}

export interface ParameterValidation {
  enabled: boolean;
  strict: boolean;
  allowedFields?: string[];
  deniedFields?: string[];
  maxDepth?: number;
  maxSize?: number;
  sanitize: boolean;
  stripHtml: boolean;
  escapeQuotes: boolean;
}

export type RushInterceptor = (
  config: RushRequest
) => RushRequest | Promise<RushRequest>;

export type RushResponseInterceptor = (
  response: RushResponse
) => RushResponse | Promise<RushResponse>;

export type RushErrorInterceptor = (
  error: RushError
) => RushError | Promise<RushError> | null;

export interface Interceptors {
  request: RushInterceptor[];
  response: RushResponseInterceptor[];
  error: RushErrorInterceptor[];
}
