import { sign, verify } from 'hono/jwt';
import type { MiddlewareHandler } from 'hono';
import type { AppEnv, AuthUser, UserRole } from '../types';

const TOKEN_TTL_SECONDS = 60 * 60 * 24 * 7;

const secretOf = (env: AppEnv['Bindings']): string =>
  env.JWT_SECRET || 'edunova-dev-secret-change-me';

export const signAuthToken = async (
  env: AppEnv['Bindings'],
  user: AuthUser,
): Promise<string> => {
  const now = Math.floor(Date.now() / 1000);
  return sign(
    {
      sub: user.id,
      email: user.email,
      role: user.role,
      nombre: user.nombre,
      iss: env.JWT_ISSUER || 'edunova-api',
      iat: now,
      exp: now + TOKEN_TTL_SECONDS,
    },
    secretOf(env),
    'HS256',
  );
};

const readBearerToken = (header: string | undefined): string | null => {
  if (!header) return null;
  const [scheme, token] = header.split(' ');
  if (scheme?.toLowerCase() !== 'bearer' || !token) return null;
  return token;
};

/** Carga el usuario del token si existe, sin bloquear peticiones públicas. */
export const loadAuthUser: MiddlewareHandler<AppEnv> = async (c, next) => {
  const token = readBearerToken(c.req.header('Authorization'));
  if (!token) return next();

  try {
    const payload = await verify(token, secretOf(c.env), 'HS256');
    if (payload.sub) {
      c.set('user', {
        id: String(payload.sub),
        email: String(payload.email ?? ''),
        role: String(payload.role ?? 'student') as UserRole,
        nombre: String(payload.nombre ?? ''),
      });
    }
  } catch {
    // Token inválido: la petición continúa como anónima.
  }

  return next();
};

export const requireAuth: MiddlewareHandler<AppEnv> = async (c, next) => {
  if (!c.get('user')) {
    return c.json({ message: 'No autenticado. Inicia sesión para continuar.' }, 401);
  }
  return next();
};

export const requireRole = (...roles: UserRole[]): MiddlewareHandler<AppEnv> => {
  return async (c, next) => {
    const user = c.get('user');
    if (!user) {
      return c.json({ message: 'No autenticado. Inicia sesión para continuar.' }, 401);
    }
    if (!roles.includes(user.role)) {
      return c.json({ message: 'No tienes permisos para realizar esta acción.' }, 403);
    }
    return next();
  };
};

/**
 * Cuando AUTH_REQUIRED=true, exige token para operaciones de escritura.
 * Se deja configurable para poder conectar primero el frontend actual.
 */
export const requireWriteAuth: MiddlewareHandler<AppEnv> = async (c, next) => {
  const method = c.req.method.toUpperCase();
  const isWrite = method === 'POST' || method === 'PUT' || method === 'PATCH' || method === 'DELETE';

  if (isWrite && c.env.AUTH_REQUIRED === 'true' && !c.get('user')) {
    return c.json({ message: 'No autenticado. Inicia sesión para continuar.' }, 401);
  }

  return next();
};
