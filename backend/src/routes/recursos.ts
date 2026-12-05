import { Hono } from 'hono';
import type { AppEnv, DbRow } from '../types';
import { all, first, run } from '../lib/db';
import { mapResource } from '../lib/mappers';
import {
  parseId,
  parsePagination,
  pickNumberValue,
  pickString,
  readJson,
  toId,
} from '../lib/http';

const recursos = new Hono<AppEnv>();

const validTypes = new Set(['video', 'pdf', 'image', 'file']);

recursos.get('/recursos', async (c) => {
  const query = c.req.query();
  const { limit, offset } = parsePagination(query);
  const conditions: string[] = ['eliminado_en IS NULL'];
  const params: unknown[] = [];

  const tipo = query.tipo ?? query.type;
  if (tipo) {
    conditions.push('tipo = ?');
    params.push(tipo);
  }

  const cursoId = parseId(query.cursoId ?? query.curso_id);
  if (cursoId) {
    conditions.push('curso_id = ?');
    params.push(cursoId);
  }

  const subidoPor = parseId(query.subidoPor ?? query.subido_por);
  if (subidoPor) {
    conditions.push('subido_por = ?');
    params.push(subidoPor);
  }

  const search = query.search ?? query.q;
  if (search) {
    conditions.push('(titulo LIKE ? OR nombre_archivo LIKE ?)');
    params.push(`%${search}%`, `%${search}%`);
  }

  const rows = await all<DbRow>(
    c,
    `SELECT * FROM recursos
     WHERE ${conditions.join(' AND ')}
     ORDER BY fecha_subida DESC, id DESC
     LIMIT ? OFFSET ?`,
    ...params,
    limit,
    offset,
  );

  return c.json(rows.map(mapResource));
});

recursos.get('/recursos/:id', async (c) => {
  const id = parseId(c.req.param('id'));
  if (!id) return c.json({ message: 'ID de recurso no válido.' }, 400);

  const row = await first<DbRow>(
    c,
    'SELECT * FROM recursos WHERE id = ? AND eliminado_en IS NULL LIMIT 1',
    id,
  );
  if (!row) return c.json({ message: 'Recurso no encontrado.' }, 404);

  return c.json(mapResource(row));
});

recursos.post('/recursos', async (c) => {
  const body = await readJson(c);

  const tipo = pickString(body, 'type', 'tipo') ?? 'file';
  if (!validTypes.has(tipo)) {
    return c.json({ message: 'Tipo de recurso no válido.' }, 400);
  }

  const titulo = pickString(body, 'title', 'titulo');
  const nombreArchivo = pickString(body, 'fileName', 'nombre_archivo');
  const url = pickString(body, 'url');

  if (!titulo) {
    return c.json({ message: 'El título del recurso es obligatorio.' }, 400);
  }
  if (!nombreArchivo) {
    return c.json({ message: 'El nombre del archivo es obligatorio.' }, 400);
  }
  if (!url) {
    return c.json({ message: 'La URL del recurso es obligatoria.' }, 400);
  }

  const authUser = c.get('user');
  const uploadedBy =
    pickNumberValue(body, 'uploadedBy', 'subido_por') ??
    (authUser ? Number.parseInt(authUser.id, 10) : undefined);

  if (!uploadedBy || !Number.isFinite(uploadedBy)) {
    return c.json(
      { message: 'Indica el usuario que sube el recurso (subido_por).' },
      400,
    );
  }

  const courseId = pickNumberValue(body, 'courseId', 'curso_id') ?? null;

  const result = await run(
    c,
    `INSERT INTO recursos
      (curso_id, subido_por, tipo, titulo, nombre_archivo, url, tamano_archivo)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    courseId,
    uploadedBy,
    tipo,
    titulo,
    nombreArchivo,
    url,
    pickString(body, 'fileSize', 'tamano_archivo') ?? null,
  );

  const row = await first<DbRow>(
    c,
    'SELECT * FROM recursos WHERE id = ? LIMIT 1',
    toId(result.meta.last_row_id),
  );
  if (!row) return c.json({ message: 'No se pudo crear el recurso.' }, 500);

  return c.json(mapResource(row), 201);
});

recursos.delete('/recursos/:id', async (c) => {
  const id = parseId(c.req.param('id'));
  if (!id) return c.json({ message: 'ID de recurso no válido.' }, 400);

  const row = await first<{ id: number }>(
    c,
    'SELECT id FROM recursos WHERE id = ? AND eliminado_en IS NULL LIMIT 1',
    id,
  );
  if (!row) return c.json({ message: 'Recurso no encontrado.' }, 404);

  await run(
    c,
    'UPDATE recursos SET eliminado_en = CURRENT_TIMESTAMP WHERE id = ?',
    id,
  );

  return c.json({ success: true, message: 'Recurso eliminado.' });
});

export default recursos;
