import { Hono } from 'hono';
import type { AppEnv, DbRow } from '../types';
import { all, first, run } from '../lib/db';
import { mapPago } from '../lib/mappers';
import {
  parseId,
  parsePagination,
  pickNumberValue,
  pickString,
  readJson,
  toId,
} from '../lib/http';

const pagos = new Hono<AppEnv>();

const validMetodos = new Set(['tarjeta', 'paypal', 'transferencia', 'gratis']);
const validEstados = new Set([
  'pendiente',
  'completado',
  'fallido',
  'reembolsado',
  'cancelado',
]);

const findPago = async (
  c: Parameters<typeof first>[0],
  id: string | number,
): Promise<DbRow | null> =>
  first<DbRow>(c, 'SELECT * FROM pagos WHERE id = ? LIMIT 1', id);

pagos.get('/pagos', async (c) => {
  const query = c.req.query();
  const { limit, offset } = parsePagination(query);
  const conditions: string[] = ['1 = 1'];
  const params: unknown[] = [];

  const usuarioId = parseId(query.usuarioId ?? query.usuario_id);
  if (usuarioId) {
    conditions.push('usuario_id = ?');
    params.push(usuarioId);
  }

  const cursoId = parseId(query.cursoId ?? query.curso_id);
  if (cursoId) {
    conditions.push('curso_id = ?');
    params.push(cursoId);
  }

  const estado = query.estado ?? query.status;
  if (estado) {
    conditions.push('estado = ?');
    params.push(estado);
  }

  const metodo = query.metodo ?? query.method;
  if (metodo) {
    conditions.push('metodo = ?');
    params.push(metodo);
  }

  const rows = await all<DbRow>(
    c,
    `SELECT * FROM pagos
     WHERE ${conditions.join(' AND ')}
     ORDER BY fecha_creacion DESC, id DESC
     LIMIT ? OFFSET ?`,
    ...params,
    limit,
    offset,
  );

  return c.json(rows.map(mapPago));
});

pagos.get('/pagos/:id', async (c) => {
  const id = parseId(c.req.param('id'));
  if (!id) return c.json({ message: 'ID de pago no válido.' }, 400);

  const row = await findPago(c, id);
  if (!row) return c.json({ message: 'Pago no encontrado.' }, 404);

  return c.json(mapPago(row));
});

pagos.post('/pagos', async (c) => {
  const body = await readJson(c);

  const usuarioId = pickNumberValue(body, 'usuarioId', 'usuario_id');
  const cursoId = pickNumberValue(body, 'cursoId', 'curso_id');
  const inscripcionId =
    pickNumberValue(body, 'inscripcionId', 'inscripcion_id') ?? null;

  if (!usuarioId) {
    return c.json({ message: 'El usuario del pago es obligatorio.' }, 400);
  }
  if (!cursoId) {
    return c.json({ message: 'El curso del pago es obligatorio.' }, 400);
  }

  const [userRow, courseRow] = await Promise.all([
    first<{ id: number }>(
      c,
      'SELECT id FROM usuarios WHERE id = ? AND eliminado_en IS NULL LIMIT 1',
      usuarioId,
    ),
    first<{ id: number; precio: number }>(
      c,
      'SELECT id, precio FROM cursos WHERE id = ? AND eliminado_en IS NULL LIMIT 1',
      cursoId,
    ),
  ]);

  if (!userRow) return c.json({ message: 'Usuario no encontrado.' }, 404);
  if (!courseRow) return c.json({ message: 'Curso no encontrado.' }, 404);

  const metodoRaw = pickString(body, 'metodo', 'method') ?? 'tarjeta';
  const metodo = validMetodos.has(metodoRaw) ? metodoRaw : 'tarjeta';
  const estadoRaw = pickString(body, 'estado', 'status') ?? 'pendiente';
  const estado = validEstados.has(estadoRaw) ? estadoRaw : 'pendiente';

  const monto =
    pickNumberValue(body, 'monto', 'amount', 'price') ??
    Number(courseRow.precio ?? 0);
  if (monto < 0) {
    return c.json({ message: 'El monto no puede ser negativo.' }, 400);
  }

  if (inscripcionId) {
    const enrollment = await first<{ id: number }>(
      c,
      'SELECT id FROM inscripciones WHERE id = ? LIMIT 1',
      inscripcionId,
    );
    if (!enrollment) {
      return c.json({ message: 'La inscripción no existe.' }, 404);
    }
  }

  const fechaPago =
    pickString(body, 'fechaPago', 'fecha_pago') ??
    (estado === 'completado' ? new Date().toISOString() : null);

  const result = await run(
    c,
    `INSERT INTO pagos
      (inscripcion_id, usuario_id, curso_id, monto, moneda, metodo, estado,
       referencia, fecha_pago)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    inscripcionId,
    usuarioId,
    cursoId,
    monto,
    pickString(body, 'moneda', 'currency') ?? 'USD',
    metodo,
    estado,
    pickString(body, 'referencia', 'reference') ?? null,
    fechaPago,
  );

  const row = await first<DbRow>(
    c,
    'SELECT * FROM pagos WHERE id = ? LIMIT 1',
    toId(result.meta.last_row_id),
  );
  if (!row) return c.json({ message: 'No se pudo registrar el pago.' }, 500);

  return c.json(mapPago(row), 201);
});

pagos.patch('/pagos/:id', async (c) => {
  const id = parseId(c.req.param('id'));
  if (!id) return c.json({ message: 'ID de pago no válido.' }, 400);

  const existing = await findPago(c, id);
  if (!existing) return c.json({ message: 'Pago no encontrado.' }, 404);

  const body = await readJson(c);
  const sets: string[] = [];
  const params: unknown[] = [];

  const estado = pickString(body, 'estado', 'status');
  if (estado) {
    if (!validEstados.has(estado)) {
      return c.json({ message: 'Estado de pago no válido.' }, 400);
    }
    sets.push('estado = ?');
    params.push(estado);
    if (estado === 'completado') {
      sets.push('fecha_pago = COALESCE(fecha_pago, CURRENT_TIMESTAMP)');
    }
  }

  const metodo = pickString(body, 'metodo', 'method');
  if (metodo) {
    if (!validMetodos.has(metodo)) {
      return c.json({ message: 'Método de pago no válido.' }, 400);
    }
    sets.push('metodo = ?');
    params.push(metodo);
  }

  const monto = pickNumberValue(body, 'monto', 'amount', 'price');
  if (monto !== undefined) {
    if (monto < 0) {
      return c.json({ message: 'El monto no puede ser negativo.' }, 400);
    }
    sets.push('monto = ?');
    params.push(monto);
  }

  const referencia = pickString(body, 'referencia', 'reference');
  if (referencia !== undefined) {
    sets.push('referencia = ?');
    params.push(referencia);
  }

  const fechaPago = pickString(body, 'fechaPago', 'fecha_pago');
  if (fechaPago !== undefined) {
    sets.push('fecha_pago = ?');
    params.push(fechaPago);
  }

  if (sets.length === 0) return c.json(mapPago(existing));

  await run(
    c,
    `UPDATE pagos SET ${sets.join(', ')} WHERE id = ?`,
    ...params,
    id,
  );

  const row = await findPago(c, id);
  if (!row) return c.json({ message: 'Pago no encontrado.' }, 404);

  return c.json(mapPago(row));
});

pagos.delete('/pagos/:id', async (c) => {
  const id = parseId(c.req.param('id'));
  if (!id) return c.json({ message: 'ID de pago no válido.' }, 400);

  const existing = await findPago(c, id);
  if (!existing) return c.json({ message: 'Pago no encontrado.' }, 404);

  await run(
    c,
    `UPDATE pagos SET estado = 'cancelado' WHERE id = ?`,
    id,
  );

  return c.json({ success: true, message: 'Pago cancelado.' });
});

export default pagos;
