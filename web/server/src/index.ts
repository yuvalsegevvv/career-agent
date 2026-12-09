import Fastify from 'fastify';
import fastifyStatic from '@fastify/static';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { pool } from './db.js';
import { getStatus } from './status.js';
import { HttpError, planRoutes } from './plans.js';
import { skillRoutes } from './skills.js';
import { jobRoutes } from './jobs.js';
import { runRoutes } from './run.js';
import { resumeRoutes } from './resume.js';
import { learnedRoutes } from './learned.js';
import { ZodError } from 'zod';

const app = Fastify({ logger: { level: process.env.LOG_LEVEL ?? 'info' } });

// Bad input → 400 with the reason; our own HttpError → its status; anything else → 500 (logged).
// Must be set BEFORE registering plugins: a plugin copies the error handler when it is registered.
app.setErrorHandler((err, req, reply) => {
  if (err instanceof ZodError) return reply.code(400).send({ error: 'invalid request', issues: err.issues });
  if (err instanceof HttpError) return reply.code(err.statusCode).send({ error: err.message });
  const status = (err as { statusCode?: number }).statusCode;          // Fastify's own client errors (bad JSON, ...)
  if (status && status >= 400 && status < 500) return reply.code(status).send({ error: (err as Error).message });
  req.log.error(err);
  return reply.code(500).send({ error: 'internal error' });
});

app.get('/api/health', { logLevel: 'warn' }, async () => {   // healthcheck every 30s: keep it out of the log
  await pool.query('SELECT 1');
  return { ok: true };
});

app.get('/api/status', async () => getStatus());
await app.register(planRoutes);
await app.register(skillRoutes);
await app.register(jobRoutes);
await app.register(runRoutes);
await app.register(resumeRoutes);
await app.register(learnedRoutes);

// Unknown /api route → JSON 404 (not the React app).
app.all('/api/*', async (_req, reply) => reply.code(404).send({ error: 'not found' }));

// Production: serve the built React app (dist/client) and fall back to index.html for client-side routes.
const here = path.dirname(fileURLToPath(import.meta.url));          // dist/server/src
const clientDir = path.resolve(here, '../../client');
if (existsSync(clientDir)) {
  await app.register(fastifyStatic, { root: clientDir, wildcard: false });
  app.setNotFoundHandler((_req, reply) => reply.sendFile('index.html'));
}

const port = Number(process.env.PORT ?? 3001);
await app.listen({ host: process.env.HOST ?? '127.0.0.1', port });

for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, async () => { await app.close(); await pool.end(); process.exit(0); });
}
