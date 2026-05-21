import axios, { AxiosInstance, AxiosRequestConfig, AxiosResponse, AxiosError } from 'axios';
import axiosRetry from 'axios-retry';
import {
  RushConfig,
  RushRequest,
  RushResponse,
  RushError,
  RushWarning,
  Permission,
  DataPermission,
  Interceptors,
  QueueJumpRequest,
  QueueJumpValidation,
  TelemetryData,
  ClientInfo,
} from '../types';
import { SecurityValidator } from '../security/validator';
import { PermissionManager } from '../core/permission';
import { CacheManager } from '../cache/manager';
import { ErrorStorage } from '../core/storage';
import { TelemetryCollector } from '../core/telemetry';
import { FormatHandler } from '../core/format';
import { BackupManager } from '../core/backup';

export class RushClient {
  private client: AxiosInstance;
  private config: RushConfig;
  private interceptors: Interceptors;
  private securityValidator: SecurityValidator;
  private permissionManager: PermissionManager;
  private cacheManager: CacheManager;
  private errorStorage: ErrorStorage;
  private telemetryCollector: TelemetryCollector;
  private formatHandler: FormatHandler;
  private backupManager: BackupManager;
  private metrics: {
    requestCount: number;
    errorCount: number;
    retryCount: number;
    cacheHitCount: number;
    backupCount: number;
  };

  constructor(config: RushConfig) {
    this.config = {
      timeout: 30000,
      retryAttempts: 3,
      retryDelay: 1000,
      enableCache: true,
      cacheTTL: 300000,
      enableBackup: false,
      enableTelemetry: true,
      securityLevel: 'high',
      ...config,
    };

    this.client = this.createClient();
    this.interceptors = {
      request: [],
      response: [],
      error: [],
    };
    this.securityValidator = new SecurityValidator(this.config.securityLevel || 'high');
    this.permissionManager = new PermissionManager();
    this.cacheManager = new CacheManager({
      enabled: this.config.enableCache || false,
      ttl: this.config.cacheTTL || 300000,
      storage: 'memory',
    });
    this.errorStorage = new ErrorStorage();
    this.telemetryCollector = new TelemetryCollector();
    this.formatHandler = new FormatHandler();
    this.backupManager = new BackupManager(this.config.backupURL || '');
    this.metrics = {
      requestCount: 0,
      errorCount: 0,
      retryCount: 0,
      cacheHitCount: 0,
      backupCount: 0,
    };

    this.setupInterceptors();
    this.setupRetryLogic();
  }

  private createClient(): AxiosInstance {
    return axios.create({
      baseURL: this.config.baseURL,
      timeout: this.config.timeout,
      headers: {
        'Content-Type': 'application/json',
        'X-Request-Source': 'rush-sdk',
        'X-SDK-Version': '2.1.0',
      },
    });
  }

  private setupInterceptors(): void {
    this.client.interceptors.request.use(
      async (config) => {
        const rushRequest = await this.prepareRequest(config as unknown as RushRequest);
        return rushRequest as unknown as AxiosRequestConfig;
      },
      (error) => this.handleRequestError(error)
    );

    this.client.interceptors.response.use(
      async (response) => {
        return await this.handleResponse(response);
      },
      async (error) => {
        return await this.handleResponseError(error);
      }
    );
  }

  private setupRetryLogic(): void {
    axiosRetry(this.client, {
      retries: this.config.retryAttempts || 3,
      retryDelay: (retryCount) => {
        const delay = this.config.retryDelay || 1000;
        return delay * Math.pow(2, retryCount - 1);
      },
      retryCondition: (error) => {
        return this.isRetryableError(error);
      },
      onRetry: (retryCount, error) => {
        this.metrics.retryCount++;
        this.config.onRetry?.(retryCount, error);
      },
    });
  }

  private isRetryableError(error: AxiosError): boolean {
    if (!error.response) {
      return true;
    }
    const status = error.response.status;
    return status >= 500 || status === 408 || status === 429;
  }

  private async prepareRequest(config: RushRequest): Promise<AxiosRequestConfig> {
    let processedConfig = { ...config };

    processedConfig.requestId = this.generateRequestId();
    processedConfig.timestamp = Date.now();

    for (const interceptor of this.interceptors.request) {
      processedConfig = await interceptor(processedConfig);
    }

    if (processedConfig.securityContext) {
      this.securityValidator.validateContext(processedConfig.securityContext);
    }

    if (processedConfig.permissions) {
      const validation = await this.permissionManager.validateRequestPermissions(
        processedConfig.permissions
      );
      if (!validation.valid) {
        throw this.createPermissionError('PERMISSION_VALIDATION_FAILED', validation);
      }
    }

    processedConfig.headers = {
      ...processedConfig.headers,
      'X-Request-ID': processedConfig.requestId,
      'X-Timestamp': processedConfig.timestamp.toString(),
      'X-Rush-Level': processedConfig.rushLevel || 'normal',
    };

    if (processedConfig.securityContext?.token) {
      processedConfig.headers['Authorization'] = `Bearer ${processedConfig.securityContext.token}`;
    }

    return this.formatHandler.prepareRequest(processedConfig);
  }

  private async handleResponse(response: AxiosResponse): Promise<AxiosResponse> {
    const rushResponse: RushResponse = {
      success: response.status >= 200 && response.status < 300,
      data: response.data,
      status: response.status,
      statusText: response.statusText,
      headers: response.headers as Record<string, string>,
      requestId: response.headers['x-request-id'] as string || '',
      timestamp: Date.now(),
      responseTime: Date.now() - (Number(response.config.headers['X-Timestamp']) || Date.now()),
      securityVerified: true,
      permissionsValid: true,
      dataPermissionsValid: true,
      formatValid: true,
      encodingCorrect: true,
    };

    for (const interceptor of this.interceptors.response) {
      await interceptor(rushResponse);
    }

    this.config.onSuccess?.(rushResponse);
    this.metrics.requestCount++;

    if (this.config.enableTelemetry) {
      await this.telemetryCollector.recordResponse(rushResponse);
    }

    return response;
  }

  private async handleResponseError(error: AxiosError): Promise<RushResponse> {
    const rushError = this.createRushError(error);
    this.metrics.errorCount++;

    if (this.config.enableTelemetry) {
      await this.telemetryCollector.recordError(rushError);
    }

    await this.errorStorage.store(rushError);

    for (const interceptor of this.interceptors.error) {
      const result = await interceptor(rushError);
      if (result) {
        throw result;
      }
    }

    if (rushError.fallbackable && this.config.enableBackup) {
      return await this.activateBackup(rushError);
    }

    this.config.onError?.(rushError);
    throw rushError;
  }

  private async activateBackup(error: RushError): Promise<RushResponse> {
    this.metrics.backupCount++;
    this.config.onFallback?.(error.message);

    try {
      const backupResponse = await this.backupManager.request(error.requestId || '');
      this.metrics.backupCount--;
      return backupResponse;
    } catch (backupError) {
      throw this.createRushError(backupError as AxiosError, 'BACKUP_FAILED');
    }
  }

  private handleRequestError(error: Error): never {
    const rushError: RushError = {
      name: 'RushRequestError',
      message: error.message,
      code: 'REQUEST_ERROR',
      timestamp: Date.now(),
      retryable: false,
      fallbackable: false,
      stored: false,
      originalError: error,
    };

    this.errorStorage.store(rushError);
    this.config.onError?.(rushError);
    throw rushError;
  }

  private generateRequestId(): string {
    const timestamp = Date.now().toString(36);
    const random = Math.random().toString(36).substring(2, 15);
    const random2 = Math.random().toString(36).substring(2, 15);
    return `rush_${timestamp}_${random}_${random2}`;
  }

  private createPermissionError(code: string, validation: any): RushError {
    return {
      name: 'PermissionError',
      message: `Permission validation failed: ${validation.reasons.join(', ')}`,
      code,
      timestamp: Date.now(),
      retryable: false,
      fallbackable: false,
      permissionIssues: validation.issues,
    };
  }

  private createRushError(error: any, fallbackCode?: string): RushError {
    const axiosError = error as AxiosError;
    return {
      name: axiosError.name || 'RushError',
      message: axiosError.message || 'Unknown error',
      code: fallbackCode || this.mapStatusToCode(axiosError.response?.status),
      status: axiosError.response?.status,
      requestId: axiosError.config?.headers['X-Request-ID'] as string,
      timestamp: Date.now(),
      retryable: this.isRetryableError(axiosError),
      fallbackable: axiosError.response?.status === 503 || axiosError.response?.status === 504,
      stored: true,
      originalError: axiosError,
      context: {
        url: axiosError.config?.url,
        method: axiosError.config?.method,
      },
    };
  }

  private mapStatusToCode(status?: number): string {
    const statusCodes: Record<number, string> = {
      400: 'BAD_REQUEST',
      401: 'UNAUTHORIZED',
      403: 'FORBIDDEN',
      404: 'NOT_FOUND',
      408: 'TIMEOUT',
      429: 'RATE_LIMITED',
      500: 'INTERNAL_ERROR',
      502: 'BAD_GATEWAY',
      503: 'SERVICE_UNAVAILABLE',
      504: 'GATEWAY_TIMEOUT',
    };
    return statusCodes[status || 0] || 'UNKNOWN_ERROR';
  }

  public async request<T = any>(config: RushRequest): Promise<RushResponse<T>> {
    if (!config.bypassCache && this.config.enableCache) {
      const cached = await this.cacheManager.get<T>(config.url, config.params);
      if (cached) {
        this.metrics.cacheHitCount++;
        return {
          ...cached,
          cacheHit: true,
        };
      }
    }

    try {
      const response = await this.client.request<RushResponse<T>>(config);
      const rushResponse = response as unknown as RushResponse<T>;

      if (!config.bypassCache && this.config.enableCache) {
        await this.cacheManager.set(config.url, config.params, rushResponse);
      }

      return rushResponse;
    } catch (error) {
      throw error as RushError;
    }
  }

  public async get<T = any>(
    url: string,
    params?: Record<string, any>,
    config?: Partial<RushRequest>
  ): Promise<RushResponse<T>> {
    return this.request<T>({
      url,
      method: 'GET',
      params,
      ...config,
    });
  }

  public async post<T = any>(
    url: string,
    data?: any,
    config?: Partial<RushRequest>
  ): Promise<RushResponse<T>> {
    return this.request<T>({
      url,
      method: 'POST',
      data,
      ...config,
    });
  }

  public async put<T = any>(
    url: string,
    data?: any,
    config?: Partial<RushRequest>
  ): Promise<RushResponse<T>> {
    return this.request<T>({
      url,
      method: 'PUT',
      data,
      ...config,
    });
  }

  public async delete<T = any>(
    url: string,
    config?: Partial<RushRequest>
  ): Promise<RushResponse<T>> {
    return this.request<T>({
      url,
      method: 'DELETE',
      ...config,
    });
  }

  public async validateQueueJump(request: QueueJumpRequest): Promise<QueueJumpValidation> {
    const reasons: string[] = [];
    const warnings: string[] = [];
    let priority = request.userPriority;

    if (request.rushLevel === 'critical' && priority < 100) {
      reasons.push('Critical rush requests require priority >= 100');
      priority = 100;
    } else if (request.rushLevel === 'high' && priority < 80) {
      warnings.push('High rush requests should have priority >= 80');
      priority = Math.max(priority, 80);
    }

    if (!request.resource) {
      warnings.push('No resource specified, using default queue');
    }

    return {
      valid: reasons.length === 0,
      reasons,
      warnings,
      priority,
      estimatedWait: this.calculateEstimatedWait(priority),
    };
  }

  private calculateEstimatedWait(priority: number): number {
    const baseTime = 1000;
    const priorityFactor = (100 - priority) / 100;
    return Math.floor(baseTime * priorityFactor);
  }

  public addRequestInterceptor(interceptor: Interceptors['request'][number]): void {
    this.interceptors.request.push(interceptor);
  }

  public addResponseInterceptor(interceptor: Interceptors['response'][number]): void {
    this.interceptors.response.push(interceptor);
  }

  public addErrorInterceptor(interceptor: Interceptors['error'][number]): void {
    this.interceptors.error.push(interceptor);
  }

  public async setPermissions(permissions: Permission[]): Promise<void> {
    await this.permissionManager.setPermissions(permissions);
  }

  public async setDataPermissions(dataPermissions: DataPermission[]): Promise<void> {
    await this.permissionManager.setDataPermissions(dataPermissions);
  }

  public async getMetrics(): Promise<TelemetryData> {
    return await this.telemetryCollector.getMetrics();
  }

  public async getStoredErrors(
    limit?: number,
    offset?: number
  ): Promise<RushError[]> {
    return await this.errorStorage.list(limit, offset);
  }

  public async retryError(requestId: string): Promise<RushResponse> {
    const error = await this.errorStorage.retrieve(requestId);
    if (!error) {
      throw new Error(`No stored error found for requestId: ${requestId}`);
    }

    await this.errorStorage.clear(requestId);

    return this.request({
      url: error.context?.url as string || '',
      method: (error.context?.method as any) || 'GET',
      requestId,
    });
  }

  public getClientInfo(): ClientInfo {
    return this.telemetryCollector.getClientInfo();
  }

  public updateConfig(config: Partial<RushConfig>): void {
    this.config = { ...this.config, ...config };
  }

  public destroy(): void {
    this.client.interceptors.request.clear();
    this.client.interceptors.response.clear();
  }
}

export function createRushClient(config: RushConfig): RushClient {
  return new RushClient(config);
}
