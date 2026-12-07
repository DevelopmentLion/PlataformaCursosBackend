import { Hono } from 'hono';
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
  createPreference,
  getPayment,
  MercadoPagoError,
  verifyWebhookSignature,
  type MpPayment,
} from '../lib/mercadopago';

const mercadopago = new Hono<AppEnv>();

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
  mpPreferenceId: row.mp_preference_id ? String(row.mp_preference_id) : undefined,
  mpPaymentId: row.mp_payment_id ? String(row.mp_payment_id) : undefined,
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

/** Crea la inscripción si no existe y devuelve su id. */
const ensureInscripcion = async (
  c: Parameters<typeof first>[0],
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
  c: Parameters<typeof first>[0],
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

// POST /api/checkout/preference
// Crea la orden local y la preferencia de Checkout Pro. Requiere sesión.
mercadopago.post('/checkout/preference', async (c) => {
  const user = c.get('user');
  if (!user) {
    return c.json({ message: 'Inicia sesión para pagar.' }, 401);
  }

  const usuarioId = Number.parseInt(user.id, 10);
  if (!Number.isInteger(usuarioId) || usuarioId <= 0) {
    return c.json({ message: 'Sesión no válida. Vuelve a iniciar sesión.' }, 401);
  }

  const body = await readJson(c);
  const cursoIds = parseCursoIds(body);

  if (cursoIds.length === 0) {
    return c.json({ message: 'Selecciona al menos un curso para pagar.' }, 400);
  }
  if (cursoIds.length > 20) {
    return c.json({ message: 'No se pueden pagar más de 20 cursos a la vez.' }, 400);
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
    return c.json({ message: 'Usuario no encontrado.' }, 404);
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
    return c.json(
      {
        message: 'Uno o más cursos ya no están disponibles.',
        cursoIds: missing,
      },
      404,
    );
  }

  const courses = cursoIds.map((id) => coursesById.get(id)!);
  const freeCourses = courses.filter((course) => Number(course.precio) <= 0);
  if (freeCourses.length > 0) {
    return c.json(
      {
        message: `Los cursos gratuitos no requieren pago: ${freeCourses
          .map((course) => course.titulo)
          .join(', ')}.`,
        cursoIds: freeCourses.map((course) => Number(course.id)),
      },
      400,
    );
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
    return c.json(
      {
        message: `Ya tienes acceso a: ${titles.join(', ')}.`,
        cursoIds: enrolledIds,
      },
      409,
    );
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
    return c.json({ message: 'El total del pago no es válido.' }, 400);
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

  const requestOrigin = new URL(c.req.url).origin;
  const frontendBase =
    normalizeBaseUrl(c.env.FRONTEND_URL) ??
    normalizeBaseUrl(c.env.CORS_ORIGINS) ??
    'http://localhost:3000';
  const apiBase = normalizeBaseUrl(c.env.API_PUBLIC_URL) ?? requestOrigin;
  const resultBase = `${frontendBase}/pago/resultado?order=${encodeURIComponent(
    orderId,
  )}`;
  const isSandbox =
    (c.env.MP_ENV ?? 'sandbox').trim().toLowerCase() !== 'production';
  const payerName = [usuario.nombres, usuario.apellidos]
    .filter(Boolean)
    .join(' ')
    .trim();

  try {
    const preference = await createPreference(c.env, {
      items: items.map((item) => ({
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
              email: usuario.email,
              ...(payerName ? { name: payerName } : {}),
            },
          }),
      external_reference: orderId,
      statement_descriptor: 'EDUNOVA',
      // Sin meses sin intereses: el checkout no debe pedir cuotas.
      payment_methods: { installments: 1 },
      back_urls: {
        success: `${resultBase}&status=success`,
        failure: `${resultBase}&status=failure`,
        pending: `${resultBase}&status=pending`,
      },
      auto_return: 'approved',
      notification_url: `${apiBase}/api/webhooks/mercadopago`,
      metadata: { order_id: orderId, usuario_id: usuarioId },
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
      orderId,
    );

    return c.json(
      {
        orderId,
        preferenceId: preference.id,
        initPoint,
        sandboxInitPoint: preference.sandbox_init_point,
        isSandbox,
        amountCents,
        currency: 'MXN',
      },
      201,
    );
  } catch (error) {
    const message =
      error instanceof Error ? error.message : 'No se pudo crear el pago.';

    await run(
      c,
      `UPDATE payment_orders
          SET status = 'cancelled', status_detail = ?
        WHERE id = ?`,
      message.slice(0, 500),
      orderId,
    ).catch(() => undefined);

    return c.json(
      {
        message: 'No se pudo iniciar el pago con Mercado Pago.',
        detail: message,
      },
      502,
    );
  }
});

// GET /api/orders/:id
// Estado de una orden para la página de resultado.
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

  // Idempotencia: Mercado Pago puede reintentar la misma notificación.
  if (order.status === 'approved' && mappedStatus === 'approved') {
    return c.json({
      received: true,
      orderId: order.id,
      status: mappedStatus,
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

  await run(
    c,
    `UPDATE payment_orders
        SET status = ?,
            status_detail = ?,
            mp_payment_id = COALESCE(?, mp_payment_id)
      WHERE id = ?`,
    mappedStatus,
    payment.status_detail ? String(payment.status_detail).slice(0, 500) : null,
    paymentId,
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
