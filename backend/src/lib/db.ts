import type { Context } from 'hono';
import type { AppEnv, DbRow } from '../types';

export const first = async <T = DbRow>(
  c: Context<AppEnv>,
  sql: string,
  ...params: unknown[]
): Promise<T | null> => {
  const statement = c.env.DB.prepare(sql);
  const prepared = params.length > 0 ? statement.bind(...params) : statement;
  const result = await prepared.first<T>();
  return result ?? null;
};

export const all = async <T = DbRow>(
  c: Context<AppEnv>,
  sql: string,
  ...params: unknown[]
): Promise<T[]> => {
  const statement = c.env.DB.prepare(sql);
  const prepared = params.length > 0 ? statement.bind(...params) : statement;
  const result = await prepared.all<T>();
  return result.results ?? [];
};

export const run = async (
  c: Context<AppEnv>,
  sql: string,
  ...params: unknown[]
): Promise<D1Result<unknown>> => {
  const statement = c.env.DB.prepare(sql);
  const prepared = params.length > 0 ? statement.bind(...params) : statement;
  return prepared.run();
};

export const batch = async (
  c: Context<AppEnv>,
  statements: D1PreparedStatement[],
): Promise<D1Result<unknown>[]> => c.env.DB.batch(statements);

export const exists = async (
  c: Context<AppEnv>,
  table: string,
  id: string | number,
  idColumn = 'id',
): Promise<boolean> => {
  const allowed = new Set([
    'usuarios',
    'alumnos',
    'instructores',
    'cursos',
    'inscripciones',
    'cursos_guardados',
    'objetivos_curso',
    'secciones',
    'lecciones',
    'contenido_lecciones',
    'recursos',
    'resenas',
    'pagos',
    'certificados',
  ]);
  if (!allowed.has(table)) return false;

  const safeColumn = /^[a-z_]+$/.test(idColumn) ? idColumn : 'id';
  const row = await first<{ total: number }>(
    c,
    `SELECT COUNT(*) AS total FROM ${table} WHERE ${safeColumn} = ?`,
    id,
  );
  return (row?.total ?? 0) > 0;
};
