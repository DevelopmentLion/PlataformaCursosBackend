import type { Context } from 'hono';
import type { AppEnv } from '../types';

export const nowIso = (): string => new Date().toISOString();

export const toId = (value: unknown): string =>
  value === undefined || value === null ? '' : String(value);

export const toNumber = (value: unknown, fallback = 0): number => {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
};

export const toBoolean = (value: unknown, fallback = false): boolean => {
  if (typeof value === 'boolean') return value;
  if (value === 1 || value === '1' || value === 'true') return true;
  if (value === 0 || value === '0' || value === 'false') return false;
  return fallback;
};

export const toTrimmedString = (value: unknown, fallback = ''): string =>
  typeof value === 'string' ? value.trim() : fallback;

export const parseJsonArray = (value: unknown): string[] => {
  if (Array.isArray(value)) return value.map((item) => String(item));
  if (typeof value !== 'string' || !value.trim()) return [];

  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.map((item) => String(item)) : [];
  } catch {
    return [];
  }
};

export const stringifyJsonArray = (value: unknown): string | null => {
  if (value === undefined || value === null) return null;
  if (Array.isArray(value)) return JSON.stringify(value.map((item) => String(item)));
  return null;
};

export const parseInteger = (value: string | undefined, fallback?: number): number | undefined => {
  if (value === undefined || value.trim() === '') return fallback;
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) ? parsed : fallback;
};

export const parsePagination = (
  query: Record<string, string>,
  defaults: { limit?: number; maxLimit?: number } = {},
): { limit: number; offset: number } => {
  const maxLimit = defaults.maxLimit ?? 100;
  const limit = Math.min(
    Math.max(parseInteger(query.limit, defaults.limit ?? 50) ?? 50, 1),
    maxLimit,
  );
  const offset = Math.max(parseInteger(query.offset, 0) ?? 0, 0);
  return { limit, offset };
};

export const isValidEmail = (value: string): boolean =>
  /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);

export const asRecord = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

export const asArray = (value: unknown): unknown[] =>
  Array.isArray(value) ? value : [];

/** Lee un campo aceptando indistintamente camelCase o snake_case. */
export const pickField = (
  source: Record<string, unknown>,
  ...keys: string[]
): unknown => {
  for (const key of keys) {
    if (key in source && source[key] !== undefined) return source[key];
  }
  return undefined;
};

/** Convierte el primer campo encontrado a texto recortado. */
export const pickString = (
  source: Record<string, unknown>,
  ...keys: string[]
): string | undefined => {
  const value = pickField(source, ...keys);
  if (value === undefined || value === null) return undefined;
  const trimmed = String(value).trim();
  return trimmed === '' ? undefined : trimmed;
};

export const pickNumberValue = (
  source: Record<string, unknown>,
  ...keys: string[]
): number | undefined => {
  const value = pickField(source, ...keys);
  if (value === undefined || value === null || value === '') return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
};

export const pickBooleanValue = (
  source: Record<string, unknown>,
  ...keys: string[]
): boolean | undefined => {
  const value = pickField(source, ...keys);
  if (value === undefined || value === null || value === '') return undefined;
  return toBoolean(value);
};

export const pickJsonArray = (
  source: Record<string, unknown>,
  ...keys: string[]
): string[] | undefined => {
  const value = pickField(source, ...keys);
  if (value === undefined || value === null) return undefined;
  if (Array.isArray(value)) {
    return value.map((item) => {
      if (item && typeof item === 'object') {
        const record = item as Record<string, unknown>;
        return String(record.descripcion ?? record.description ?? record.titulo ?? item);
      }
      return String(item);
    });
  }
  if (typeof value === 'string') {
    const parsed = parseJsonArray(value);
    if (parsed.length > 0) return parsed;
    return value
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean);
  }
  return undefined;
};

export const parseId = (value: string | undefined): number | null => {
  if (!value) return null;
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
};

/** Lee el cuerpo JSON sin lanzar excepciones si viene vacío o mal formado. */
export const readJson = async (
  c: Context<AppEnv>,
): Promise<Record<string, unknown>> => {
  try {
    return asRecord(await c.req.json());
  } catch {
    return {};
  }
};
