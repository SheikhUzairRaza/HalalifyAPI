import express from 'express';
import cors from 'cors';
import path from 'path';
import { fileURLToPath } from 'url';
import swaggerUi from 'swagger-ui-express';
import routes from './routes/index.js';
import errorHandler from './middlewares/error.middleware.js';
import swaggerSpec from './config/swagger.js';
import { env } from './config/env.js';
import { createMcpRouter } from '../mcp/dist/server.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();

// Built-in Middlewares
app.disable('x-powered-by');
const corsOptions = {
  origin: true,
  credentials: true,
  methods: ['GET', 'HEAD', 'PUT', 'PATCH', 'POST', 'DELETE', 'OPTIONS'],
  allowedHeaders: [
    'Content-Type',
    'Authorization',
    'Accept',
    'X-Requested-With',
    'X-API-Key',
    'Mcp-Session-Id',
  ],
  exposedHeaders: [
    'Mcp-Session-Id',
    'X-RateLimit-Limit',
    'X-RateLimit-Remaining',
    'X-RateLimit-Reset',
  ],
  optionsSuccessStatus: 204,
  maxAge: 86400,
};
app.use(cors(corsOptions));
app.options('/{*splat}', cors(corsOptions));
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
// Serve interactive test UI clients
app.get('/test', (req, res) => {
  res.sendFile(path.join(__dirname, '../test.html'));
});

app.get('/test-google', (req, res) => {
  res.sendFile(path.join(__dirname, '../google-test.html'));
});

// Swagger UI Documentation
app.use('/api/docs', swaggerUi.serve, swaggerUi.setup(swaggerSpec));
app.get('/api/docs.json', (req, res) => {
  res.setHeader('Content-Type', 'application/json');
  res.send(swaggerSpec);
});

// API Routes (Mounted under /api and /api/v1 for compatibility)
app.use('/api/v1', routes);
app.use('/api', routes);

// Official TypeScript MCP Server (Streamable HTTP at /mcp + OAuth 2.1 discovery)
app.use(
  createMcpRouter({
    internalApiBaseUrl: `http://127.0.0.1:${env.port}/api/v1`,
    publicBaseUrl: env.mcp.publicBaseUrl || undefined,
    accessSecret: env.jwt.accessSecret,
    freeApiKeys: env.mcp.freeApiKeys,
    rateLimitWindowMs: env.mcp.rateLimitWindowMs,
    rateLimitMax: env.mcp.rateLimitMax,
  })
);

// Global Error Handler
app.use(errorHandler);

export default app;
