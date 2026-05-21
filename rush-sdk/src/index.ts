export * from './types';
export { RushClient, createRushClient } from './core/client';
export { PermissionManager } from './core/permission';
export { ErrorStorage } from './core/storage';
export { TelemetryCollector } from './core/telemetry';
export { BackupManager } from './core/backup';
export { FormatHandler } from './core/format';
export { SecurityValidator } from './security/validator';
export { CacheManager } from './cache/manager';

import { RushClient, createRushClient } from './core/client';
import { RushConfig } from './types';

export default {
  createClient: (config: RushConfig) => createRushClient(config),
  RushClient,
};

export { RushConfig } from './types';
