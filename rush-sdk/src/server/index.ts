import express, { Application, Request, Response, NextFunction } from 'express';
import {
  RushServerConfig,
  RequestValidation,
  PermissionCheckResult,
  QueuePosition,
  SecurityHeaders,
  RateLimitInfo,
} from '../src/types/server';
import { Permission, SecurityIssue, TelemetryData } from '../src/types';

interface ServerMetrics {
  totalRequests: number;
  successfulRequests: number;
  failedRequests: number;
  averageResponseTime: number;
  queueStats: {
    totalQueued: number;
    averageWaitTime: number;
    maxQueueLength: number;
  };
  securityStats: {
    blockedRequests: number;
    securityIssues: number;
    rateLimitHits: number;
  };
  errorStats: {
    totalErrors: number;
    byCode: Record<string, number>;
  };
}

interface StoredError {
  name: string;
  message: string;
  code: string;
  timestamp: number;
  context?: Record<string, any>;
}

export class RushServer {
  private app: Application;
  private config: RushServerConfig;
  private metrics: ServerMetrics;
  private requestHistory: Map<string, number> = new Map();
  private errorHistory: StoredError[] = [];
  private queue: Map<string, number> = new Map();
  private readonly maxQueueSize = 10000;
  private readonly maxErrorHistory = 1000;

  constructor(app: Application, config: RushServerConfig) {
    this.app = app;
    this.config = config;
    this.metrics = this.initMetrics();
    this.setupMiddleware();
    this.setupSecurityMiddleware();
    this.setupRateLimiting();
  }

  private initMetrics(): ServerMetrics {
    return {
      totalRequests: 0,
      successfulRequests: 0,
      failedRequests: 0,
      averageResponseTime: 0,
      queueStats: {
        totalQueued: 0,
        averageWaitTime: 0,
        maxQueueLength: 0,
      },
      securityStats: {
        blockedRequests: 0,
        securityIssues: 0,
        rateLimitHits: 0,
      },
      errorStats: {
        totalErrors: 0,
        byCode: {},
      },
    };
  }

  private setupMiddleware(): void {
    this.app.use((req: Request, res: Response, next: NextFunction) => {
      const requestId = (req.headers['x-request-id'] as string) || this.generateRequestId();
      req.headers['x-request-id'] = requestId;
      res.setHeader('X-Request-ID', requestId);
      
      const startTime = Date.now();
      
      res.on('finish', () => {
        const responseTime = Date.now() - startTime;
        this.recordRequestMetrics(req.path, res.statusCode, responseTime);
      });
      
      next();
    });

    if (this.config.enableMetrics) {
      this.app.use((req: Request, res: Response, next: NextFunction) => {
        this.metrics.totalRequests++;
        next();
      });
    }
  }

  private setupSecurityMiddleware(): void {
    if (this.config.security?.enableSecurityHeaders) {
      this.app.use((req: Request, res: Response, next: NextFunction) => {
        const headers: SecurityHeaders = {
          'X-Content-Type-Options': 'nosniff',
          'X-Frame-Options': 'DENY',
          'X-XSS-Protection': '1; mode=block',
          'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
          'Content-Security-Policy': "default-src 'self'",
        };

        Object.entries(headers).forEach(([key, value]) => {
          res.setHeader(key, value);
        });

        next();
      });
    }

    if (this.config.security?.enableContentTypeValidation) {
      this.app.use((req: Request, res: Response, next: NextFunction) => {
        if (req.method === 'POST' || req.method === 'PUT' || req.method === 'PATCH') {
          const contentType = req.headers['content-type'];
          if (!contentType || !contentType.includes('application/json')) {
            this.metrics.securityStats.blockedRequests++;
            return res.status(415).json({
              success: false,
              error: 'Unsupported Media Type',
              message: 'Content-Type must be application/json',
            });
          }
        }
        next();
      });
    }

    if (this.config.security?.enableRequestSizeLimit) {
      const maxSize = this.config.security.maxRequestSize || 1048576;
      this.app.use(express.json({ limit: maxSize }));
    }
  }

  private setupRateLimiting(): void {
    if (!this.config.rateLimit) return;

    const { windowMs, max } = this.config.rateLimit;

    this.app.use((req: Request, res: Response, next: NextFunction) => {
      const identifier = this.getIdentifier(req);
      const now = Date.now();
      
      this.cleanupExpiredRequests(identifier, now, windowMs);
      
      const count = this.requestHistory.get(identifier) || 0;
      
      if (count >= max) {
        this.metrics.securityStats.rateLimitHits++;
        return res.status(429).json({
          success: false,
          error: 'Too Many Requests',
          message: `Rate limit exceeded. Try again in ${windowMs / 1000} seconds.`,
          retryAfter: Math.ceil(windowMs / 1000),
        });
      }

      this.requestHistory.set(identifier, count + 1);
      next();
    });
  }

  private getIdentifier(req: Request): string {
    const forwarded = req.headers['x-forwarded-for'];
    const ip = forwarded ? (forwarded as string).split(',')[0] : req.ip || req.socket.remoteAddress;
    const userAgent = req.headers['user-agent'] || 'unknown';
    return `${ip}:${userAgent}`;
  }

  private cleanupExpiredRequests(identifier: string, now: number, windowMs: number): void {
    const keysToDelete: string[] = [];
    
    for (const [key, timestamp] of this.requestHistory) {
      if (now - timestamp > windowMs) {
        keysToDelete.push(key);
      }
    }

    for (const key of keysToDelete) {
      this.requestHistory.delete(key);
    }
  }

  public validateRequest(req: Request): RequestValidation {
    const issues: SecurityIssue[] = [];

    if (!req.headers['x-request-id']) {
      issues.push({
        type: 'missing_request_id',
        severity: 'low',
        message: 'X-Request-ID header is missing',
      });
    }

    if (!req.headers['x-timestamp']) {
      issues.push({
        type: 'missing_timestamp',
        severity: 'medium',
        message: 'X-Timestamp header is missing',
      });
    } else {
      const timestamp = parseInt(req.headers['x-timestamp'] as string, 10);
      const now = Date.now();
      const diff = Math.abs(now - timestamp);

      if (diff > 300000) {
        issues.push({
          type: 'timestamp_mismatch',
          severity: 'high',
          message: 'Request timestamp is too far from server time',
          details: `Difference: ${diff}ms`,
        });
      }
    }

    const bodyStr = JSON.stringify(req.body);
    if (bodyStr.length > (this.config.security?.maxRequestSize || 1048576)) {
      issues.push({
        type: 'request_too_large',
        severity: 'high',
        message: 'Request body exceeds maximum size',
      });
    }

    return {
      valid: issues.length === 0,
      issues,
    };
  }

  public async checkPermissions(
    req: Request,
    requiredPermissions: Permission[]
  ): Promise<PermissionCheckResult> {
    const issues: any[] = [];
    const granted: Permission[] = [];
    const denied: Permission[] = [];

    const userPermissions = (req as any).user?.permissions || [];

    for (const required of requiredPermissions) {
      const hasPermission = userPermissions.some(
        (up: Permission) => up.id === required.id || up.name === required.name
      );

      if (hasPermission) {
        granted.push(required);
      } else {
        denied.push(required);
        issues.push({
          type: 'permission_denied',
          permission: required,
          reason: 'User does not have required permission',
        });
      }
    }

    return {
      valid: denied.length === 0,
      granted,
      denied,
      issues,
    };
  }

  public async calculateQueuePosition(
    req: Request,
    options: { rushLevel: string; userPriority: number; resource?: string }
  ): Promise<QueuePosition> {
    const position = this.queue.size + 1;
    const rushMultiplier = this.getRushMultiplier(options.rushLevel);
    const adjustedPosition = Math.floor(position / rushMultiplier);
    
    const estimatedWait = this.calculateEstimatedWait(adjustedPosition);

    if (this.queue.size >= this.maxQueueSize) {
      this.evictOldQueueEntries();
    }

    const queueId = `queue_${Date.now()}_${Math.random().toString(36).substring(7)}`;
    this.queue.set(queueId, Date.now());
    this.metrics.queueStats.totalQueued++;

    if (this.queue.size > this.metrics.queueStats.maxQueueLength) {
      this.metrics.queueStats.maxQueueLength = this.queue.size;
    }

    return {
      position: adjustedPosition,
      estimatedWait,
      queueId,
      rushLevel: options.rushLevel,
      userPriority: options.userPriority,
    };
  }

  private getRushMultiplier(rushLevel: string): number {
    switch (rushLevel) {
      case 'critical':
        return 0.1;
      case 'high':
        return 0.3;
      case 'normal':
        return 1;
      case 'low':
        return 2;
      default:
        return 1;
    }
  }

  private calculateEstimatedWait(position: number): number {
    const baseTimePerRequest = 100;
    return position * baseTimePerRequest;
  }

  private evictOldQueueEntries(): void {
    const entries = Array.from(this.queue.entries());
    const sorted = entries.sort((a, b) => a[1] - b[1]);
    
    const toRemove = Math.ceil(sorted.length * 0.1);
    for (let i = 0; i < toRemove; i++) {
      this.queue.delete(sorted[i][0]);
    }
  }

  public recordRequestMetrics(path: string, statusCode: number, responseTime: number): void {
    if (statusCode >= 200 && statusCode < 400) {
      this.metrics.successfulRequests++;
    } else {
      this.metrics.failedRequests++;
    }

    const totalTime = this.metrics.averageResponseTime * this.metrics.totalRequests;
    this.metrics.averageResponseTime = (totalTime + responseTime) / this.metrics.totalRequests;
  }

  public recordError(error: StoredError): void {
    this.metrics.errorStats.totalErrors++;
    this.metrics.errorStats.byCode[error.code] = 
      (this.metrics.errorStats.byCode[error.code] || 0) + 1;

    this.errorHistory.unshift(error);

    if (this.errorHistory.length > this.maxErrorHistory) {
      this.errorHistory.pop();
    }
  }

  public getMetrics(): TelemetryData {
    return {
      clientInfo: {
        platform: 'server',
        os: process.platform,
        osVersion: process.version,
        deviceType: 'unknown',
        sdkVersion: '2.1.0',
        locale: 'en',
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      },
      requestMetrics: {
        totalRequests: this.metrics.totalRequests,
        successfulRequests: this.metrics.successfulRequests,
        failedRequests: this.metrics.failedRequests,
        cachedRequests: 0,
        retriedRequests: 0,
        backupActivatedRequests: 0,
        averageResponseTime: this.metrics.averageResponseTime,
        p50ResponseTime: 0,
        p95ResponseTime: 0,
        p99ResponseTime: 0,
      },
      performanceMetrics: {
        dnsTime: 0,
        tcpTime: 0,
        tlsTime: 0,
        ttfb: 0,
        downloadTime: 0,
        totalTime: this.metrics.averageResponseTime,
      },
      errorMetrics: {
        totalErrors: this.metrics.errorStats.totalErrors,
        networkErrors: 0,
        timeoutErrors: 0,
        serverErrors: 0,
        clientErrors: 0,
        securityErrors: this.metrics.securityStats.securityIssues,
        permissionErrors: 0,
        formatErrors: 0,
        retryAttempts: 0,
        fallbackActivations: 0,
      },
      securityMetrics: {
        validationFailures: 0,
        injectionAttempts: 0,
        signatureFailures: 0,
        tokenRefreshes: 0,
        sessionInvalidations: 0,
        blockedRequests: this.metrics.securityStats.blockedRequests,
      },
    };
  }

  public getServerMetrics(): ServerMetrics {
    return { ...this.metrics };
  }

  public async retryRequest(requestId: string): Promise<any> {
    console.log(`Retrying request: ${requestId}`);
    return { success: true, requestId };
  }

  private generateRequestId(): string {
    return `srv_${Date.now()}_${Math.random().toString(36).substring(2, 15)}`;
  }

  public getQueueStats(): { size: number; stats: ServerMetrics['queueStats'] } {
    return {
      size: this.queue.size,
      stats: { ...this.metrics.queueStats },
    };
  }

  public clearQueue(queueId?: string): void {
    if (queueId) {
      this.queue.delete(queueId);
    } else {
      this.queue.clear();
    }
  }

  public resetMetrics(): void {
    this.metrics = this.initMetrics();
  }

  public getErrorHistory(): StoredError[] {
    return [...this.errorHistory];
  }
}

export function createRushServer(app: Application, config: RushServerConfig): RushServer {
  return new RushServer(app, config);
}
