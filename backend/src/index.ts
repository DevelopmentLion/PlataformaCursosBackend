import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { logger } from 'hono/logger';
import { secureHeaders } from 'hono/secure-headers';
import type { AppEnv, Env } from './types';
import { loadAuthUser, requireWriteAuth } from './lib/auth';
import authRoutes from './routes/auth';
import cursosRoutes from './routes/cursos';
import recursosRoutes from './routes/recursos';
import usuariosRoutes from './routes/usuarios';
import certificadosRoutes from './routes/certificados';
import resenasRoutes from './routes/resenas';
import pagosRoutes from './routes/pagos';
import mercadopagoRoutes from './routes/mercadopago';

const app = new Hono<AppEnv>();

const resolveOrigin = (env: Env, origin: string | undefined): string => {
  const configured = (env.CORS_ORIGINS ?? '*').trim();

  if (!configured || configured === '*') return origin ?? '*';

  const allowed = configured
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);

  if (!origin) return allowed[0] ?? '';
  return allowed.includes(origin) ? origin : allowed[0] ?? '';
};

app.use('*', logger());
// Las imágenes de portada y los archivos de recursos se sirven desde este
// Worker y se muestran en el frontend (otro origen), por eso se permite
// incrustarlos entre sitios.
// xFrameOptions se desactiva porque el valor por defecto (SAMEORIGIN) hacía
// que el navegador bloqueara los PDFs/archivos embebidos en la plataforma.
app.use(
  '*',
  secureHeaders({
    crossOriginResourcePolicy: 'cross-origin',
    xFrameOptions: false,
  }),
);
app.use(
  '*',
  cors({
    origin: (origin, c) => resolveOrigin(c.env, origin),
    allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowHeaders: ['Content-Type', 'Authorization'],
    exposeHeaders: ['Content-Length'],
    maxAge: 86400,
  }),
);

// Carga el usuario del token sin bloquear las rutas públicas.
app.use('/api/*', loadAuthUser);

// Las escrituras pueden exigir token según AUTH_REQUIRED.
// Las rutas de autenticación siempre quedan abiertas.
app.use('/api/*', async (c, next) => {
  if (c.req.path.startsWith('/api/auth/')) return next();
  // Mercado Pago llama al webhook sin JWT; se valida con su propia firma.
  if (c.req.path === '/api/webhooks/mercadopago') return next();
  return requireWriteAuth(c, next);
});

app.get('/', (c) =>
  c.json({
    name: 'EDUNOVA API',
    version: '0.1.0',
    status: 'ok',
    documentation: '/api/health',
  }),
);

app.get('/api/health', async (c) => {
  const startedAt = Date.now();

  try {
    await c.env.DB.prepare('SELECT 1 AS ok').first();
    return c.json({
      status: 'ok',
      database: 'ok',
      latencyMs: Date.now() - startedAt,
      timestamp: new Date().toISOString(),
    });
  } catch (error) {
    return c.json(
      {
        status: 'error',
        database: 'unavailable',
        message:
          error instanceof Error ? error.message : 'No se pudo consultar D1.',
        timestamp: new Date().toISOString(),
      },
      503,
    );
  }
});

app.route('/api/auth', authRoutes);
app.route('/api', cursosRoutes);
app.route('/api', recursosRoutes);
app.route('/api', usuariosRoutes);
app.route('/api', certificadosRoutes);
app.route('/api', resenasRoutes);
app.route('/api', pagosRoutes);
app.route('/api', mercadopagoRoutes);

app.notFound((c) =>
  c.json(
    {
      message: 'Ruta no encontrada.',
      method: c.req.method,
      path: c.req.path,
    },
    404,
  ),
);

app.onError((error, c) => {
  console.error('[edunova-api]', error);
  return c.json({ message: 'Error interno del servidor.' }, 500);
});

export default app;
