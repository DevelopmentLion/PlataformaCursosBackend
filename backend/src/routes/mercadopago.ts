import { Hono, type Context } from 'hono';
import type { AppEnv, DbRow } from '../types';
import { all, first, run } from '../lib/db';
import {
  asRecord,
  pickField,
  readJson,
  toId,
  toNumber,
} from '../lib/http';
import {
  createPayment,
  createPreference,
  getPayment,
  listPaymentMethods,
  MercadoPagoError,
  verifyWebhookSignature,
  type MpPayment,
  type MpPaymentInput,
  type MpPaymentMethod,
} from '../lib/mercadopago';

const mercadopago = new Hono<AppEnv>();

const DEFAULT_MAX_INSTALLMENTS = 12;

const normalizeBaseUrl = (value: string | undefined): string | null => {
  const trimmed = (value ?? '').trim();
  if (!trimmed || trimmed === '*') return null;

  const firstUrl = trimmed.split(',')[0]?.trim();
  if (!firstUrl) return null;

  try {
    return new URL(firstUrl).toString().replace(/\/+$/, '');
  } catch {
    return null;
  }
};

const getSiteId = (env: { MP_SITE_ID?: string }): string =>
  (env.MP_SITE_ID ?? '').trim().toUpperCase() || 'MLM';

const getMaxInstallments = (env: { MP_MAX_INSTALLMENTS?: string }): number => {
  const parsed = Number.parseInt((env.MP_MAX_INSTALLMENTS ?? '').trim(), 10);
  if (!Number.isInteger(parsed) || parsed < 1) return DEFAULT_MAX_INSTALLMENTS;
  return Math.min(parsed, 24);
};

const requirePublicKey = (env: { MP_PUBLIC_KEY?: string }): string => {
  const publicKey = (env.MP_PUBLIC_KEY ?? '').trim();
  if (!publicKey) {
    throw new MercadoPagoError(
      'Falta configurar MP_PUBLIC_KEY en el backend.',
      503,
    );
  }
  return publicKey;
};

const errorStatus = (
  error: unknown,
): 400 | 401 | 404 | 409 | 500 | 502 | 503 => {
  if (error instanceof MercadoPagoError) {
    if (error.status === 400) return 400;
    if (error.status === 401) return 401;
    if (error.status === 404) return 404;
    if (error.status === 409) return 409;
    if (error.status === 503) return 503;
  }
  return 502;
};

const parseCursoIds = (body: Record<string, unknown>): number[] => {
  const raw = pickField(body, 'cursoIds', 'curso_ids', 'courses', 'items');
  const values = Array.isArray(raw) ? raw : [];

  const ids = values
    .map((value) => {
      if (value && typeof value === 'object') {
        const item = value as Record<string, unknown>;
        return Number(pickField(item, 'cursoId', 'curso_id', 'id'));
      }
      return Number(value);
    })
    .filter((id) => Number.isInteger(id) && id > 0);

  return [...new Set(ids)];
};

const mapOrderItem = (row: DbRow): Record<string, unknown> => ({
  id: toId(row.id),
  cursoId: toId(row.curso_id),
  titulo: String(row.titulo ?? ''),
  unitAmountCents: toNumber(row.unit_amount_cents),
  quantity: toNumber(row.quantity, 1),
});

const mapOrder = (row: DbRow, items: DbRow[] = []): Record<string, unknown> => ({
  id: toId(row.id),
  usuarioId: toId(row.usuario_id),
  description: String(row.description ?? ''),
  amountCents: toNumber(row.amount_cents),
  currency: String(row.currency ?? 'MXN'),
  payerEmail: String(row.payer_email ?? ''),
  status: String(row.status ?? 'pending'),
  statusDetail: row.status_detail ? String(row.status_detail) : undefined,
  mpPreferenceId: row.mp_preference_id
    ? String(row.mp_preference_id)
    : undefined,
  mpPaymentId: row.mp_payment_id ? String(row.mp_payment_id) : undefined,
  paymentMethodId: row.payment_method_id
    ? String(row.payment_method_id)
    : undefined,
  paymentTypeId: row.payment_type_id
    ? String(row.payment_type_id)
    : undefined,
  externalResourceUrl: row.external_resource_url
    ? String(row.external_resource_url)
    : undefined,
  externalReference: String(row.external_reference ?? ''),
  createdAt: String(row.created_at ?? ''),
  updatedAt: String(row.updated_at ?? ''),
  items: items.map(mapOrderItem),
});

const mapMpStatus = (status: string): string => {
  switch (status.trim().toLowerCase()) {
    case 'approved':
      return 'approved';
    case 'pending':
    case 'in_process':
    case 'authorized':
      return 'in_process';
    case 'rejected':
      return 'rejected';
    case 'cancelled':
      return 'cancelled';
    case 'refunded':
      return 'refunded';
    case 'charged_back':
      return 'charged_back';
    default:
      return 'pending';
  }
};

/** Convierte la lista real de Mercado Pago a la configuración del Payment Brick. */
interface BrickPaymentMethods {
  creditCard?: string[];
  debitCard?: string[];
  prepaidCard?: string[];
  ticket?: string[];
  atm?: string[];
  mercadoPago?: string[];
}

const BRICK_METHOD_TYPES: Array<[string, keyof BrickPaymentMethods]> = [
  ['credit_card', 'creditCard'],
  ['debit_card', 'debitCard'],
  ['prepaid_card', 'prepaidCard'],
  ['ticket', 'ticket'],
  ['atm', 'atm'],
];

const buildBrickMethods = (
  methods: MpPaymentMethod[],
  siteId: string,
): BrickPaymentMethods => {
  const active = methods.filter(
    (method) =>
      String(method.status ?? 'active').trim().toLowerCase() === 'active',
  );
  const config: BrickPaymentMethods = {};

  for (const [type, key] of BRICK_METHOD_TYPES) {
    const ids = [
      ...new Set(
        active
          .filter((method) => String(method.payment_type_id ?? '') === type)
          .map((method) => String(method.id ?? '').trim())
          .filter(Boolean),
      ),
    ];
    if (ids.length > 0) {
      config[key] = ids;
    }
  }

  // Cuenta de Mercado Pago está disponible en todos los países; Meses sin
  // Tarjeta solo en Argentina, Brasil y México. El Brick decide qué mostrar
  // según la sesión del comprador y el preferenceId de la orden.
  const wallet = ['wallet_purchase'];
  if (siteId === 'MLM' || siteId === 'MLA' || siteId === 'MLB') {
    wallet.push('onboarding_credits');
  }
  config.mercadoPago = wallet;

  return config;
};

const extractExternalResourceUrl = (payment: MpPayment): string | null => {
  const candidate =
    payment.transaction_details?.external_resource_url ??
    payment.point_of_interaction?.transaction_data?.ticket_url;
  return candidate ? String(candidate).slice(0, 1000) : null;
};

const hashIdempotency = async (value: string): Promise<string> => {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(value),
  );
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
};

/** Crea la inscripción si no existe y devuelve su id. */
const ensureInscripcion = async (
  c: Context<AppEnv>,
  usuarioId: number,
  cursoId: number,
): Promise<number> => {
  const existing = await first<{ id: number; estado: string }>(
    c,
    'SELECT id, estado FROM inscripciones WHERE usuario_id = ? AND curso_id = ? LIMIT 1',
    usuarioId,
    cursoId,
  );

  if (existing) {
    const inscripcionId = Number(existing.id);
    if (existing.estado === 'cancelada') {
      await run(
        c,
        `UPDATE inscripciones
            SET estado = 'activa', progreso = 0
          WHERE id = ?`,
        inscripcionId,
      );
    }
    return inscripcionId;
  }

  const created = await run(
    c,
    `INSERT INTO inscripciones (usuario_id, curso_id, estado, progreso)
     VALUES (?, ?, 'activa', 0)`,
    usuarioId,
    cursoId,
  );

  return Number(created.meta.last_row_id);
};

/** Habilita los cursos de una orden aprobada y registra el pago por curso. */
const grantAccess = async (
  c: Context<AppEnv>,
  order: DbRow,
  payment: MpPayment,
  paymentId: string,
): Promise<void> => {
  const usuarioId = Number(order.usuario_id);
  const orderId = String(order.id);

  const items = await all<DbRow>(
    c,
    `SELECT curso_id, unit_amount_cents
       FROM payment_order_items
      WHERE order_id = ?
      ORDER BY id ASC`,
    orderId,
  );

  for (const item of items) {
    const cursoId = Number(item.curso_id);
    const unitAmountCents = toNumber(item.unit_amount_cents);
    const inscripcionId = await ensureInscripcion(c, usuarioId, cursoId);

    // La referencia incluye el curso para no chocar con el índice único
    // cuando un solo pago cubre varios cursos.
    await run(
      c,
      `INSERT OR IGNORE INTO pagos
         (inscripcion_id, usuario_id, curso_id, monto, moneda, metodo, estado,
          referencia, fecha_pago)
       VALUES (?, ?, ?, ?, 'MXN', 'mercadopago', 'completado', ?, CURRENT_TIMESTAMP)`,
      inscripcionId || null,
      usuarioId,
      cursoId,
      unitAmountCents / 100,
      `${paymentId}:${cursoId}`,
    );
  }

  const payerEmail = payment.payer?.email?.trim();
  if (payerEmail) {
    await run(
      c,
      'UPDATE payment_orders SET payer_email = ? WHERE id = ?',
      payerEmail,
      orderId,
    );
  }
};

interface PreparedItem {
  cursoId: number;
  titulo: string;
  unitAmountCents: number;
}

interface PreparedCheckout {
  usuarioId: number;
  usuario: {
    id: number;
    email: string;
    nombres: string | null;
    apellidos: string | null;
  };
  items: PreparedItem[];
  amountCents: number;
  orderId: string;
  description: string;
}

type PrepareResult =
  | { ok: true; checkout: PreparedCheckout }
  | {
      ok: false;
      status: 400 | 401 | 404 | 409;
      body: Record<string, unknown>;
    };

/**
 * Valida la compra y crea la orden local + sus conceptos.
 *
 * El monto SIEMPRE sale de la base de datos (precio actual del curso), nunca
 * del cuerpo que envía el navegador.
 */
const prepareCheckout = async (
  c: Context<AppEnv>,
  cursoIds: number[],
): Promise<PrepareResult> => {
  const user = c.get('user');
  if (!user) {
    return {
      ok: false,
      status: 401,
      body: { message: 'Inicia sesión para pagar.' },
    };
  }

  const usuarioId = Number.parseInt(user.id, 10);
  if (!Number.isInteger(usuarioId) || usuarioId <= 0) {
    return {
      ok: false,
      status: 401,
      body: { message: 'Sesión no válida. Vuelve a iniciar sesión.' },
    };
  }

  if (cursoIds.length === 0) {
    return {
      ok: false,
      status: 400,
      body: { message: 'Selecciona al menos un curso para pagar.' },
    };
  }
  if (cursoIds.length > 20) {
    return {
      ok: false,
      status: 400,
      body: { message: 'No se pueden pagar más de 20 cursos a la vez.' },
    };
  }

  const usuario = await first<{
    id: number;
    email: string;
    nombres: string | null;
    apellidos: string | null;
  }>(
    c,
    `SELECT id, email, nombres, apellidos
       FROM usuarios
      WHERE id = ? AND eliminado_en IS NULL
      LIMIT 1`,
    usuarioId,
  );

  if (!usuario?.email) {
    return {
      ok: false,
      status: 404,
      body: { message: 'Usuario no encontrado.' },
    };
  }

  const placeholders = cursoIds.map(() => '?').join(', ');
  const courseRows = await all<{ id: number; titulo: string; precio: number }>(
    c,
    `SELECT id, titulo, precio
       FROM cursos
      WHERE eliminado_en IS NULL AND id IN (${placeholders})`,
    ...cursoIds,
  );

  const coursesById = new Map(courseRows.map((row) => [Number(row.id), row]));
  const missing = cursoIds.filter((id) => !coursesById.has(id));
  if (missing.length > 0) {
    return {
      ok: false,
      status: 404,
      body: {
        message: 'Uno o más cursos ya no están disponibles.',
        cursoIds: missing,
      },
    };
  }

  const courses = cursoIds.map((id) => coursesById.get(id)!);
  const freeCourses = courses.filter((course) => Number(course.precio) <= 0);
  if (freeCourses.length > 0) {
    return {
      ok: false,
      status: 400,
      body: {
        message: `Los cursos gratuitos no requieren pago: ${freeCourses
          .map((course) => course.titulo)
          .join(', ')}.`,
        cursoIds: freeCourses.map((course) => Number(course.id)),
      },
    };
  }

  const enrolledRows = await all<{ curso_id: number }>(
    c,
    `SELECT curso_id
       FROM inscripciones
      WHERE usuario_id = ? AND estado <> 'cancelada'
        AND curso_id IN (${placeholders})`,
    usuarioId,
    ...cursoIds,
  );

  if (enrolledRows.length > 0) {
    const enrolledIds = enrolledRows.map((row) => Number(row.curso_id));
    const titles = enrolledIds.map(
      (id) => coursesById.get(id)?.titulo ?? `Curso #${id}`,
    );
    return {
      ok: false,
      status: 409,
      body: {
        message: `Ya tienes acceso a: ${titles.join(', ')}.`,
        cursoIds: enrolledIds,
      },
    };
  }

  const items = courses.map((course) => ({
    cursoId: Number(course.id),
    titulo: String(course.titulo),
    unitAmountCents: Math.round(Number(course.precio) * 100),
  }));

  const amountCents = items.reduce(
    (sum, item) => sum + item.unitAmountCents,
    0,
  );
  if (amountCents <= 0) {
    return {
      ok: false,
      status: 400,
      body: { message: 'El total del pago no es válido.' },
    };
  }

  const orderId = crypto.randomUUID();
  const description =
    items.length === 1
      ? items[0].titulo
      : `${items.length} cursos de EDUNOVA`;

  // Se crea la orden antes de llamar a Mercado Pago porque su id viaja
  // como external_reference y es la llave para conciliar el webhook.
  const statements = [
    c.env.DB.prepare(
      `INSERT INTO payment_orders
         (id, usuario_id, description, amount_cents, currency, payer_email,
          status, external_reference)
       VALUES (?, ?, ?, ?, 'MXN', ?, 'pending', ?)`,
    ).bind(
      orderId,
      usuarioId,
      description.slice(0, 250),
      amountCents,
      usuario.email,
      orderId,
    ),
    ...items.map((item) =>
      c.env.DB.prepare(
        `INSERT INTO payment_order_items
           (order_id, curso_id, titulo, unit_amount_cents, quantity)
         VALUES (?, ?, ?, ?, 1)`,
      ).bind(orderId, item.cursoId, item.titulo, item.unitAmountCents),
    ),
  ];
  await c.env.DB.batch(statements);

  return {
    ok: true,
    checkout: {
      usuarioId,
      usuario,
      items,
      amountCents,
      orderId,
      description,
    },
  };
};

interface PreferenceResult {
  preferenceId: string;
  initPoint: string;
  sandboxInitPoint?: string;
  isSandbox: boolean;
}

/**
 * Crea la preferencia de Mercado Pago.
 *
 * La preferencia es obligatoria para el flujo de Cuenta de Mercado Pago /
 * Meses sin Tarjeta del Payment Brick (el Brick redirige usando el
 * preferenceId). Los pagos con tarjeta, efectivo y ATM se procesan aparte
 * contra /v1/payments.
 */
const createPreferenceForCheckout = async (
  c: Context<AppEnv>,
  checkout: PreparedCheckout,
): Promise<PreferenceResult> => {
  const requestOrigin = new URL(c.req.url).origin;
  const frontendBase =
    normalizeBaseUrl(c.env.FRONTEND_URL) ??
    normalizeBaseUrl(c.env.CORS_ORIGINS) ??
    'http://localhost:3000';
  const apiBase = normalizeBaseUrl(c.env.API_PUBLIC_URL) ?? requestOrigin;
  const resultBase = `${frontendBase}/pago/resultado?order=${encodeURIComponent(
    checkout.orderId,
  )}`;
  const isSandbox =
    (c.env.MP_ENV ?? 'sandbox').trim().toLowerCase() !== 'production';
  const payerName = [checkout.usuario.nombres, checkout.usuario.apellidos]
    .filter(Boolean)
    .join(' ')
    .trim();

  const preference = await createPreference(c.env, {
    items: checkout.items.map((item) => ({
      id: String(item.cursoId),
      title: item.titulo.slice(0, 250),
      description: 'Curso EDUNOVA',
      quantity: 1,
      currency_id: 'MXN',
      unit_price: Number((item.unitAmountCents / 100).toFixed(2)),
    })),
    // En sandbox no se precarga el pagador: el checkout debe permitir
    // iniciar sesión con un usuario de prueba comprador. Precargar un
    // correo real hace que Mercado Pago mezcle partes reales y de prueba.
    ...(isSandbox
      ? {}
      : {
          payer: {
            email: checkout.usuario.email,
            ...(payerName ? { name: payerName } : {}),
          },
        }),
    external_reference: checkout.orderId,
    statement_descriptor: 'EDUNOVA',
    // Meses Sin Intereses habilitados según la configuración del Worker.
    payment_methods: {
      installments: getMaxInstallments(c.env),
      default_installments: 1,
    },
    back_urls: {
      success: `${resultBase}&status=success`,
      failure: `${resultBase}&status=failure`,
      pending: `${resultBase}&status=pending`,
    },
    auto_return: 'approved',
    notification_url: `${apiBase}/api/webhooks/mercadopago`,
    metadata: {
      order_id: checkout.orderId,
      usuario_id: checkout.usuarioId,
    },
  });

  const initPoint = isSandbox
    ? preference.sandbox_init_point ?? preference.init_point
    : preference.init_point;

  if (!preference.id || !initPoint) {
    throw new MercadoPagoError(
      'Mercado Pago no devolvió una URL de pago.',
      502,
      preference,
    );
  }

  await run(
    c,
    'UPDATE payment_orders SET mp_preference_id = ? WHERE id = ?',
    preference.id,
    checkout.orderId,
  );

  return {
    preferenceId: preference.id,
    initPoint,
    sandboxInitPoint: preference.sandbox_init_point,
    isSandbox,
  };
};

const cancelOrder = async (
  c: Context<AppEnv>,
  orderId: string,
  detail: string,
): Promise<void> => {
  await run(
    c,
    `UPDATE payment_orders
        SET status = 'cancelled', status_detail = ?
      WHERE id = ?`,
    detail.slice(0, 500),
    orderId,
  ).catch(() => undefined);
};

// GET /api/checkout/config
// Public Key + medios de pago reales habilitados para el sitio.
mercadopago.get('/checkout/config', async (c) => {
  try {
    const publicKey = requirePublicKey(c.env);
    const siteId = getSiteId(c.env);
    const methods = await listPaymentMethods(c.env, siteId);

    return c.json({
      publicKey,
      siteId,
      minInstallments: 1,
      maxInstallments: getMaxInstallments(c.env),
      methods: buildBrickMethods(methods, siteId),
    });
  } catch (error) {
    const detail =
      error instanceof Error
        ? error.message
        : 'No se pudo cargar la configuración de pago.';
    return c.json(
      {
        message: 'No se pudo cargar la configuración de pago.',
        detail,
      },
      errorStatus(error),
    );
  }
});

// POST /api/checkout/preference
// Checkout Pro (respaldo). Crea la orden local y la preferencia.
mercadopago.post('/checkout/preference', async (c) => {
  const body = await readJson(c);
  const prepared = await prepareCheckout(c, parseCursoIds(body));

  if (!prepared.ok) {
    return c.json(prepared.body, prepared.status);
  }

  const { checkout } = prepared;

  try {
    const preference = await createPreferenceForCheckout(c, checkout);

    return c.json(
      {
        orderId: checkout.orderId,
        preferenceId: preference.preferenceId,
        initPoint: preference.initPoint,
        sandboxInitPoint: preference.sandboxInitPoint,
        isSandbox: preference.isSandbox,
        amountCents: checkout.amountCents,
        currency: 'MXN',
      },
      201,
    );
  } catch (error) {
    const message =
      error instanceof Error ? error.message : 'No se pudo crear el pago.';

    await cancelOrder(c, checkout.orderId, message);

    return c.json(
      {
        message: 'No se pudo iniciar el pago con Mercado Pago.',
        detail: message,
      },
      502,
    );
  }
});

// POST /api/checkout/order
// Payment Brick: crea la orden y la preferencia, pero no redirige.
mercadopago.post('/checkout/order', async (c) => {
  try {
    requirePublicKey(c.env);
  } catch (error) {
    return c.json(
      {
        message: 'El pago con Payment Brick no está configurado.',
        detail: error instanceof Error ? error.message : undefined,
      },
      errorStatus(error),
    );
  }

  const body = await readJson(c);
  const prepared = await prepareCheckout(c, parseCursoIds(body));

  if (!prepared.ok) {
    return c.json(prepared.body, prepared.status);
  }

  const { checkout } = prepared;

  try {
    const preference = await createPreferenceForCheckout(c, checkout);
    const payerName = [checkout.usuario.nombres, checkout.usuario.apellidos]
      .filter(Boolean)
      .join(' ')
      .trim();

    return c.json(
      {
        orderId: checkout.orderId,
        preferenceId: preference.preferenceId,
        initPoint: preference.initPoint,
        sandboxInitPoint: preference.sandboxInitPoint,
        isSandbox: preference.isSandbox,
        amountCents: checkout.amountCents,
        currency: 'MXN',
        payer: {
          email: checkout.usuario.email,
          name: payerName || undefined,
        },
      },
      201,
    );
  } catch (error) {
    const message =
      error instanceof Error ? error.message : 'No se pudo crear el pago.';

    await cancelOrder(c, checkout.orderId, message);

    return c.json(
      {
        message: 'No se pudo crear la orden de pago.',
        detail: message,
      },
      502,
    );
  }
});

// POST /api/checkout/process
// Procesa tarjeta, efectivo o ATM. El monto sale de la orden, no del Brick.
mercadopago.post('/checkout/process', async (c) => {
  const user = c.get('user');
  if (!user) {
    return c.json({ message: 'Inicia sesión para pagar.' }, 401);
  }

  const body = await readJson(c);
  const orderId = String(pickField(body, 'orderId', 'order_id') ?? '').trim();
  const selectedPaymentMethod = String(
    pickField(
      body,
      'selectedPaymentMethod',
      'selected_payment_method',
      'paymentMethod',
    ) ?? '',
  )
    .trim()
    .toLowerCase();
  const formData = asRecord(pickField(body, 'formData', 'form_data'));

  if (!orderId) {
    return c.json({ message: 'Falta el identificador de la orden.' }, 400);
  }

  const supportedMethods = new Set([
    'credit_card',
    'debit_card',
    'prepaid_card',
    'ticket',
    'atm',
  ]);
  if (!supportedMethods.has(selectedPaymentMethod)) {
    return c.json(
      {
        message:
          'El medio de pago seleccionado no está disponible. Elige otro.',
      },
      400,
    );
  }

  const order = await first<DbRow>(
    c,
    'SELECT * FROM payment_orders WHERE id = ? LIMIT 1',
    orderId,
  );
  if (!order) {
    return c.json({ message: 'Orden no encontrada.' }, 404);
  }
  if (String(order.usuario_id) !== user.id) {
    return c.json(
      { message: 'No tienes permisos para pagar esta orden.' },
      403,
    );
  }

  const currentStatus = String(order.status ?? 'pending');
  if (currentStatus === 'approved') {
    return c.json({
      orderId,
      status: 'approved',
      alreadyPaid: true,
    });
  }
  if (currentStatus === 'in_process') {
    return c.json(
      {
        message:
          'Ya hay un pago pendiente para esta orden. Revisa su estado antes de intentar de nuevo.',
        orderId,
        status: 'in_process',
        externalResourceUrl: order.external_resource_url
          ? String(order.external_resource_url)
          : undefined,
      },
      409,
    );
  }
  if (currentStatus !== 'pending' && currentStatus !== 'rejected') {
    return c.json(
      {
        message: 'La orden ya no se puede pagar.',
        orderId,
        status: currentStatus,
      },
      409,
    );
  }

  const amountCents = toNumber(order.amount_cents);
  if (amountCents <= 0) {
    return c.json({ message: 'El total de la orden no es válido.' }, 400);
  }

  const paymentMethodId = String(
    pickField(formData, 'payment_method_id', 'paymentMethodId') ?? '',
  ).trim();
  if (!paymentMethodId) {
    return c.json(
      { message: 'Mercado Pago no devolvió el método de pago.' },
      400,
    );
  }

  const payer = asRecord(pickField(formData, 'payer'));
  const payerEmail =
    String(pickField(payer, 'email') ?? '').trim() ||
    String(order.payer_email ?? '').trim();
  if (!payerEmail) {
    return c.json(
      { message: 'Falta el correo del pagador para procesar el pago.' },
      400,
    );
  }

  const identification = asRecord(pickField(payer, 'identification'));
  const identificationType = String(
    pickField(identification, 'type') ?? '',
  ).trim();
  const identificationNumber = String(
    pickField(identification, 'number') ?? '',
  ).trim();

  const isCard = selectedPaymentMethod.endsWith('_card');
  const isTicket = selectedPaymentMethod === 'ticket';
  const isAtm = selectedPaymentMethod === 'atm';
  const includesPayerDetails = isTicket || isAtm;
  const maxInstallments = getMaxInstallments(c.env);
  const installments = isCard
    ? Number(pickField(formData, 'installments') ?? 1)
    : 1;

  if (
    isCard &&
    (!Number.isInteger(installments) ||
      installments < 1 ||
      installments > maxInstallments)
  ) {
    return c.json(
      {
        message: `El número de cuotas debe estar entre 1 y ${maxInstallments}.`,
      },
      400,
    );
  }

  const token = String(pickField(formData, 'token') ?? '').trim();
  if (isCard && !token) {
    return c.json(
      { message: 'No se recibió el token de la tarjeta. Intenta de nuevo.' },
      400,
    );
  }

  const issuerId = String(
    pickField(formData, 'issuer_id', 'issuerId') ?? '',
  ).trim();
  const paymentMethodOptionId = String(
    pickField(
      formData,
      'payment_method_option_id',
      'paymentMethodOptionId',
    ) ?? '',
  ).trim();
  const processingMode = String(
    pickField(formData, 'processing_mode', 'processingMode') ?? '',
  ).trim();
  const transactionDetails = asRecord(
    pickField(formData, 'transaction_details', 'transactionDetails'),
  );
  const financialInstitution = String(
    pickField(
      transactionDetails,
      'financial_institution',
      'financialInstitution',
    ) ?? '',
  ).trim();

  const firstName = String(
    pickField(payer, 'first_name', 'firstName') ?? '',
  ).trim();
  const lastName = String(
    pickField(payer, 'last_name', 'lastName') ?? '',
  ).trim();
  const address = asRecord(pickField(payer, 'address'));

  const requestOrigin = new URL(c.req.url).origin;
  const apiBase = normalizeBaseUrl(c.env.API_PUBLIC_URL) ?? requestOrigin;
  const orderCurrency = String(order.currency ?? 'MXN').toUpperCase();

  const payload: MpPaymentInput = {
    // El Brick manda transaction_amount, pero el backend lo reemplaza por
    // el monto guardado en payment_orders. Nunca se confía en el navegador.
    transaction_amount: Number((amountCents / 100).toFixed(2)),
    description: String(order.description ?? 'Curso EDUNOVA').slice(0, 250),
    payment_method_id: paymentMethodId,
    external_reference: String(order.id),
    statement_descriptor: 'EDUNOVA',
    notification_url: `${apiBase}/api/webhooks/mercadopago`,
    metadata: {
      order_id: orderId,
      usuario_id: Number(order.usuario_id),
      payment_type: selectedPaymentMethod,
    },
    payer: {
      email: payerEmail,
      ...(identificationType && identificationNumber
        ? {
            identification: {
              type: identificationType,
              number: identificationNumber,
            },
          }
        : {}),
      ...(includesPayerDetails
        ? {
            ...(firstName ? { first_name: firstName } : {}),
            ...(lastName ? { last_name: lastName } : {}),
            ...(Object.keys(address).length > 0 ? { address } : {}),
          }
        : {}),
    },
    ...(isCard
      ? {
          token,
          installments,
          ...(issuerId ? { issuer_id: issuerId } : {}),
          ...(paymentMethodOptionId
            ? { payment_method_option_id: paymentMethodOptionId }
            : {}),
          ...(processingMode ? { processing_mode: processingMode } : {}),
        }
      : {}),
    ...(financialInstitution
      ? {
          transaction_details: {
            financial_institution: financialInstitution,
          },
        }
      : {}),
  };

  let payment: MpPayment;
  try {
    const idempotencyKey = await hashIdempotency(
      JSON.stringify({ orderId, selectedPaymentMethod, formData }),
    );
    payment = await createPayment(c.env, payload, idempotencyKey);
  } catch (error) {
    const detail =
      error instanceof Error
        ? error.message
        : 'No se pudo procesar el pago con Mercado Pago.';

    return c.json(
      {
        message: 'No se pudo procesar el pago. Intenta de nuevo.',
        detail,
      },
      errorStatus(error),
    );
  }

  const paymentId = String(payment.id ?? '').trim();
  const mappedStatus = mapMpStatus(String(payment.status ?? ''));
  const statusDetail = payment.status_detail
    ? String(payment.status_detail).slice(0, 500)
    : null;
  const mpPaymentMethodId =
    String(payment.payment_method_id ?? paymentMethodId).trim() || null;
  const mpPaymentTypeId =
    String(payment.payment_type_id ?? selectedPaymentMethod).trim() || null;
  const externalResourceUrl = extractExternalResourceUrl(payment);
  const paidCurrency = String(payment.currency_id ?? '').toUpperCase();

  if (mappedStatus === 'approved') {
    const paidCents = Math.round(
      Number(payment.transaction_amount ?? 0) * 100,
    );

    if (!paymentId) {
      return c.json(
        { message: 'Mercado Pago no devolvió el ID del pago.' },
        502,
      );
    }

    if (paidCents !== amountCents || paidCurrency !== orderCurrency) {
      await run(
        c,
        'UPDATE payment_orders SET status_detail = ? WHERE id = ?',
        `monto_no_coincide:${paidCurrency}:${paidCents}`,
        orderId,
      );
      return c.json(
        {
          message:
            'El monto o la moneda del pago no coinciden con la orden. No se habilitó el curso.',
        },
        409,
      );
    }
  }

  await run(
    c,
    `UPDATE payment_orders
        SET status = ?,
            status_detail = ?,
            mp_payment_id = COALESCE(?, mp_payment_id),
            payment_method_id = COALESCE(?, payment_method_id),
            payment_type_id = COALESCE(?, payment_type_id),
            external_resource_url = COALESCE(?, external_resource_url)
      WHERE id = ?`,
    mappedStatus,
    statusDetail,
    paymentId || null,
    mpPaymentMethodId,
    mpPaymentTypeId,
    externalResourceUrl,
    orderId,
  );

  if (mappedStatus === 'approved') {
    await grantAccess(c, order, payment, paymentId);
  } else if (
    (mappedStatus === 'refunded' || mappedStatus === 'charged_back') &&
    paymentId
  ) {
    await run(
      c,
      `UPDATE pagos
          SET estado = 'reembolsado'
        WHERE referencia LIKE ?`,
      `${paymentId}:%`,
    );
  }

  return c.json({
    orderId,
    status: mappedStatus,
    statusDetail,
    paymentId: paymentId || undefined,
    paymentMethodId: mpPaymentMethodId ?? undefined,
    paymentTypeId: mpPaymentTypeId ?? undefined,
    externalResourceUrl: externalResourceUrl ?? undefined,
    amountCents,
    currency: orderCurrency,
  });
});

// GET /api/orders/:id
// Estado de una orden para la pantalla de pago y la página de resultado.
mercadopago.get('/orders/:id', async (c) => {
  const user = c.get('user');
  if (!user) {
    return c.json({ message: 'Inicia sesión para consultar el pago.' }, 401);
  }

  const orderId = c.req.param('id')?.trim();
  if (!orderId) {
    return c.json({ message: 'ID de orden no válido.' }, 400);
  }

  const order = await first<DbRow>(
    c,
    'SELECT * FROM payment_orders WHERE id = ? LIMIT 1',
    orderId,
  );
  if (!order) return c.json({ message: 'Orden no encontrada.' }, 404);

  if (String(order.usuario_id) !== user.id && user.role !== 'super_admin') {
    return c.json({ message: 'No tienes permisos para ver esta orden.' }, 403);
  }

  const items = await all<DbRow>(
    c,
    `SELECT * FROM payment_order_items
      WHERE order_id = ?
      ORDER BY id ASC`,
    orderId,
  );

  return c.json(mapOrder(order, items));
});

// POST /api/webhooks/mercadopago
// Público (sin JWT). Valida firma y consulta el pago real a Mercado Pago.
mercadopago.post('/webhooks/mercadopago', async (c) => {
  const query = c.req.query();
  const body = await readJson(c);

  const type = String(
    pickField(body, 'type', 'topic') ?? query.type ?? query.topic ?? '',
  )
    .trim()
    .toLowerCase();
  const data = asRecord(pickField(body, 'data'));
  const dataId = String(
    pickField(data, 'id') ?? query['data.id'] ?? query.id ?? '',
  ).trim();

  if (!type) return c.json({ received: true });
  if (type !== 'payment') return c.json({ received: true, ignored: type });
  if (!dataId) {
    return c.json({ message: 'Notificación sin data.id.' }, 400);
  }

  const validSignature = await verifyWebhookSignature({
    secret: (c.env.MP_WEBHOOK_SECRET ?? '').trim(),
    xSignature: c.req.header('x-signature'),
    xRequestId: c.req.header('x-request-id'),
    dataId,
  });

  if (!validSignature) {
    return c.json({ message: 'Firma de webhook no válida.' }, 401);
  }

  let payment: MpPayment;
  try {
    payment = await getPayment(c.env, dataId);
  } catch (error) {
    const detail =
      error instanceof Error ? error.message : 'No se pudo consultar el pago.';
    return c.json(
      {
        message: 'No se pudo consultar el pago en Mercado Pago.',
        detail,
      },
      502,
    );
  }

  const paymentId = String(payment.id ?? dataId);
  const externalReference = String(payment.external_reference ?? '').trim();

  let order: DbRow | null = null;
  if (externalReference) {
    order = await first<DbRow>(
      c,
      'SELECT * FROM payment_orders WHERE external_reference = ? LIMIT 1',
      externalReference,
    );
    if (!order) {
      order = await first<DbRow>(
        c,
        'SELECT * FROM payment_orders WHERE id = ? LIMIT 1',
        externalReference,
      );
    }
  }
  if (!order) {
    order = await first<DbRow>(
      c,
      'SELECT * FROM payment_orders WHERE mp_payment_id = ? LIMIT 1',
      paymentId,
    );
  }
  if (!order) {
    return c.json({
      received: true,
      ignored: 'order-not-found',
      externalReference,
    });
  }

  const mappedStatus = mapMpStatus(String(payment.status ?? ''));

  // Una orden aprobada es terminal salvo un reembolso o contracargo.
  // Esto evita que un webhook atrasado de un intento rechazado vuelva a
  // bajar el estado y quite el acceso ya otorgado.
  if (
    order.status === 'approved' &&
    mappedStatus !== 'refunded' &&
    mappedStatus !== 'charged_back'
  ) {
    return c.json({
      received: true,
      orderId: order.id,
      status: 'approved',
      repeated: true,
    });
  }

  if (mappedStatus === 'approved') {
    const expectedCents = toNumber(order.amount_cents);
    const paidCents = Math.round(Number(payment.transaction_amount ?? 0) * 100);
    const currency = String(payment.currency_id ?? '').toUpperCase();
    const orderCurrency = String(order.currency ?? 'MXN').toUpperCase();

    if (paidCents !== expectedCents || currency !== orderCurrency) {
      await run(
        c,
        'UPDATE payment_orders SET status_detail = ? WHERE id = ?',
        `monto_no_coincide:${currency}:${paidCents}`,
        String(order.id),
      );
      return c.json({ received: true, warning: 'amount-mismatch' });
    }
  }

  const statusDetail = payment.status_detail
    ? String(payment.status_detail).slice(0, 500)
    : null;
  const paymentMethodId = payment.payment_method_id
    ? String(payment.payment_method_id).slice(0, 100)
    : null;
  const paymentTypeId = payment.payment_type_id
    ? String(payment.payment_type_id).slice(0, 100)
    : null;
  const externalResourceUrl = extractExternalResourceUrl(payment);

  await run(
    c,
    `UPDATE payment_orders
        SET status = ?,
            status_detail = ?,
            mp_payment_id = COALESCE(?, mp_payment_id),
            payment_method_id = COALESCE(?, payment_method_id),
            payment_type_id = COALESCE(?, payment_type_id),
            external_resource_url = COALESCE(?, external_resource_url)
      WHERE id = ?`,
    mappedStatus,
    statusDetail,
    paymentId,
    paymentMethodId,
    paymentTypeId,
    externalResourceUrl,
    String(order.id),
  );

  if (mappedStatus === 'approved') {
    await grantAccess(c, order, payment, paymentId);
  } else if (mappedStatus === 'refunded' || mappedStatus === 'charged_back') {
    await run(
      c,
      `UPDATE pagos
          SET estado = 'reembolsado'
        WHERE referencia LIKE ?`,
      `${paymentId}:%`,
    );
  }

  return c.json({
    received: true,
    orderId: order.id,
    status: mappedStatus,
  });
});

export default mercadopago;
