import express, { Request, Response, NextFunction } from 'express';
import { RushServer, RushServerConfig, createRushServer } from './server';

const config: RushServerConfig = {
  port: 3000,
  enableHealthCheck: true,
  enableMetrics: true,
  enableSecurityHeaders: true,
  cors: {
    origin: '*',
    credentials: true,
  },
  rateLimit: {
    windowMs: 60000,
    max: 100,
  },
  security: {
    enableCSRFProtection: true,
    enableContentTypeValidation: true,
    enableRequestSizeLimit: true,
    maxRequestSize: 1048576,
    enableIPWhitelist: false,
    allowedIPs: [],
  },
};

const app = express();
const rushServer = createRushServer(app, config);

app.post('/rush/purchase', async (req: Request, res: Response) => {
  try {
    const { productId, quantity, userId, rushLevel } = req.body;

    const validation = rushServer.validateRequest(req);
    if (!validation.valid) {
      return res.status(400).json({
        success: false,
        errors: validation.issues,
      });
    }

    const permissionCheck = await rushServer.checkPermissions(req, [
      {
        id: 'purchase_product',
        name: 'purchase_product',
        type: 'user',
        scope: 'action',
        action: 'purchase',
      },
    ]);

    if (!permissionCheck.valid) {
      return res.status(403).json({
        success: false,
        errors: permissionCheck.issues,
      });
    }

    const queuePosition = await rushServer.calculateQueuePosition(req, {
      rushLevel: rushLevel || 'normal',
      userPriority: req.body.priority || 50,
    });

    await new Promise(resolve => setTimeout(resolve, 100));

    res.json({
      success: true,
      data: {
        orderId: `ORD_${Date.now()}`,
        productId,
        quantity,
        queuePosition,
        estimatedWait: queuePosition.estimatedWait,
      },
      requestId: req.headers['x-request-id'],
      timestamp: Date.now(),
    });
  } catch (error) {
    console.error('Purchase error:', error);
    res.status(500).json({
      success: false,
      error: 'Internal server error',
    });
  }
});

app.get('/health', (req: Request, res: Response) => {
  res.json({
    status: 'healthy',
    uptime: process.uptime(),
    timestamp: Date.now(),
  });
});

app.get('/metrics', (req: Request, res: Response) => {
  const metrics = rushServer.getMetrics();
  res.json(metrics);
});

app.use((err: Error, req: Request, res: Response, next: NextFunction) => {
  console.error('Unhandled error:', err);
  
  rushServer.recordError({
    name: err.name,
    message: err.message,
    code: 'INTERNAL_ERROR',
    timestamp: Date.now(),
    context: {
      path: req.path,
      method: req.method,
    },
  });

  res.status(500).json({
    success: false,
    error: 'Internal server error',
    requestId: req.headers['x-request-id'],
  });
});

app.listen(config.port, () => {
  console.log(`Rush server listening on port ${config.port}`);
});

export { app, rushServer };
