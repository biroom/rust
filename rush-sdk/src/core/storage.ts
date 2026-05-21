import { RushError } from '../types';

const STORAGE_KEY_PREFIX = 'rush_error_';
const ERROR_LIST_KEY = 'rush_error_list';
const MAX_STORED_ERRORS = 1000;

export class ErrorStorage {
  private storage: Storage | null = null;
  private useLocalStorage: boolean = false;

  constructor() {
    if (typeof window !== 'undefined' && window.localStorage) {
      this.storage = window.localStorage;
      this.useLocalStorage = true;
    }
  }

  public async store(error: RushError): Promise<void> {
    try {
      error.stored = true;
      
      const list = await this.getErrorList();
      list.unshift(error.requestId || this.generateId());

      if (list.length > MAX_STORED_ERRORS) {
        const removedId = list.pop();
        if (removedId) {
          await this.removeError(removedId);
        }
      }

      this.saveErrorList(list);

      if (this.useLocalStorage && this.storage) {
        const key = STORAGE_KEY_PREFIX + (error.requestId || error.timestamp.toString());
        const errorData = JSON.stringify({
          ...error,
          originalError: error.originalError ? {
            name: error.originalError.name,
            message: error.originalError.message,
            stack: error.originalError.stack,
          } : undefined,
        });
        
        try {
          this.storage.setItem(key, errorData);
        } catch (e) {
          await this.handleStorageOverflow();
          this.storage.setItem(key, errorData);
        }
      } else {
        await this.storeInMemory(error);
      }
    } catch (err) {
      console.error('Failed to store error:', err);
    }
  }

  public async retrieve(requestId: string): Promise<RushError | null> {
    try {
      if (this.useLocalStorage && this.storage) {
        const key = STORAGE_KEY_PREFIX + requestId;
        const data = this.storage.getItem(key);
        if (data) {
          return JSON.parse(data) as RushError;
        }
      }
      return await this.retrieveFromMemory(requestId);
    } catch (err) {
      console.error('Failed to retrieve error:', err);
      return null;
    }
  }

  public async list(limit: number = 100, offset: number = 0): Promise<RushError[]> {
    try {
      const list = await this.getErrorList();
      const ids = list.slice(offset, offset + limit);
      const errors: RushError[] = [];

      for (const id of ids) {
        const error = await this.retrieve(id);
        if (error) {
          errors.push(error);
        }
      }

      return errors;
    } catch (err) {
      console.error('Failed to list errors:', err);
      return [];
    }
  }

  public async clear(requestId?: string): Promise<void> {
    try {
      if (requestId) {
        if (this.useLocalStorage && this.storage) {
          const key = STORAGE_KEY_PREFIX + requestId;
          this.storage.removeItem(key);
        }
        
        const list = await this.getErrorList();
        const newList = list.filter(id => id !== requestId);
        this.saveErrorList(newList);
      } else {
        if (this.useLocalStorage && this.storage) {
          const list = await this.getErrorList();
          for (const id of list) {
            this.storage.removeItem(STORAGE_KEY_PREFIX + id);
          }
          this.storage.removeItem(ERROR_LIST_KEY);
        }
        await this.clearMemory();
      }
    } catch (err) {
      console.error('Failed to clear errors:', err);
    }
  }

  private async getErrorList(): Promise<string[]> {
    if (this.useLocalStorage && this.storage) {
      const data = this.storage.getItem(ERROR_LIST_KEY);
      return data ? JSON.parse(data) : [];
    }
    return this.getMemoryErrorList();
  }

  private saveErrorList(list: string[]): void {
    if (this.useLocalStorage && this.storage) {
      this.storage.setItem(ERROR_LIST_KEY, JSON.stringify(list));
    }
    this.saveMemoryErrorList(list);
  }

  private removeError(requestId: string): void {
    if (this.useLocalStorage && this.storage) {
      this.storage.removeItem(STORAGE_KEY_PREFIX + requestId);
    }
    this.removeMemoryError(requestId);
  }

  private generateId(): string {
    return `error_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;
  }

  private async handleStorageOverflow(): Promise<void> {
    const list = await this.getErrorList();
    if (list.length > 0) {
      const removedCount = Math.ceil(list.length * 0.1);
      for (let i = 0; i < removedCount && list.length > 0; i++) {
        const removedId = list.pop();
        if (removedId) {
          this.removeError(removedId);
        }
      }
      this.saveErrorList(list);
    }
  }

  private memoryStore: Map<string, RushError> = new Map();
  private memoryList: string[] = [];

  private async storeInMemory(error: RushError): Promise<void> {
    const id = error.requestId || error.timestamp.toString();
    this.memoryStore.set(id, error);
    this.memoryList.unshift(id);
  }

  private async retrieveFromMemory(requestId: string): Promise<RushError | null> {
    return this.memoryStore.get(requestId) || null;
  }

  private getMemoryErrorList(): string[] {
    return [...this.memoryList];
  }

  private saveMemoryErrorList(list: string[]): void {
    this.memoryList = list;
  }

  private removeMemoryError(requestId: string): void {
    this.memoryStore.delete(requestId);
    this.memoryList = this.memoryList.filter(id => id !== requestId);
  }

  private async clearMemory(): Promise<void> {
    this.memoryStore.clear();
    this.memoryList = [];
  }

  public async exportErrors(): Promise<string> {
    const errors = await this.list(MAX_STORED_ERRORS, 0);
    return JSON.stringify(errors, null, 2);
  }

  public async importErrors(jsonData: string): Promise<number> {
    try {
      const errors: RushError[] = JSON.parse(jsonData);
      let imported = 0;

      for (const error of errors) {
        await this.store(error);
        imported++;
      }

      return imported;
    } catch (err) {
      console.error('Failed to import errors:', err);
      return 0;
    }
  }

  public async getErrorStats(): Promise<{
    total: number;
    byCode: Record<string, number>;
    byStatus: Record<string, number>;
    retryable: number;
    fallbackable: number;
  }> {
    const errors = await this.list(MAX_STORED_ERRORS, 0);
    
    const stats = {
      total: errors.length,
      byCode: {} as Record<string, number>,
      byStatus: {} as Record<string, number>,
      retryable: 0,
      fallbackable: 0,
    };

    for (const error of errors) {
      stats.byCode[error.code] = (stats.byCode[error.code] || 0) + 1;
      if (error.status) {
        const statusKey = error.status.toString();
        stats.byStatus[statusKey] = (stats.byStatus[statusKey] || 0) + 1;
      }
      if (error.retryable) stats.retryable++;
      if (error.fallbackable) stats.fallbackable++;
    }

    return stats;
  }
}
