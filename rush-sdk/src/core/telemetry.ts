import {
  TelemetryData,
  ClientInfo,
  RequestMetrics,
  PerformanceMetrics,
  ErrorMetrics,
  SecurityMetrics,
  RushResponse,
  RushError,
} from '../types';

export class TelemetryCollector {
  private clientInfo: ClientInfo;
  private requestMetrics: RequestMetrics;
  private errorMetrics: ErrorMetrics;
  private securityMetrics: SecurityMetrics;
  private performanceHistory: PerformanceMetrics[] = [];
  private readonly maxHistorySize = 1000;

  constructor() {
    this.clientInfo = this.collectClientInfo();
    this.requestMetrics = this.initRequestMetrics();
    this.errorMetrics = this.initErrorMetrics();
    this.securityMetrics = this.initSecurityMetrics();
  }

  private collectClientInfo(): ClientInfo {
    if (typeof window === 'undefined') {
      return {
        platform: 'server',
        os: 'unknown',
        osVersion: 'unknown',
        deviceType: 'unknown',
        sdkVersion: '2.1.0',
        locale: 'en',
        timezone: 'UTC',
      };
    }

    const ua = navigator.userAgent;
    let browser = 'Unknown';
    let browserVersion = 'Unknown';
    let os = 'Unknown';
    let osVersion = 'Unknown';
    let deviceType: 'desktop' | 'mobile' | 'tablet' | 'unknown' = 'desktop';

    if (ua.includes('Firefox/')) {
      browser = 'Firefox';
      browserVersion = ua.match(/Firefox\/([\d.]+)/)?.[1] || 'Unknown';
    } else if (ua.includes('Chrome/')) {
      browser = 'Chrome';
      browserVersion = ua.match(/Chrome\/([\d.]+)/)?.[1] || 'Unknown';
    } else if (ua.includes('Safari/') && !ua.includes('Chrome')) {
      browser = 'Safari';
      browserVersion = ua.match(/Version\/([\d.]+)/)?.[1] || 'Unknown';
    }

    if (ua.includes('Windows NT 10.0')) {
      os = 'Windows';
      osVersion = '10';
    } else if (ua.includes('Windows NT 6.1')) {
      os = 'Windows';
      osVersion = '7';
    } else if (ua.includes('Mac OS X')) {
      os = 'macOS';
      osVersion = ua.match(/Mac OS X ([\\d_]+)/)?.[1]?.replace('_', '.') || 'Unknown';
    } else if (ua.includes('Linux')) {
      os = 'Linux';
      osVersion = 'Unknown';
    } else if (ua.includes('Android')) {
      os = 'Android';
      deviceType = 'mobile';
      osVersion = ua.match(/Android ([\\d.]+)/)?.[1] || 'Unknown';
    } else if (ua.includes('iOS') || ua.includes('iPhone') || ua.includes('iPad')) {
      os = 'iOS';
      deviceType = ua.includes('iPad') ? 'tablet' : 'mobile';
      osVersion = ua.match(/OS ([\\d_]+)/)?.[1]?.replace('_', '.') || 'Unknown';
    }

    if (/mobile|android|iphone|ipad|tablet/i.test(ua) && deviceType === 'desktop') {
      deviceType = /tablet|ipad/i.test(ua) ? 'tablet' : 'mobile';
    }

    const screen = window.screen;
    const screenResolution = screen ? `${screen.width}x${screen.height}` : 'unknown';

    const connection = (navigator as any).connection || (navigator as any).mozConnection || (navigator as any).webkitConnection;
    const networkType = connection?.effectiveType || 'unknown';

    return {
      platform: 'web',
      os,
      osVersion,
      browser,
      browserVersion,
      deviceType,
      screenResolution,
      networkType,
      sdkVersion: '2.1.0',
      locale: navigator.language || 'en',
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
    };
  }

  private initRequestMetrics(): RequestMetrics {
    return {
      totalRequests: 0,
      successfulRequests: 0,
      failedRequests: 0,
      cachedRequests: 0,
      retriedRequests: 0,
      backupActivatedRequests: 0,
      averageResponseTime: 0,
      p50ResponseTime: 0,
      p95ResponseTime: 0,
      p99ResponseTime: 0,
    };
  }

  private initErrorMetrics(): ErrorMetrics {
    return {
      totalErrors: 0,
      networkErrors: 0,
      timeoutErrors: 0,
      serverErrors: 0,
      clientErrors: 0,
      securityErrors: 0,
      permissionErrors: 0,
      formatErrors: 0,
      retryAttempts: 0,
      fallbackActivations: 0,
    };
  }

  private initSecurityMetrics(): SecurityMetrics {
    return {
      validationFailures: 0,
      injectionAttempts: 0,
      signatureFailures: 0,
      tokenRefreshes: 0,
      sessionInvalidations: 0,
      blockedRequests: 0,
    };
  }

  public async recordResponse(response: RushResponse): Promise<void> {
    this.requestMetrics.totalRequests++;
    
    if (response.success) {
      this.requestMetrics.successfulRequests++;
    } else {
      this.requestMetrics.failedRequests++;
    }

    if (response.cacheHit) {
      this.requestMetrics.cachedRequests++;
    }

    if (response.fromBackup) {
      this.requestMetrics.backupActivatedRequests++;
    }

    this.updateResponseTimeMetrics(response.responseTime);
  }

  public async recordError(error: RushError): Promise<void> {
    this.errorMetrics.totalErrors++;
    this.requestMetrics.failedRequests++;

    if (!error.status || error.status >= 500) {
      this.errorMetrics.serverErrors++;
    } else if (error.status >= 400) {
      this.errorMetrics.clientErrors++;
    }

    if (error.code === 'TIMEOUT' || error.code === '408') {
      this.errorMetrics.timeoutErrors++;
    }

    if (error.securityIssues && error.securityIssues.length > 0) {
      this.errorMetrics.securityErrors += error.securityIssues.length;
    }

    if (error.permissionIssues && error.permissionIssues.length > 0) {
      this.errorMetrics.permissionErrors += error.permissionIssues.length;
    }

    if (error.formatIssues && error.formatIssues.length > 0) {
      this.errorMetrics.formatErrors += error.formatIssues.length;
    }
  }

  private updateResponseTimeMetrics(responseTime: number): void {
    this.performanceHistory.push({
      dnsTime: 0,
      tcpTime: 0,
      tlsTime: 0,
      ttfb: 0,
      downloadTime: responseTime,
      totalTime: responseTime,
    });

    if (this.performanceHistory.length > this.maxHistorySize) {
      this.performanceHistory.shift();
    }

    const times = this.performanceHistory.map(p => p.totalTime);
    const sorted = [...times].sort((a, b) => a - b);
    
    this.requestMetrics.averageResponseTime = times.reduce((a, b) => a + b, 0) / times.length;
    this.requestMetrics.p50ResponseTime = this.percentile(sorted, 50);
    this.requestMetrics.p95ResponseTime = this.percentile(sorted, 95);
    this.requestMetrics.p99ResponseTime = this.percentile(sorted, 99);
  }

  private percentile(sorted: number[], p: number): number {
    const index = Math.ceil((sorted.length * p) / 100) - 1;
    return sorted[Math.max(0, index)] || 0;
  }

  public recordRetry(): void {
    this.requestMetrics.retriedRequests++;
    this.errorMetrics.retryAttempts++;
  }

  public recordFallbackActivation(): void {
    this.requestMetrics.backupActivatedRequests++;
    this.errorMetrics.fallbackActivations++;
  }

  public recordSecurityEvent(type: string): void {
    switch (type) {
      case 'validation_failure':
        this.securityMetrics.validationFailures++;
        break;
      case 'injection_attempt':
        this.securityMetrics.injectionAttempts++;
        break;
      case 'signature_failure':
        this.securityMetrics.signatureFailures++;
        break;
      case 'token_refresh':
        this.securityMetrics.tokenRefreshes++;
        break;
      case 'session_invalidation':
        this.securityMetrics.sessionInvalidations++;
        break;
      case 'blocked_request':
        this.securityMetrics.blockedRequests++;
        break;
    }
  }

  public async getMetrics(): Promise<TelemetryData> {
    const avgPerf = this.calculateAveragePerformance();
    
    return {
      clientInfo: this.clientInfo,
      requestMetrics: { ...this.requestMetrics },
      performanceMetrics: avgPerf,
      errorMetrics: { ...this.errorMetrics },
      securityMetrics: { ...this.securityMetrics },
    };
  }

  private calculateAveragePerformance(): PerformanceMetrics {
    if (this.performanceHistory.length === 0) {
      return {
        dnsTime: 0,
        tcpTime: 0,
        tlsTime: 0,
        ttfb: 0,
        downloadTime: 0,
        totalTime: 0,
      };
    }

    const count = this.performanceHistory.length;
    return {
      dnsTime: this.performanceHistory.reduce((sum, p) => sum + p.dnsTime, 0) / count,
      tcpTime: this.performanceHistory.reduce((sum, p) => sum + p.tcpTime, 0) / count,
      tlsTime: this.performanceHistory.reduce((sum, p) => sum + p.tlsTime, 0) / count,
      ttfb: this.performanceHistory.reduce((sum, p) => sum + p.ttfb, 0) / count,
      downloadTime: this.performanceHistory.reduce((sum, p) => sum + p.downloadTime, 0) / count,
      totalTime: this.performanceHistory.reduce((sum, p) => sum + p.totalTime, 0) / count,
    };
  }

  public getClientInfo(): ClientInfo {
    return { ...this.clientInfo };
  }

  public async reset(): Promise<void> {
    this.requestMetrics = this.initRequestMetrics();
    this.errorMetrics = this.initErrorMetrics();
    this.securityMetrics = this.initSecurityMetrics();
    this.performanceHistory = [];
  }

  public async exportMetrics(): Promise<string> {
    const data = await this.getMetrics();
    return JSON.stringify(data, null, 2);
  }

  public getSuccessRate(): number {
    if (this.requestMetrics.totalRequests === 0) return 0;
    return (this.requestMetrics.successfulRequests / this.requestMetrics.totalRequests) * 100;
  }

  public getCacheHitRate(): number {
    if (this.requestMetrics.totalRequests === 0) return 0;
    return (this.requestMetrics.cachedRequests / this.requestMetrics.totalRequests) * 100;
  }

  public getErrorRate(): number {
    if (this.requestMetrics.totalRequests === 0) return 0;
    return (this.errorMetrics.totalErrors / this.requestMetrics.totalRequests) * 100;
  }
}
