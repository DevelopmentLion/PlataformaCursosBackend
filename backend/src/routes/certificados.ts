import { Hono } from 'hono';
import type { Context } from 'hono';
import type { AppEnv, DbRow } from '../types';
import { all, first, run } from '../lib/db';
import { mapCertificate } from '../lib/mappers';
import {
  parseId,
  parsePagination,
  pickJsonArray,
  pickNumberValue,
  pickString,
  readJson,
  stringifyJsonArray,
  toId,
} from '../lib/http';
import { CERTIFICATE_SELECT } from '../lib/queries';

const certificados = new Hono<AppEnv>();

const LEYENDAS = [
  'Constancia emitida por EDUNOVA Plataforma de aprendizaje Online.',
  'Documento verificado y registrado en la base de datos institucional',
];

const findCertificate = async (
  c: Context<AppEnv>,
  value: string | number,
): Promise<DbRow | null> =>
  first<DbRow>(
    c,
    `${CERTIFICATE_SELECT} WHERE cert.id = ? LIMIT 1`,
    value,
  );

const verifyCertificate = async (
  c: Context<AppEnv>,
  code: string,
): Promise<DbRow | null> =>
  first<DbRow>(
    c,
    `${CERTIFICATE_SELECT} WHERE UPPER(cert.codigo) = UPPER(?) LIMIT 1`,
    code.trim(),
  );

const buildFolio = async (
  c: Context<AppEnv>,
  courseId: string | number,
): Promise<string> => {
  const year = new Date().getFullYear();

  for (let attempt = 0; attempt < 8; attempt += 1) {
    const random = Math.random().toString(36).slice(2, 8).toUpperCase();
    const code = `EDU-${year}-${courseId}-${random}`;
    const existing = await first<{ id: number }>(
      c,
      'SELECT id FROM certificados WHERE codigo = ? COLLATE NOCASE LIMIT 1',
      code,
    );
    if (!existing) return code;
  }

  return `EDU-${year}-${courseId}-${Date.now().toString(36).toUpperCase()}`;
};

const issueCertificate = async (c: Context<AppEnv>): Promise<Response> => {
  const body = await readJson(c);

  let inscripcionId = pickNumberValue(body, 'inscripcionId', 'inscripcion_id');
  let usuarioId = pickNumberValue(body, 'usuarioId', 'usuario_id');
  let cursoId = pickNumberValue(body, 'cursoId', 'curso_id');

  let enrollment: DbRow | null = null;
  if (inscripcionId) {
    enrollment = await first<DbRow>(
      c,
      'SELECT * FROM inscripciones WHERE id = ? LIMIT 1',
      inscripcionId,
    );
    if (!enrollment) {
      return c.json({ message: 'La inscripción no existe.' }, 404);
    }
    // La constancia debe corresponder siempre al alumno y curso de su inscripción.
    usuarioId = Number(enrollment.usuario_id);
    cursoId = Number(enrollment.curso_id);
  }

  if (!cursoId) {
    return c.json({ message: 'El curso de la constancia es obligatorio.' }, 400);
  }
  if (!usuarioId) {
    return c.json({ message: 'El alumno de la constancia es obligatorio.' }, 400);
  }

  const course = await first<DbRow>(
    c,
    `SELECT c.*, TRIM(u.nombres || ' ' || u.apellidos) AS instructor_nombre
     FROM cursos c
     LEFT JOIN usuarios u ON u.id = c.instructor_id
     WHERE c.id = ? AND c.eliminado_en IS NULL
     LIMIT 1`,
    cursoId,
  );
  if (!course) return c.json({ message: 'Curso no encontrado.' }, 404);

  const student = await first<DbRow>(
    c,
    'SELECT * FROM usuarios WHERE id = ? AND eliminado_en IS NULL LIMIT 1',
    usuarioId,
  );
  if (!student) return c.json({ message: 'Alumno no encontrado.' }, 404);

  if (!inscripcionId) {
    enrollment = await first<DbRow>(
      c,
      `SELECT * FROM inscripciones
       WHERE usuario_id = ? AND curso_id = ?
       LIMIT 1`,
      usuarioId,
      cursoId,
    );

    if (!enrollment) {
      return c.json(
        {
          message:
            'No existe una inscripción completada para este alumno y curso. Primero debe completar el 100% del curso.',
        },
        409,
      );
    }

    inscripcionId = Number(enrollment.id);
  }

  // La constancia solo se emite cuando el curso está realmente finalizado.
  if (
    String(enrollment?.estado ?? '') !== 'completada' ||
    Number(enrollment?.progreso ?? 0) < 100
  ) {
    return c.json(
      {
        message:
          'Debes completar el 100% del curso antes de descargar tu constancia.',
        progreso: Number(enrollment?.progreso ?? 0),
        estado: String(enrollment?.estado ?? 'activa'),
      },
      409,
    );
  }

  const sectionRows = await all<DbRow>(
    c,
    `SELECT titulo FROM secciones
     WHERE curso_id = ? AND eliminado_en IS NULL
     ORDER BY orden, id`,
    cursoId,
  );

  const requestedCode = pickString(body, 'folio', 'codigo');
  const byCode = requestedCode
    ? await verifyCertificate(c, requestedCode)
    : null;

  if (
    byCode &&
    inscripcionId &&
    Number(byCode.inscripcion_id) !== Number(inscripcionId)
  ) {
    return c.json(
      {
        message:
          'Ese folio ya está asignado a otra constancia. Usa el folio de esta inscripción o deja que el servidor lo genere.',
      },
      409,
    );
  }

  const existing =
    byCode ??
    (inscripcionId
      ? await first<DbRow>(
          c,
          `${CERTIFICATE_SELECT} WHERE cert.inscripcion_id = ? LIMIT 1`,
          inscripcionId,
        )
      : null);

  const codigo = requestedCode
    ? requestedCode.trim().toUpperCase()
    : existing
      ? String(existing.codigo)
      : await buildFolio(c, cursoId);

  const studentName = `${String(student.nombres ?? '')} ${String(
    student.apellidos ?? '',
  )}`.trim();
  const nombreCompleto =
    pickString(body, 'nombreCompleto', 'nombre_completo') ??
    (studentName || 'Alumno');
  const cursoTitulo =
    pickString(body, 'cursoTitulo', 'curso_titulo') ??
    String(course.titulo ?? 'Curso');
  const duracion =
    pickString(body, 'duracion', 'duration') ??
    (course.duracion ? String(course.duracion) : 'No especificada');
  const modalidad =
    pickString(body, 'modalidad', 'modality') ??
    (course.modalidad ? String(course.modalidad) : 'En línea');
  const facilitador =
    pickString(body, 'facilitador', 'facilitator') ??
    (course.instructor_nombre ? String(course.instructor_nombre) : 'Por asignar');
  const contenidoTematico =
    pickJsonArray(body, 'contenidoTematico', 'contenido_tematico') ??
    sectionRows.map((row) => String(row.titulo ?? '')).filter(Boolean);
  const fechaEmision =
    pickString(body, 'fechaEmision', 'fecha_emision') ??
    new Date().toISOString();
  const url = pickString(body, 'url') ?? null;

  if (existing) {
    await run(
      c,
      `UPDATE certificados
       SET codigo = ?, nombre_completo = ?, curso_titulo = ?, url = ?,
           duracion = ?, modalidad = ?, facilitador = ?, contenido_tematico = ?,
           fecha_emision = ?
       WHERE id = ?`,
      codigo,
      nombreCompleto,
      cursoTitulo,
      url,
      duracion,
      modalidad,
      facilitador,
      stringifyJsonArray(contenidoTematico),
      fechaEmision,
      existing.id,
    );

    const updated = await findCertificate(c, toId(existing.id));
    if (!updated) {
      return c.json({ message: 'No se pudo actualizar la constancia.' }, 500);
    }
    return c.json(mapCertificate(updated));
  }

  const result = await run(
    c,
    `INSERT INTO certificados
      (inscripcion_id, usuario_id, curso_id, codigo, nombre_completo, curso_titulo,
       url, duracion, modalidad, facilitador, contenido_tematico, fecha_emision)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    inscripcionId,
    usuarioId,
    cursoId,
    codigo,
    nombreCompleto,
    cursoTitulo,
    url,
    duracion,
    modalidad,
    facilitador,
    stringifyJsonArray(contenidoTematico),
    fechaEmision,
  );

  const created = await findCertificate(c, toId(result.meta.last_row_id));
  if (!created) {
    return c.json({ message: 'No se pudo emitir la constancia.' }, 500);
  }

  return c.json(mapCertificate(created), 201);
};

// ============================================================
// Verificación pública (sin autenticación)
// ============================================================

certificados.get('/certificados/verificar/:codigo', async (c) => {
  const codigo = c.req.param('codigo');
  if (!codigo || !codigo.trim()) {
    return c.json({ message: 'Ingresa el folio de la constancia.' }, 400);
  }

  const row = await verifyCertificate(c, codigo);
  if (!row) {
    return c.json(
      { message: 'No se encontró una constancia con ese folio.' },
      404,
    );
  }

  return c.json({
    ...mapCertificate(row),
    verificado: true,
    leyendas: LEYENDAS,
  });
});

certificados.get('/certificados/verificar', async (c) => {
  const codigo = c.req.query('folio') ?? c.req.query('codigo');
  if (!codigo || !codigo.trim()) {
    return c.json({ message: 'Ingresa el folio de la constancia.' }, 400);
  }

  const row = await verifyCertificate(c, codigo);
  if (!row) {
    return c.json(
      { message: 'No se encontró una constancia con ese folio.' },
      404,
    );
  }

  return c.json({
    ...mapCertificate(row),
    verificado: true,
    leyendas: LEYENDAS,
  });
});

// ============================================================
// Constancias
// ============================================================

certificados.get('/certificados', async (c) => {
  const query = c.req.query();
  const { limit, offset } = parsePagination(query);
  const conditions: string[] = ['1 = 1'];
  const params: unknown[] = [];

  const usuarioId = parseId(query.usuarioId ?? query.usuario_id);
  if (usuarioId) {
    conditions.push('cert.usuario_id = ?');
    params.push(usuarioId);
  }

  const cursoId = parseId(query.cursoId ?? query.curso_id);
  if (cursoId) {
    conditions.push('cert.curso_id = ?');
    params.push(cursoId);
  }

  const search = query.search ?? query.q;
  if (search) {
    conditions.push(
      '(cert.codigo LIKE ? OR cert.nombre_completo LIKE ? OR cert.curso_titulo LIKE ?)',
    );
    params.push(`%${search}%`, `%${search}%`, `%${search}%`);
  }

  const rows = await all<DbRow>(
    c,
    `${CERTIFICATE_SELECT}
     WHERE ${conditions.join(' AND ')}
     ORDER BY cert.fecha_emision DESC, cert.id DESC
     LIMIT ? OFFSET ?`,
    ...params,
    limit,
    offset,
  );

  return c.json(rows.map(mapCertificate));
});

certificados.get('/certificados/usuario/:usuarioId', async (c) => {
  const usuarioId = parseId(c.req.param('usuarioId'));
  if (!usuarioId) {
    return c.json({ message: 'ID de usuario no válido.' }, 400);
  }

  const rows = await all<DbRow>(
    c,
    `${CERTIFICATE_SELECT}
     WHERE cert.usuario_id = ?
     ORDER BY cert.fecha_emision DESC, cert.id DESC`,
    usuarioId,
  );

  return c.json(rows.map(mapCertificate));
});

certificados.get('/certificados/:id', async (c) => {
  const id = parseId(c.req.param('id'));
  if (!id) return c.json({ message: 'ID de constancia no válido.' }, 400);

  const row = await findCertificate(c, id);
  if (!row) return c.json({ message: 'Constancia no encontrada.' }, 404);

  return c.json(mapCertificate(row));
});

certificados.post('/certificados', async (c) => issueCertificate(c));

certificados.delete('/certificados/:id', async (c) => {
  const id = parseId(c.req.param('id'));
  if (!id) return c.json({ message: 'ID de constancia no válido.' }, 400);

  const row = await findCertificate(c, id);
  if (!row) return c.json({ message: 'Constancia no encontrada.' }, 404);

  await run(c, 'DELETE FROM certificados WHERE id = ?', id);

  return c.json({ success: true, message: 'Constancia eliminada.' });
});

export default certificados;
