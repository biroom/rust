import axios, { AxiosInstance } from 'axios';
import { RushResponse, BackupConfig } from '../types';

interface CircuitBreakerState {
  failures: number;
  lastFailure: number;
  state: 'closed' | 'open' | 'half-open';
}

export class BackupManager {
  private primaryURL: string;
  private backupEndpoints: string[];
  private healthCheckInterval: number;
  private failbackEnabled: boolean;
  private circuitBreakerThreshold: number;
  private circuitBreakerTimeout: number;
  private circuitBreakers: Map<string, CircuitBreakerState> = new Map();
  private healthStatus: Map<string, boolean> = new Map();
  private activeEndpoint: string;
  private client: AxiosInstance;

  constructor(primaryURL: string, config?: BackupConfig) {
    this.primaryURL = primaryURL;
    this.backupEndpoints = config?.endpoints || [];
    this.healthCheckInterval = config?.healthCheckInterval || 30000;
    this.failbackEnabled = config?.failbackEnabled ?? true;
    this.circuitBreakerThreshold = config?.circuitBreakerThreshold || 5;
    this.circuitBreakerTimeout = config?.circuitBreakerTimeout || 60000;
    this.activeEndpoint = primaryURL;
    this.client = axios.create({
      timeout: 10000,
    });

    this.initializeCircuitBreakers();
  }

  private initializeCircuitBreakers(): void {
    this.circuitBreakers.set(this.primaryURL, {
      failures: 0,
      lastFailure: 0,
      state: 'closed',
    });

    for (const endpoint of this.backupEndpoints) {
      this.circuitBreakers.set(endpoint, {
        failures: 0,
        lastFailure: 0,
        state: 'closed',
      });
      this.healthStatus.set(endpoint, true);
    }
  }

  public async request(requestId: string): Promise<RushResponse> {
    const endpoints = this.getAvailableEndpoints();
    
    for (const endpoint of endpoints) {
      if (this.isCircuitBreakerOpen(endpoint)) {
        continue;
      }

      try {
        const response = await this.executeRequest(endpoint, requestId);
        this.recordSuccess(endpoint);
        this.updateActiveEndpoint(endpoint);
        return response;
      } catch (error) {
        this.recordFailure(endpoint);
        
        if (this.isLastEndpoint(endpoint, endpoints)) {
          throw error;
        }
      }
    }

    throw new Error('All backup endpoints have failed');
  }

  private async executeRequest(endpoint: string, requestId: string): Promise<RushResponse> {
    const url = `${endpoint}/rush/retry/${requestId}`;
    
    const response = await this.client.get(url);
    
    return {
      success: response.status >= 200 && response.status < 300,
      data: response.data,
      status: response.status,
      statusText: response.statusText,
      headers: response.headers as Record<string, string>,
      requestId,
      timestamp: Date.now(),
      responseTime: Date.now(),
      fromBackup: endpoint !== this.primaryURL,
    };
  }

  private getAvailableEndpoints(): string[] {
    const available: string[] = [this.activeEndpoint];
    
    for (const endpoint of this.backupEndpoints) {
      if (endpoint !== this.activeEndpoint && this.healthStatus.get(endpoint)) {
        available.push(endpoint);
      }
    }
    
    return available;
  }

  private isCircuitBreakerOpen(endpoint: string): boolean {
    const breaker = this.circuitBreakers.get(endpoint);
    if (!breaker) return true;

    if (breaker.state === 'closed') return false;

    if (breaker.state === 'open') {
      if (Date.now() - breaker.lastFailure > this.circuitBreakerTimeout) {
        breaker.state = 'half-open';
        return false;
      }
      return true;
    }

    return false;
  }

  private recordSuccess(endpoint: string): void {
    const breaker = this.circuitBreakers.get(endpoint);
    if (breaker) {
      breaker.failures = 0;
      breaker.state = 'closed';
    }
    this.healthStatus.set(endpoint, true);
  }

  private recordFailure(endpoint: string): void {
    const breaker = this.circuitBreakers.get(endpoint);
    if (breaker) {
      breaker.failures++;
      breaker.lastFailure = Date.now();

      if (breaker.failures >= this.circuitBreakerThreshold) {
        breaker.state = 'open';
      }
    }
    this.healthStatus.set(endpoint, false);
  }

  private updateActiveEndpoint(endpoint: string): void {
    if (endpoint !== this.activeEndpoint) {
      this.activeEndpoint = endpoint;
      
      if (this.failbackEnabled) {
        this.scheduleFailback();
      }
    }
  }

  private scheduleFailback(): void {
    setTimeout(() => {
      this.checkPrimaryHealth();
    }, this.circuitBreakerTimeout);
  }

  private async checkPrimaryHealth(): Promise<void> {
    if (this.primaryURL === this.activeEndpoint) return;

    try {
      const response = await this.client.get(`${this.primaryURL}/health`, {
        timeout: 5000,
      });

      if (response.status === 200) {
        const primaryBreaker = this.circuitBreakers.get(this.primaryURL);
        if (primaryBreaker && primaryBreaker.state === 'closed') {
          this.activeEndpoint = this.primaryURL;
        }
      }
    } catch (error) {
      // Primary still unhealthy, continue using current endpoint
    }
  }

  public async startHealthChecks(): Promise<void> {
    setInterval(async () => {
      await this.performHealthChecks();
    }, this.healthCheckInterval);
  }

  private async performHealthChecks(): Promise<void> {
    for (const endpoint of this.backupEndpoints) {
      try {
        const response = await this.client.get(`${endpoint}/health`, {
          timeout: 5000,
        });
        this.healthStatus.set(endpoint, response.status === 200);
      } catch (error) {
        this.healthStatus.set(endpoint, false);
      }
    }
  }

  public getCircuitBreakerStatus(endpoint: string): CircuitBreakerState | undefined {
    return this.circuitBreakers.get(endpoint);
  }

  public getAllCircuitBreakerStatus(): Map<string, CircuitBreakerState> {
    return new Map(this.circuitBreakers);
  }

  public getHealthStatus(): Map<string, boolean> {
    return new Map(this.healthStatus);
  }

  public getActiveEndpoint(): string {
    return this.activeEndpoint;
  }

  public async addBackupEndpoint(endpoint: string): Promise<void> {
    if (!this.backupEndpoints.includes(endpoint)) {
      this.backupEndpoints.push(endpoint);
      this.circuitBreakers.set(endpoint, {
        failures: 0,
        lastFailure: 0,
        state: 'closed',
      });
      this.healthStatus.set(endpoint, true);
    }
  }

  public async removeBackupEndpoint(endpoint: string): Promise<void> {
    const index = this.backupEndpoints.indexOf(endpoint);
    if (index !== -1) {
      this.backupEndpoints.splice(index, 1);
      this.circuitBreakers.delete(endpoint);
      this.healthStatus.delete(endpoint);
    }
  }

  public async resetCircuitBreaker(endpoint: string): Promise<void> {
    const breaker = this.circuitBreakers.get(endpoint);
    if (breaker) {
      breaker.failures = 0;
      breaker.state = 'closed';
      breaker.lastFailure = 0;
    }
  }

  public async resetAllCircuitBreakers(): Promise<void> {
    for (const endpoint of this.circuitBreakers.keys()) {
      await this.resetCircuitBreaker(endpoint);
    }
  }

  public destroy(): void {
    this.circuitBreakers.clear();
    this.healthStatus.clear();
  }
}
