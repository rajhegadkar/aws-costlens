import 'dotenv/config';
import express, { Request, Response, NextFunction } from 'express';
import cors from 'cors';
import compression from 'compression';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { apiRouter } from './routes/api.js';
import { authMiddleware, isUsingDefaultCredentials, isWeakPassword } from './security/auth.js';
import { apiRateLimiter } from './security/rateLimiter.js';
import { globalCache } from './cache/fileCache.js';
import { flushCostExplorerUsageSync } from './security/awsGuard.js';
import { APP_VERSION } from './version.js';
import { HttpError } from './http.js';

export const app = express();
const PORT = Number(process.env.PORT) || 4000;
const HOST = process.env.HOST || '127.0.0.1';

app.disable('x-powered-by');
// v3.1: '/API/x' must never be treated as '/api/x' by one layer and differently by another.
app.set('case sensitive routing', true);
app.set('strict routing', false);

// Only trust X-Forwarded-* when explicitly configured (e.g. TRUST_PROXY=1 behind one reverse proxy).
if (process.env.TRUST_PROXY) {
  const tp = process.env.TRUST_PROXY;
  app.set('trust proxy', /^\d+$/.test(tp) ? Number(tp) : tp);
}

const isHttps = process.env.HTTPS === 'true';

// Security headers
app.use((_req: Request, res: Response, next: NextFunction) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader(
    'Content-Security-Policy',
    [
      "default-src 'self'",
      "script-src 'self'",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob:",
      "font-src 'self' data:",
      "connect-src 'self'",
      "object-src 'none'",
      "base-uri 'self'",
      "form-action 'self'",
      "frame-ancestors 'none'"
    ].join('; ')
  );
  if (isHttps) {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  next();
});

// gzip/deflate for API JSON, CSV and the built JS/CSS (the charts bundle drops from ~420 kB to
// ~120 kB). PDFs and images are skipped because they are already compressed.
app.use(compression({ threshold: 1024 }));

// v3.1: same-origin by default. Cross-origin access only for origins listed in CORS_ORIGIN.
const allowedOrigins = (process.env.CORS_ORIGIN || '')
  .split(',')
  .map(s => s.trim())
  .filter(Boolean);
if (allowedOrigins.length > 0) {
  app.use(cors({ origin: allowedOrigins, credentials: false }));
}

app.use(express.json({ limit: '100kb' }));

// Minimal unauthenticated health check for container orchestrators (no internal stats).
app.get('/health', (_req: Request, res: Response) => {
  res.json({ status: 'healthy', version: APP_VERSION, mode: 'READ_ONLY' });
});

// All API traffic: rate limit -> auth -> routes. Mounted once, so every casing of /api goes
// through the same chain (Express mount matching is case-insensitive; auth now runs inside it).
const apiMount = express.Router({ caseSensitive: true });
// Billing data and session tokens must never be stored by the browser cache or a proxy
apiMount.use((_req: Request, res: Response, next: NextFunction) => {
  res.setHeader('Cache-Control', 'no-store');
  next();
});
apiMount.use(apiRateLimiter, authMiddleware, apiRouter);
apiMount.use((req: Request, res: Response) => {
  res.status(404).json({ error: `API endpoint not found: ${req.method} ${req.baseUrl}${req.path}` });
});
app.use('/api', apiMount);
// Any other casing of /api (e.g. /API/...) is not an API route: answer 404, never the SPA or data.
app.use((req: Request, res: Response, next: NextFunction) => {
  const p = req.path.toLowerCase();
  if (p === '/api' || p.startsWith('/api/')) {
    return res.status(404).json({ error: 'Not found' });
  }
  next();
});

// Production: serve static frontend build if index.html exists
const staticDistPath = path.resolve(process.cwd(), 'dist');
const indexHtmlPath = path.join(staticDistPath, 'index.html');
if (fs.existsSync(indexHtmlPath)) {
  app.use(['/server', '/dist-server'], (_req: Request, res: Response) => {
    res.status(404).end();
  });
  app.use(
    express.static(staticDistPath, {
      index: false,
      setHeaders: (res, filePath) => {
        // Vite gives built files a content hash, so they can be cached for a year; everything else
        // (theme-init.js, index.html) is revalidated so an upgrade is picked up immediately.
        if (filePath.includes(`${path.sep}assets${path.sep}`)) {
          res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        } else {
          res.setHeader('Cache-Control', 'no-cache');
        }
      }
    })
  );
  app.get('*', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(indexHtmlPath);
  });
}

// Global error handler: details go to the server log, clients get a generic message.
app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
  if (err instanceof HttpError) {
    return res.status(err.status).json({ error: err.message });
  }
  if (err?.type === 'entity.too.large' || err?.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'Invalid request body' });
  }
  console.error('[Server Error]', err?.stack || err?.message || err);
  res.status(500).json({ error: 'Internal Server Error' });
});

function getLocalIpAddresses(): string[] {
  const interfaces = os.networkInterfaces();
  const addresses: string[] = [];
  for (const name of Object.keys(interfaces)) {
    for (const net of interfaces[name] || []) {
      if (net.family === 'IPv4' && !net.internal) {
        addresses.push(net.address);
      }
    }
  }
  return addresses;
}

export function isLoopbackHost(host: string): boolean {
  return host === '127.0.0.1' || host === 'localhost' || host === '::1';
}

/**
 * Startup safety gate: refuse to listen on a network interface with the default or a weak
 * password. Loopback-only use with defaults is allowed (with a warning) for first-run setup.
 */
export function assertSafeToListen(host: string): void {
  if (!isLoopbackHost(host) && isWeakPassword()) {
    throw new Error(
      `Refusing to start on HOST=${host} with the default or a weak admin password. ` +
        'Set APP_ADMIN_PASSWORD (10+ characters) in .env, or use HOST=127.0.0.1 for local-only access.'
    );
  }
}

if (process.env.NODE_ENV !== 'test') {
  try {
    assertSafeToListen(HOST);
  } catch (e: any) {
    console.error(`\n[STARTUP BLOCKED] ${e.message}\n`);
    process.exit(1);
  }

  const server = app.listen(PORT, HOST, () => {
    console.log('=====================================================');
    console.log(`AWS COSTLENS v${APP_VERSION} (READ-ONLY) SERVER STARTED`);
    console.log(`Local URL:   http://localhost:${PORT}`);
    if (!isLoopbackHost(HOST)) {
      for (const ip of getLocalIpAddresses()) {
        console.log(`Network LAN: http://${ip}:${PORT}`);
      }
      if (!isHttps) {
        console.log('WARNING: LAN access over plain HTTP. Put a TLS reverse proxy in front (see README).');
      }
    } else {
      console.log('Listening on this computer only (HOST=127.0.0.1).');
    }
    console.log('Read-Only Safety Guard: ENFORCED');
    if (isUsingDefaultCredentials()) {
      console.log('WARNING: Default admin password in use. Set APP_ADMIN_USER / APP_ADMIN_PASSWORD in .env.');
    }
    console.log('=====================================================');
  });

  server.on('error', (err: NodeJS.ErrnoException) => {
    if (err.code === 'EADDRINUSE') {
      console.error(`\n[STARTUP BLOCKED] Port ${PORT} is already in use. Close the other copy of AWS CostLens or set PORT in .env.\n`);
    } else {
      console.error('\n[STARTUP BLOCKED]', err.message, '\n');
    }
    process.exit(1);
  });

  const gracefulShutdown = (signal: string) => {
    console.log(`\n[${signal}] Flushing cache and shutting down gracefully...`);
    globalCache.flushSync();
    flushCostExplorerUsageSync();
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 5000).unref();
  };

  process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
  process.on('SIGINT', () => gracefulShutdown('SIGINT'));
}
