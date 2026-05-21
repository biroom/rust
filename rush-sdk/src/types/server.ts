export interface RushServerConfig {
  port: number;
  enableHealthCheck?: boolean;
  enableMetrics?: boolean;
  enableSecurityHeaders?: boolean;
  cors?: {
    origin: string;
    credentials: boolean;
  };
  rateLimit?: {
    windowMs: number;
    max: number;
  };
  security?: {
    enableCSRFProtection?: boolean;
    enableContentTypeValidation?: boolean;
    enableRequestSizeLimit?: boolean;
    maxRequestSize?: number;
    enableIPWhitelist?: boolean;
    allowedIPs?: string[];
  };
}

export interface RequestValidation {
  valid: boolean;
  issues: SecurityIssue[];
}

export interface SecurityIssue {
  type: string;
  severity: 'critical' | 'high' | 'medium' | 'low';
  message: string;
  field?: string;
  details?: string;
}

export interface PermissionCheckResult {
  valid: boolean;
  granted: any[];
  denied: any[];
  issues: any[];
}

export interface QueuePosition {
  position: number;
  estimatedWait: number;
  queueId: string;
  rushLevel: string;
  userPriority: number;
}

export interface SecurityHeaders {
  [key: string]: string;
}

export interface RateLimitInfo {
  limit: number;
  remaining: number;
  reset: number;
}
