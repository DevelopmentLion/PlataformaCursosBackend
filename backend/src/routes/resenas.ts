import { Hono } from 'hono';
import type { AppEnv, DbRow } from '../types';
import { all, first, run } from '../lib/db';
import { mapResena } from '../lib/mappers';
import {
  parseId,
  parsePagination,
  pickNumberValue,
  pickString,
  readJson,
  toId,
} from '../lib/http';
import { RESENA_SELECT } from '../lib/queries';
import { recalcularProgresoInscripcion } from '../lib/progress';

const resenas = new Hono<AppEnv>();

const findResena = async (
  c: Parameters<typeof first>[0],
  id: string | number,
): Promise<DbRow | null> =>
  first<DbRow>(c, `${RESENA_SELECT} WHERE r.id = ? LIMIT 1`, id);

/**
 * La reseña forma parte de los requisitos del curso: al crearla, editarla o
 * eliminarla se recalcula el progreso y el estado de la inscripción.
 */
const recalcularInscripcion = async (
  c: Parameters<typeof first>[0],
  usuarioId: string | number,
  cursoId: string | number,
): Promise<void> => {
  const enrollment = await first<{ id: number }>(
    c,
    `SELECT id FROM inscripciones
     WHERE usuario_id = ? AND curso_id = ?
     LIMIT 1`,
    usuarioId,
    cursoId,
  );

  if (enrollment) {
    await recalcularProgresoInscripcion(c, enrollment.id);
  }
};

resenas.get('/cursos/:cursoId/resenas', async (c) => {
  const cursoId = parseId(c.req.param('cursoId'));
  if (!cursoId) return c.json({ message: 'ID de curso no válido.' }, 400);

  const rows = await all<DbRow>(
    c,
    `${RESENA_SELECT}
     WHERE r.curso_id = ? AND r.eliminado_en IS NULL
     ORDER BY r.fecha_creacion DESC, r.id DESC`,
    cursoId,
  );

  return c.json(rows.map(mapResena));
});

resenas.post('/cursos/:cursoId/resenas', async (c) => {
  const cursoId = parseId(c.req.param('cursoId'));
  if (!cursoId) return c.json({ message: 'ID de curso no válido.' }, 400);

  const course = await first<{ id: number }>(
    c,
    'SELECT id FROM cursos WHERE id = ? AND eliminado_en IS NULL LIMIT 1',
    cursoId,
  );
  if (!course) return c.json({ message: 'Curso no encontrado.' }, 404);

  const body = await readJson(c);
  const authUser = c.get('user');
  const usuarioId =
    pickNumberValue(body, 'usuarioId', 'usuario_id') ??
    (authUser ? Number.parseInt(authUser.id, 10) : undefined);

  if (!usuarioId || !Number.isFinite(usuarioId)) {
    return c.json({ message: 'Indica el usuario que publica la reseña.' }, 400);
  }

  const calificacion =
    pickNumberValue(body, 'calificacion', 'rating', 'stars') ?? 0;
  if (calificacion < 1 || calificacion > 5) {
    return c.json(
      { message: 'La calificación debe estar entre 1 y 5.' },
      400,
    );
  }

  const comentario = pickString(body, 'comentario', 'comment') ?? null;

  await run(
    c,
    `INSERT INTO resenas (usuario_id, curso_id, calificacion, comentario)
     VALUES (?, ?, ?, ?)
     ON CONFLICT (usuario_id, curso_id) DO UPDATE SET
       calificacion = excluded.calificacion,
       comentario = excluded.comentario,
       eliminado_en = NULL,
       fecha_actualizacion = CURRENT_TIMESTAMP`,
    usuarioId,
    cursoId,
    Math.round(calificacion),
    comentario,
  );

  await recalcularInscripcion(c, usuarioId, cursoId);

  const row = await first<DbRow>(
    c,
    `${RESENA_SELECT}
     WHERE r.usuario_id = ? AND r.curso_id = ?
     LIMIT 1`,
    usuarioId,
    cursoId,
  );
  if (!row) return c.json({ message: 'No se pudo guardar la reseña.' }, 500);

  return c.json(mapResena(row), 201);
});

resenas.get('/resenas', async (c) => {
  const query = c.req.query();
  const { limit, offset } = parsePagination(query);
  const conditions: string[] = ['r.eliminado_en IS NULL'];
  const params: unknown[] = [];

  const cursoId = parseId(query.cursoId ?? query.curso_id);
  if (cursoId) {
    conditions.push('r.curso_id = ?');
    params.push(cursoId);
  }

  const usuarioId = parseId(query.usuarioId ?? query.usuario_id);
  if (usuarioId) {
    conditions.push('r.usuario_id = ?');
    params.push(usuarioId);
  }

  const calificacion = parseId(query.calificacion ?? query.rating);
  if (calificacion) {
    conditions.push('r.calificacion = ?');
    params.push(calificacion);
  }

  const rows = await all<DbRow>(
    c,
    `${RESENA_SELECT}
     WHERE ${conditions.join(' AND ')}
     ORDER BY r.fecha_creacion DESC, r.id DESC
     LIMIT ? OFFSET ?`,
    ...params,
    limit,
    offset,
  );

  return c.json(rows.map(mapResena));
});

resenas.get('/resenas/:id', async (c) => {
  const id = parseId(c.req.param('id'));
  if (!id) return c.json({ message: 'ID de reseña no válido.' }, 400);

  const row = await findResena(c, id);
  if (!row) return c.json({ message: 'Reseña no encontrada.' }, 404);

  return c.json(mapResena(row));
});

resenas.patch('/resenas/:id', async (c) => {
  const id = parseId(c.req.param('id'));
  if (!id) return c.json({ message: 'ID de reseña no válido.' }, 400);

  const existing = await findResena(c, id);
  if (!existing) return c.json({ message: 'Reseña no encontrada.' }, 404);

  const body = await readJson(c);
  const sets: string[] = [];
  const params: unknown[] = [];

  const calificacion = pickNumberValue(body, 'calificacion', 'rating', 'stars');
  if (calificacion !== undefined) {
    if (calificacion < 1 || calificacion > 5) {
      return c.json(
        { message: 'La calificación debe estar entre 1 y 5.' },
        400,
      );
    }
    sets.push('calificacion = ?');
    params.push(Math.round(calificacion));
  }

  const comentario = pickString(body, 'comentario', 'comment');
  if (comentario !== undefined) {
    sets.push('comentario = ?');
    params.push(comentario);
  }

  if (sets.length === 0) return c.json(mapResena(existing));

  await run(
    c,
    `UPDATE resenas SET ${sets.join(', ')} WHERE id = ?`,
    ...params,
    id,
  );

  await recalcularInscripcion(
    c,
    toId(existing.usuario_id),
    toId(existing.curso_id),
  );

  const row = await findResena(c, id);
  if (!row) return c.json({ message: 'Reseña no encontrada.' }, 404);

  return c.json(mapResena(row));
});

resenas.delete('/resenas/:id', async (c) => {
  const id = parseId(c.req.param('id'));
  if (!id) return c.json({ message: 'ID de reseña no válido.' }, 400);

  const existing = await findResena(c, id);
  if (!existing) return c.json({ message: 'Reseña no encontrada.' }, 404);

  await run(
    c,
    'UPDATE resenas SET eliminado_en = CURRENT_TIMESTAMP WHERE id = ?',
    id,
  );

  await recalcularInscripcion(
    c,
    toId(existing.usuario_id),
    toId(existing.curso_id),
  );

  return c.json({ success: true, message: 'Reseña eliminada.' });
});

export default resenas;
