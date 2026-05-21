import {
  createRushClient,
  RushClient,
  RushConfig,
  RushRequest,
  Permission,
  DataPermission,
  QueueJumpRequest,
  TelemetryData,
  RushError,
} from '../src';

async function basicUsage() {
  const client = createRushClient({
    baseURL: 'https://api.example.com',
    timeout: 30000,
    retryAttempts: 3,
    retryDelay: 1000,
    enableCache: true,
    cacheTTL: 60000,
    enableBackup: true,
    backupURL: 'https://backup-api.example.com',
    enableTelemetry: true,
    securityLevel: 'high',
    onError: (error: RushError) => {
      console.error('Request failed:', error.code, error.message);
    },
    onSuccess: (response) => {
      console.log('Request succeeded:', response.status);
    },
    onRetry: (attempt, error) => {
      console.log(`Retrying request, attempt ${attempt}:`, error.message);
    },
    onFallback: (reason) => {
      console.log('Activating backup endpoint:', reason);
    },
  });

  const response = await client.get('/users/123');
  console.log('User data:', response.data);
}

async function withPermissions() {
  const client = createRushClient({
    baseURL: 'https://api.example.com',
  });

  const permissions: Permission[] = [
    {
      id: 'user_read',
      name: 'read_users',
      type: 'role',
      scope: 'action',
      action: 'read',
      expiresAt: Date.now() + 3600000,
    },
    {
      id: 'user_write',
      name: 'write_users',
      type: 'role',
      scope: 'action',
      action: 'write',
      conditions: [
        { field: 'role', operator: 'eq', value: 'admin' },
      ],
    },
  ];

  await client.setPermissions(permissions);

  const dataPermissions: DataPermission[] = [
    {
      field: 'email',
      operations: ['read', 'write'],
      validation: {
        required: true,
        type: 'string',
        pattern: /^[^\s@]+@[^\s@]+\.[^\s@]+$/,
      },
      filter: {
        allowedValues: ['@example.com'],
      },
    },
    {
      field: 'age',
      operations: ['read', 'write'],
      validation: {
        type: 'number',
      },
      filter: {
        range: { min: 18, max: 120 },
      },
    },
  ];

  await client.setDataPermissions(dataPermissions);

  const request: RushRequest = {
    url: '/users',
    method: 'POST',
    data: {
      email: 'user@example.com',
      age: 25,
      name: 'John Doe',
    },
    permissions: [permissions[0]],
    rushLevel: 'high',
    enableQueueJump: true,
  };

  try {
    const response = await client.request(request);
    console.log('User created:', response.data);
  } catch (error) {
    console.error('Failed to create user:', error);
  }
}

async function queueJumpValidation() {
  const client = createRushClient({
    baseURL: 'https://api.example.com',
  });

  const queueRequest: QueueJumpRequest = {
    requestId: 'req_12345',
    rushLevel: 'critical',
    userPriority: 85,
    resource: 'concert_tickets',
    estimatedDuration: 5000,
  };

  const validation = await client.validateQueueJump(queueRequest);

  if (validation.valid) {
    console.log('Queue jump approved:', validation);
  } else {
    console.log('Queue jump denied:', validation.reasons);
  }

  if (validation.warnings.length > 0) {
    console.log('Warnings:', validation.warnings);
  }

  const response = await client.post('/rush/purchase', {
    tickets: 2,
  }, {
    rushLevel: queueRequest.rushLevel,
    enableQueueJump: true,
  });
}

async function errorHandling() {
  const client = createRushClient({
    baseURL: 'https://api.example.com',
    enableBackup: true,
    backupURL: 'https://backup.example.com',
  });

  try {
    const response = await client.get('/critical-data');
    console.log('Data retrieved:', response.data);
  } catch (error) {
    const rushError = error as RushError;

    console.error('Error details:', {
      code: rushError.code,
      message: rushError.message,
      status: rushError.status,
      requestId: rushError.requestId,
      retryable: rushError.retryable,
      fallbackable: rushError.fallbackable,
    });

    if (rushError.securityIssues?.length) {
      console.error('Security issues:', rushError.securityIssues);
    }

    if (rushError.permissionIssues?.length) {
      console.error('Permission issues:', rushError.permissionIssues);
    }

    if (rushError.formatIssues?.length) {
      console.error('Format issues:', rushError.formatIssues);
    }

    await client.errorStorage.store(rushError);
  }
}

async function retryStoredError() {
  const client = createRushClient({
    baseURL: 'https://api.example.com',
  });

  const storedErrors = await client.getStoredErrors(10, 0);
  console.log('Stored errors:', storedErrors.length);

  if (storedErrors.length > 0) {
    const firstError = storedErrors[0];
    console.log('Retrying request:', firstError.requestId);

    try {
      const response = await client.retryError(firstError.requestId!);
      console.log('Retry succeeded:', response.data);
    } catch (error) {
      console.error('Retry failed:', error);
    }
  }
}

async function telemetryAndMetrics() {
  const client = createRushClient({
    baseURL: 'https://api.example.com',
    enableTelemetry: true,
  });

  await client.get('/dashboard');
  await client.post('/orders', { items: [] });
  await client.get('/products', { category: 'electronics' });

  const metrics = await client.getMetrics();

  console.log('=== Telemetry Data ===');
  console.log('Client Info:', metrics.clientInfo);
  console.log('Request Metrics:', metrics.requestMetrics);
  console.log('Error Metrics:', metrics.errorMetrics);
  console.log('Security Metrics:', metrics.securityMetrics);
  console.log('Performance Metrics:', metrics.performanceMetrics);

  const clientInfo = client.getClientInfo();
  console.log('\nDevice Info:', {
    platform: clientInfo.platform,
    os: `${clientInfo.os} ${clientInfo.osVersion}`,
    browser: `${clientInfo.browser} ${clientInfo.browserVersion}`,
    deviceType: clientInfo.deviceType,
    screen: clientInfo.screenResolution,
    network: clientInfo.networkType,
    locale: clientInfo.locale,
    timezone: clientInfo.timezone,
  });
}

async function interceptors() {
  const client = createRushClient({
    baseURL: 'https://api.example.com',
  });

  client.addRequestInterceptor(async (config) => {
    console.log('Request interceptor - URL:', config.url);
    
    config.headers = {
      ...config.headers,
      'X-Custom-Header': 'custom-value',
      'X-Request-Time': new Date().toISOString(),
    };

    if (config.data && typeof config.data === 'object') {
      config.data = {
        ...config.data,
        clientTimestamp: Date.now(),
      };
    }

    return config;
  });

  client.addResponseInterceptor(async (response) => {
    console.log('Response interceptor - Status:', response.status);
    
    response.telemetryData = {
      clientInfo: {} as any,
      requestMetrics: {} as any,
      performanceMetrics: {} as any,
      errorMetrics: {} as any,
      securityMetrics: {} as any,
    };

    return response;
  });

  client.addErrorInterceptor(async (error) => {
    console.error('Error interceptor - Code:', error.code);
    
    if (error.status === 401) {
      console.log('Unauthorized - triggering token refresh');
    }

    if (error.securityIssues?.length) {
      console.error('Security breach detected:', error.securityIssues);
    }

    return error;
  });

  await client.get('/protected-resource');
}

async function cacheManagement() {
  const client = createRushClient({
    baseURL: 'https://api.example.com',
    enableCache: true,
    cacheTTL: 300000,
  });

  await client.get('/products', { category: 'electronics' });
  
  await client.get('/products', { category: 'electronics' });

  const metrics = await client.getMetrics();
  console.log('Cache hit rate:', 
    (metrics.requestMetrics.cachedRequests / metrics.requestMetrics.totalRequests * 100).toFixed(2) + '%'
  );

  const cacheStats = (client as any).cacheManager?.getStats();
  if (cacheStats) {
    console.log('Cache Stats:', cacheStats);
  }
}

async function securityValidation() {
  const client = createRushClient({
    baseURL: 'https://api.example.com',
    securityLevel: 'high',
  });

  const maliciousData = {
    name: 'John Doe',
    email: 'john@example.com',
    bio: '<script>alert("XSS")</script>',
    sql: "'; DROP TABLE users; --",
  };

  try {
    const response = await client.post('/users', maliciousData);
    console.log('Request succeeded:', response.data);
  } catch (error) {
    const rushError = error as RushError;
    
    if (rushError.securityIssues?.length) {
      console.error('Security issues detected:', rushError.securityIssues);
    }
  }
}

async function advancedConfiguration() {
  const client = createRushClient({
    baseURL: 'https://api.example.com',
    timeout: 60000,
    retryAttempts: 5,
    retryDelay: 2000,
    enableCache: true,
    cacheTTL: 600000,
    enableBackup: true,
    backupURL: 'https://backup.example.com',
    enableTelemetry: true,
    securityLevel: 'high',
    tokenRefreshURL: 'https://auth.example.com/refresh',
    onError: (error) => {
      console.error('Error:', error.code, error.message);
    },
  });

  client.updateConfig({
    timeout: 30000,
    retryAttempts: 3,
  });

  const response = await client.get('/api/v2/resource', undefined, {
    permissions: [
      {
        id: 'resource_read',
        name: 'read_resource',
        type: 'role',
        scope: 'resource',
        resource: '/api/v2/resource',
      },
    ],
    rushLevel: 'critical',
    enableQueueJump: true,
    bypassCache: false,
    backupEnabled: true,
    securityContext: {
      token: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...',
      userId: 'user_123',
      sessionId: 'session_456',
      deviceId: 'device_789',
      fingerprint: 'abc123def456',
    },
  });

  console.log('Advanced request completed:', response.success);
}

async function main() {
  console.log('=== Rush SDK Usage Examples ===\n');

  console.log('1. Basic Usage');
  await basicUsage();

  console.log('\n2. With Permissions');
  await withPermissions();

  console.log('\n3. Queue Jump Validation');
  await queueJumpValidation();

  console.log('\n4. Error Handling');
  await errorHandling();

  console.log('\n5. Retry Stored Error');
  await retryStoredError();

  console.log('\n6. Telemetry and Metrics');
  await telemetryAndMetrics();

  console.log('\n7. Interceptors');
  await interceptors();

  console.log('\n8. Cache Management');
  await cacheManagement();

  console.log('\n9. Security Validation');
  await securityValidation();

  console.log('\n10. Advanced Configuration');
  await advancedConfiguration();

  console.log('\n=== All Examples Completed ===');
}

if (require.main === module) {
  main().catch(console.error);
}

export { main };
