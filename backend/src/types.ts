export type UserRole = 'super_admin' | 'instructor' | 'student';

export interface Env {
  DB: D1Database;
  BUCKET?: R2Bucket;
  JWT_SECRET?: string;
  JWT_ISSUER?: string;
  CORS_ORIGINS?: string;
  AUTH_REQUIRED?: string;
  FIREBASE_PROJECT_ID?: string;

  // Mercado Pago (Checkout Pro + Payment Brick)
  MP_ACCESS_TOKEN?: string;
  MP_WEBHOOK_SECRET?: string;
  MP_PUBLIC_KEY?: string;
  MP_SITE_ID?: string; // 'MLM' para México
  MP_MAX_INSTALLMENTS?: string;
  MP_ENV?: string; // 'sandbox' | 'production'
  FRONTEND_URL?: string;
  API_PUBLIC_URL?: string;
}

export interface AuthUser {
  id: string;
  email: string;
  role: UserRole;
  nombre: string;
}

export interface Variables {
  user?: AuthUser;
}

export type AppEnv = {
  Bindings: Env;
  Variables: Variables;
};

export type DbRow = Record<string, unknown>;
