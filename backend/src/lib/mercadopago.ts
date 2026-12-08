import type { Env } from '../types';

const MP_API_URL = 'https://api.mercadopago.com';

export interface MpPreferenceItem {
  id: string;
  title: string;
  description?: string;
  category_id?: string;
  quantity: number;
  currency_id: string;
  unit_price: number;
}

export interface MpPreferenceInput {
  items: MpPreferenceItem[];
  payer?: {
    email: string;
    name?: string;
  };
  payment_methods?: {
    installments?: number;
    default_installments?: number;
  };
  external_reference: string;
  statement_descriptor?: string;
  back_urls: {
    success: string;
    failure: string;
    pending: string;
  };
  auto_return?: 'approved' | 'all';
  notification_url: string;
  metadata?: Record<string, unknown>;
}

export interface MpPreference {
  id?: string;
  init_point?: string;
  sandbox_init_point?: string;
}

export interface MpPayment {
  id?: string | number;
  status?: string;
  status_detail?: string;
  external_reference?: string;
  transaction_amount?: number | string;
  currency_id?: string;
  payment_method_id?: string;
  payment_type_id?: string;
  payer?: {
    email?: string;
  };
  transaction_details?: {
    external_resource_url?: string;
    financial_institution?: string;
    barcode?: {
      content?: string;
      type?: string;
    };
    [key: string]: unknown;
  };
  point_of_interaction?: {
    transaction_data?: {
      ticket_url?: string;
      [key: string]: unknown;
    };
    [key: string]: unknown;
  };
}

export interface MpPaymentInput {
  transaction_amount: number;
  token?: string;
  description?: string;
  installments?: number;
  payment_method_id: string;
  payment_method_option_id?: string;
  issuer_id?: string;
  payer: {
    email: string;
    identification?: {
      type: string;
      number: string;
    };
    first_name?: string;
    last_name?: string;
    address?: Record<string, unknown>;
  };
  transaction_details?: {
    financial_institution?: string;
  };
  external_reference?: string;
  statement_descriptor?: string;
  notification_url?: string;
  metadata?: Record<string, unknown>;
  processing_mode?: string;
}

export interface MpPaymentMethod {
  id?: string;
  name?: string;
  payment_type_id?: string;
  status?: string;
  [key: string]: unknown;
}

export class MercadoPagoError extends Error {
  status: number;
  details: unknown;

  constructor(message: string, status: number, details?: unknown) {
    super(message);
    this.name = 'MercadoPagoError';
    this.status = status;
    this.details = details;
  }
}

const requireAccessToken = (env: Env): string => {
  const token = (env.MP_ACCESS_TOKEN ?? '').trim();
  if (!token) {
    throw new MercadoPagoError(
      'Falta configurar el secreto MP_ACCESS_TOKEN en el backend.',
      500,
    );
  }
  return token;
};

const mpRequest = async <T>(
  env: Env,
  path: string,
  init: RequestInit = {},
): Promise<T> => {
  const response = await fetch(`${MP_API_URL}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${requireAccessToken(env)}`,
      'Content-Type': 'application/json',
      ...(init.headers ?? {}),
    },
  });

  const text = await response.text();
  let data: unknown = null;

  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
  }

  if (!response.ok) {
    const message =
      data && typeof data === 'object' && 'message' in data
        ? String((data as { message: unknown }).message)
        : `Mercado Pago respondió con estado ${response.status}.`;

    throw new MercadoPagoError(message, response.status, data);
  }

  return data as T;
};

/** Crea una preferencia de Checkout Pro en Mercado Pago. */
export const createPreference = (
  env: Env,
  payload: MpPreferenceInput,
): Promise<MpPreference> =>
  mpRequest<MpPreference>(env, '/checkout/preferences', {
    method: 'POST',
    body: JSON.stringify(payload),
  });

/** Obtiene un pago real desde Mercado Pago (no confiar en el body del webhook). */
export const getPayment = (env: Env, paymentId: string): Promise<MpPayment> =>
  mpRequest<MpPayment>(env, `/v1/payments/${encodeURIComponent(paymentId)}`);

/**
 * Crea un pago real desde el backend (tarjeta, efectivo o ATM).
 *
 * El `X-Idempotency-Key` evita cobros duplicados si el Brick reintenta el
 * envío o si la red falla después de que Mercado Pago recibió la petición.
 */
export const createPayment = (
  env: Env,
  payload: MpPaymentInput,
  idempotencyKey: string,
): Promise<MpPayment> =>
  mpRequest<MpPayment>(env, '/v1/payments', {
    method: 'POST',
    headers: { 'X-Idempotency-Key': idempotencyKey },
    body: JSON.stringify(payload),
  });

/** Lista los medios de pago activos del sitio (MLM = México). */
export const listPaymentMethods = async (
  env: Env,
  siteId = 'MLM',
): Promise<MpPaymentMethod[]> => {
  const data = await mpRequest<
    MpPaymentMethod[] | { results?: MpPaymentMethod[] }
  >(env, `/v1/payment_methods?site_id=${encodeURIComponent(siteId)}`);

  if (Array.isArray(data)) return data;
  return Array.isArray(data?.results) ? data.results : [];
};

const timingSafeEqual = (a: string, b: string): boolean => {
  if (a.length !== b.length) return false;

  let diff = 0;
  for (let index = 0; index < a.length; index += 1) {
    diff |= a.charCodeAt(index) ^ b.charCodeAt(index);
  }
  return diff === 0;
};

const toHex = (buffer: ArrayBuffer): string =>
  Array.from(new Uint8Array(buffer))
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');

/**
 * Valida la firma `x-signature` del webhook de Mercado Pago.
 *
 * Manifiesto documentado:
 *   id:<data.id>;request-id:<x-request-id>;ts:<ts>;
 *
 * Si no hay secreto configurado (desarrollo), devuelve true para no bloquear
 * las pruebas locales. En producción configura MP_WEBHOOK_SECRET.
 */
export const verifyWebhookSignature = async ({
  secret,
  xSignature,
  xRequestId,
  dataId,
}: {
  secret: string;
  xSignature: string | undefined;
  xRequestId: string | undefined;
  dataId: string;
}): Promise<boolean> => {
  if (!secret.trim()) return true;
  if (!xSignature || !dataId) return false;

  let timestamp = '';
  let signature = '';

  for (const part of xSignature.split(',')) {
    const [rawKey, rawValue] = part.split('=');
    const key = rawKey?.trim();
    const value = rawValue?.trim() ?? '';
    if (key === 'ts') timestamp = value;
    if (key === 'v1') signature = value;
  }

  if (!timestamp || !signature) return false;

  const manifestParts = [`id:${dataId.toLowerCase()}`];
  if (xRequestId) manifestParts.push(`request-id:${xRequestId}`);
  manifestParts.push(`ts:${timestamp}`);
  const manifest = `${manifestParts.join(';')};`;

  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret.trim()),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const digest = await crypto.subtle.sign(
    'HMAC',
    key,
    new TextEncoder().encode(manifest),
  );

  return timingSafeEqual(toHex(digest), signature);
};
