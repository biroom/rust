import { CacheStrategy, RushResponse } from '../types';

interface CacheEntry<T = any> {
  data: RushResponse<T>;
  timestamp: number;
  ttl: number;
  key: string;
  accessCount: number;
  lastAccess: number;
  metadata?: Record<string, any>;
}

export class CacheManager {
  private strategy: CacheStrategy;
  private memoryCache: Map<string, CacheEntry> = new Map();
  private storage: Storage | null = null;
  private stats = {
    hits: 0,
    misses: 0,
    sets: 0,
    deletes: 0,
    size: 0,
  };

  constructor(strategy?: Partial<CacheStrategy>) {
    this.strategy = {
      enabled: true,
      ttl: 300000,
      storage: 'memory',
      varyBy: [],
      ...strategy,
    };

    if (this.strategy.storage !== 'memory' && typeof window !== 'undefined') {
      this.storage = window.localStorage;
    }

    this.loadFromStorage();
  }

  private getCacheKey(url: string, params?: Record<string, any>): string {
    let key = url;
    
    if (params) {
      const sortedParams = Object.keys(params)
        .sort()
        .map(k => `${k}=${JSON.stringify(params[k])}`)
        .join('&');
      key += `?${sortedParams}`;
    }

    if (this.strategy.varyBy && this.strategy.varyBy.length > 0) {
      const variations = this.strategy.varyBy.map(v => {
        const value = (params || {})[v] || 'default';
        return `${v}=${value}`;
      }).join('&');
      key += `&${variations}`;
    }

    const prefix = this.strategy.keyPrefix || 'rush_cache_';
    return `${prefix}${this.hashKey(key)}`;
  }

  private hashKey(key: string): string {
    let hash = 0;
    for (let i = 0; i < key.length; i++) {
      const char = key.charCodeAt(i);
      hash = ((hash << 5) - hash) + char;
      hash = hash & hash;
    }
    return Math.abs(hash).toString(36);
  }

  public async get<T = any>(url: string, params?: Record<string, any>): Promise<RushResponse<T> | null> {
    if (!this.strategy.enabled) {
      return null;
    }

    const key = this.getCacheKey(url, params);
    let entry = this.memoryCache.get(key);

    if (!entry && this.storage) {
      const stored = this.storage.getItem(key);
      if (stored) {
        try {
          entry = JSON.parse(stored);
          this.memoryCache.set(key, entry);
        } catch (e) {
          this.storage.removeItem(key);
        }
      }
    }

    if (!entry) {
      this.stats.misses++;
      return null;
    }

    const now = Date.now();
    if (now - entry.timestamp > entry.ttl) {
      await this.delete(key);
      this.stats.misses++;
      return null;
    }

    entry.accessCount++;
    entry.lastAccess = now;
    this.stats.hits++;

    return entry.data;
  }

  public async set<T = any>(
    url: string,
    params: Record<string, any> | undefined,
    data: RushResponse<T>,
    customTTL?: number
  ): Promise<void> {
    if (!this.strategy.enabled) {
      return;
    }

    const key = this.getCacheKey(url, params);
    const entry: CacheEntry<T> = {
      data,
      timestamp: Date.now(),
      ttl: customTTL || this.strategy.ttl,
      key,
      accessCount: 1,
      lastAccess: Date.now(),
    };

    this.memoryCache.set(key, entry);
    this.stats.sets++;
    this.stats.size = this.memoryCache.size;

    if (this.strategy.storage !== 'memory' && this.storage) {
      try {
        const maxSize = this.strategy.maxSize || 5 * 1024 * 1024;
        const currentSize = this.calculateStorageSize();
        const entrySize = JSON.stringify(entry).length;

        if (currentSize + entrySize > maxSize) {
          await this.evictOldEntries(entrySize);
        }

        this.storage.setItem(key, JSON.stringify(entry));
      } catch (e) {
        console.error('Failed to write to storage:', e);
        await this.evictOldEntries(0);
        try {
          this.storage?.setItem(key, JSON.stringify(entry));
        } catch (e2) {
          console.error('Failed to write to storage after eviction:', e2);
        }
      }
    }

    if (this.memoryCache.size > 1000) {
      this.cleanupExpired();
    }
  }

  public async delete(key: string): Promise<void> {
    this.memoryCache.delete(key);
    this.stats.deletes++;
    
    if (this.storage) {
      this.storage.removeItem(key);
    }
  }

  public async clear(): Promise<void> {
    this.memoryCache.clear();
    this.stats.size = 0;
    this.stats = { hits: 0, misses: 0, sets: 0, deletes: 0, size: 0 };

    if (this.storage) {
      const keys = Object.keys(this.storage).filter(k => 
        k.startsWith(this.strategy.keyPrefix || 'rush_cache_')
      );
      keys.forEach(k => this.storage?.removeItem(k));
    }
  }

  public async invalidate(pattern: string): Promise<number> {
    let count = 0;
    const regex = new RegExp(pattern);

    for (const key of this.memoryCache.keys()) {
      if (regex.test(key)) {
        await this.delete(key);
        count++;
      }
    }

    return count;
  }

  private loadFromStorage(): void {
    if (!this.storage) return;

    const keys = Object.keys(this.storage).filter(k => 
      k.startsWith(this.strategy.keyPrefix || 'rush_cache_')
    );

    for (const key of keys) {
      try {
        const data = this.storage.getItem(key);
        if (data) {
          const entry: CacheEntry = JSON.parse(data);
          if (Date.now() - entry.timestamp > entry.ttl) {
            this.storage.removeItem(key);
          } else {
            this.memoryCache.set(key, entry);
          }
        }
      } catch (e) {
        this.storage.removeItem(key);
      }
    }
  }

  private cleanupExpired(): void {
    const now = Date.now();
    const expiredKeys: string[] = [];

    for (const [key, entry] of this.memoryCache) {
      if (now - entry.timestamp > entry.ttl) {
        expiredKeys.push(key);
      }
    }

    for (const key of expiredKeys) {
      this.memoryCache.delete(key);
      if (this.storage) {
        this.storage.removeItem(key);
      }
    }
  }

  private calculateStorageSize(): number {
    if (!this.storage) return 0;

    let size = 0;
    const keys = Object.keys(this.storage).filter(k => 
      k.startsWith(this.strategy.keyPrefix || 'rush_cache_')
    );

    for (const key of keys) {
      const data = this.storage.getItem(key);
      if (data) {
        size += data.length + key.length;
      }
    }

    return size;
  }

  private async evictOldEntries(requiredSpace: number): Promise<void> {
    const entries = Array.from(this.memoryCache.entries())
      .map(([key, entry]) => ({ key, entry }))
      .sort((a, b) => {
        const scoreA = a.entry.accessCount / (Date.now() - a.entry.lastAccess + 1);
        const scoreB = b.entry.accessCount / (Date.now() - b.entry.lastAccess + 1);
        return scoreA - scoreB;
      });

    let freedSpace = 0;
    const entriesToRemove = Math.ceil(entries.length * 0.1);

    for (let i = 0; i < entriesToRemove && freedSpace < requiredSpace; i++) {
      const entry = entries[i];
      const entrySize = JSON.stringify(entry.entry).length;
      await this.delete(entry.key);
      freedSpace += entrySize;
    }
  }

  public getStats() {
    return {
      ...this.stats,
      hitRate: this.stats.sets > 0 
        ? (this.stats.hits / (this.stats.hits + this.stats.misses)) * 100 
        : 0,
    };
  }

  public getAllKeys(): string[] {
    return Array.from(this.memoryCache.keys());
  }

  public async getEntry<T = any>(key: string): Promise<CacheEntry<T> | null> {
    const entry = this.memoryCache.get(key);
    if (!entry) {
      if (this.storage) {
        const stored = this.storage.getItem(key);
        if (stored) {
          try {
            return JSON.parse(stored);
          } catch (e) {
            return null;
          }
        }
      }
      return null;
    }
    return entry;
  }

  public async getRemainingTTL(key: string): Promise<number> {
    const entry = await this.getEntry(key);
    if (!entry) return 0;
    
    const elapsed = Date.now() - entry.timestamp;
    return Math.max(0, entry.ttl - elapsed);
  }

  public updateStrategy(strategy: Partial<CacheStrategy>): void {
    this.strategy = { ...this.strategy, ...strategy };
  }

  public getStrategy(): CacheStrategy {
    return { ...this.strategy };
  }
}
