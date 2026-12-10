import { Hono } from 'hono';
import type { Context } from 'hono';
import type { AppEnv, DbRow } from '../types';
import { all, batch, first, run } from '../lib/db';
import {
  mapContentItem,
  mapContentSection,
  mapCourse,
  mapLesson,
  mapSection,
} from '../lib/mappers';
import {
  asArray,
  asRecord,
  parseId,
  parsePagination,
  pickBooleanValue,
  pickJsonArray,
  pickNumberValue,
  pickString,
  readJson,
  toId,
  toNumber,
} from '../lib/http';
import { COURSE_SUMMARY_SELECT } from '../lib/queries';
import { recalcularProgresoCurso } from '../lib/progress';

const cursos = new Hono<AppEnv>();

const validLevels = new Set(['Beginner', 'Intermediate', 'Advanced']);
const validStatuses = new Set(['borrador', 'publicado', 'archivado']);
const validContentTypes = new Set(['video', 'pdf', 'text', 'image', 'file']);

const PERCENTAGE_TOLERANCE = 0.01;

const normalizarPorcentaje = (value: number): number =>
  Math.round(value * 100) / 100;

const porcentajeValido = (value: number): boolean =>
  Number.isFinite(value) && value >= 0 && value <= 100;

const leerPorcentaje = (
  source: Record<string, unknown>,
  fallback = 0,
): number => {
  const value = pickNumberValue(source, 'porcentaje', 'percentage', 'peso');
  return value === undefined ? fallback : normalizarPorcentaje(value);
};

const sumaCercaDeCien = (values: number[]): boolean =>
  Math.abs(values.reduce((total, value) => total + value, 0) - 100) <=
  PERCENTAGE_TOLERANCE;

const getCourseRow = async (
  c: Context<AppEnv>,
  id: string | number,
): Promise<DbRow | null> =>
  first<DbRow>(
    c,
    `${COURSE_SUMMARY_SELECT} WHERE c.id = ? AND c.eliminado_en IS NULL LIMIT 1`,
    id,
  );

/**
 * Comprueba que el usuario autenticado pueda gestionar el curso.
 * Un super administrador puede con cualquiera; un instructor solo con los
 * cursos que creó. Devuelve una respuesta de error o `null` si está permitido.
 */
const ensureCourseAccess = (
  c: Context<AppEnv>,
  course: DbRow,
): Response | null => {
  const authUser = c.get('user');
  if (!authUser) {
    return c.json({ message: 'Inicia sesión para gestionar cursos.' }, 401);
  }

  if (authUser.role === 'super_admin') return null;

  if (authUser.role !== 'instructor') {
    return c.json(
      { message: 'No tienes permisos para gestionar cursos.' },
      403,
    );
  }

  const ownerId =
    course.instructor_id === undefined || course.instructor_id === null
      ? ''
      : String(course.instructor_id);

  if (ownerId !== authUser.id) {
    return c.json(
      { message: 'Solo puedes gestionar los cursos que tú creaste.' },
      403,
    );
  }

  return null;
};

const getSections = async (
  c: Context<AppEnv>,
  courseId: string | number,
): Promise<DbRow[]> =>
  all<DbRow>(
    c,
    `SELECT s.*,
      (
        SELECT COUNT(*)
        FROM lecciones l
        WHERE l.seccion_id = s.id AND l.eliminado_en IS NULL
      ) AS lecciones_count
     FROM secciones s
     WHERE s.curso_id = ? AND s.eliminado_en IS NULL
     ORDER BY s.orden, s.id`,
    courseId,
  );

const getObjectives = async (
  c: Context<AppEnv>,
  courseId: string | number,
): Promise<string[]> => {
  const rows = await all<DbRow>(
    c,
    'SELECT descripcion FROM objetivos_curso WHERE curso_id = ? ORDER BY orden, id',
    courseId,
  );
  return rows.map((row) => String(row.descripcion ?? ''));
};

const buildCourseResponse = async (
  c: Context<AppEnv>,
  row: DbRow,
): Promise<Record<string, unknown>> => {
  const [sections, objectives] = await Promise.all([
    getSections(c, toId(row.id)),
    getObjectives(c, toId(row.id)),
  ]);

  return mapCourse(row, sections.map(mapSection), objectives);
};

const resolveInstructorId = async (
  c: Context<AppEnv>,
  body: Record<string, unknown>,
): Promise<number | null> => {
  const explicit = pickNumberValue(body, 'instructorId', 'instructor_id');
  if (explicit) return explicit;

  const name = pickString(body, 'instructor', 'instructorNombre');
  if (name) {
    const byName = await first<{ id: number }>(
      c,
      `SELECT id FROM usuarios
       WHERE TRIM(nombres || ' ' || apellidos) = ? COLLATE NOCASE
         AND eliminado_en IS NULL
       LIMIT 1`,
      name,
    );
    if (byName) return Number(byName.id);
  }

  const authUser = c.get('user');
  if (authUser) {
    const parsed = Number.parseInt(authUser.id, 10);
    if (Number.isFinite(parsed)) return parsed;
  }

  const fallback = await first<{ id: number }>(
    c,
    `SELECT id FROM usuarios
     WHERE rol IN ('instructor', 'super_admin') AND eliminado_en IS NULL
     ORDER BY CASE WHEN rol = 'instructor' THEN 0 ELSE 1 END, id
     LIMIT 1`,
  );

  return fallback ? Number(fallback.id) : null;
};

const replaceObjectives = async (
  c: Context<AppEnv>,
  courseId: string | number,
  objectives: string[],
): Promise<void> => {
  const statements: D1PreparedStatement[] = [
    c.env.DB.prepare('DELETE FROM objetivos_curso WHERE curso_id = ?').bind(courseId),
  ];

  objectives.forEach((descripcion, index) => {
    statements.push(
      c.env.DB.prepare(
        'INSERT INTO objetivos_curso (curso_id, descripcion, orden) VALUES (?, ?, ?)',
      ).bind(courseId, descripcion, index),
    );
  });

  await batch(c, statements);
};

const updateCourseFromBody = async (
  c: Context<AppEnv>,
  id: number,
): Promise<Response> => {
  const body = await readJson(c);
  const sets: string[] = [];
  const params: unknown[] = [];

  const assignText = (column: string, ...keys: string[]): void => {
    const value = pickString(body, ...keys);
    if (value !== undefined) {
      sets.push(`${column} = ?`);
      params.push(value);
    }
  };

  assignText('titulo', 'title', 'titulo');
  assignText('descripcion', 'description', 'descripcion');
  assignText('descripcion_larga', 'fullDescription', 'descripcion_larga');
  assignText('portada_url', 'thumbnail', 'portada_url');
  assignText('categoria', 'category', 'categoria');
  assignText('idioma', 'language', 'idioma');
  assignText('duracion', 'duration', 'duracion');
  assignText('modalidad', 'modality', 'modalidad');

  const price = pickNumberValue(body, 'price', 'precio');
  if (price !== undefined) {
    sets.push('precio = ?');
    params.push(price);
  }

  const level = pickString(body, 'level', 'nivel');
  if (level) {
    sets.push('nivel = ?');
    params.push(validLevels.has(level) ? level : 'Beginner');
  }

  const status = pickString(body, 'status', 'estado');
  if (status) {
    sets.push('estado = ?');
    params.push(validStatuses.has(status) ? status : 'publicado');
  }

  const bestseller = pickBooleanValue(body, 'bestseller');
  if (bestseller !== undefined) {
    sets.push('bestseller = ?');
    params.push(bestseller ? 1 : 0);
  }

  // En las actualizaciones solo se cambia el dueño si el cuerpo lo indica
  // explícitamente; así editar un curso no lo reasigna al usuario actual.
  const instructorId = pickNumberValue(body, 'instructorId', 'instructor_id');
  if (instructorId) {
    sets.push('instructor_id = ?');
    params.push(instructorId);
  }

  if (sets.length > 0) {
    await run(
      c,
      `UPDATE cursos SET ${sets.join(', ')} WHERE id = ?`,
      ...params,
      id,
    );
  }

  const objectives = pickJsonArray(
    body,
    'learningObjectives',
    'learning_objectives',
    'objectives',
    'objetivos',
  );
  if (objectives !== undefined) {
    await replaceObjectives(c, id, objectives);
  }

  const row = await getCourseRow(c, id);
  if (!row) return c.json({ message: 'Curso no encontrado.' }, 404);

  return c.json(await buildCourseResponse(c, row));
};

const buildCourseContent = async (
  c: Context<AppEnv>,
  courseId: string,
): Promise<Record<string, unknown> | null> => {
  const course = await first<{ id: number }>(
    c,
    'SELECT id FROM cursos WHERE id = ? AND eliminado_en IS NULL LIMIT 1',
    courseId,
  );
  if (!course) return null;

  const [objectiveRows, sectionRows, lessonRows, contentRows] = await Promise.all([
    all<DbRow>(
      c,
      'SELECT * FROM objetivos_curso WHERE curso_id = ? ORDER BY orden, id',
      courseId,
    ),
    all<DbRow>(
      c,
      `SELECT * FROM secciones
       WHERE curso_id = ? AND eliminado_en IS NULL
       ORDER BY orden, id`,
      courseId,
    ),
    all<DbRow>(
      c,
      `SELECT l.*
       FROM lecciones l
       INNER JOIN secciones s ON s.id = l.seccion_id
       WHERE s.curso_id = ?
         AND s.eliminado_en IS NULL
         AND l.eliminado_en IS NULL
       ORDER BY l.orden, l.id`,
      courseId,
    ),
    all<DbRow>(
      c,
      `SELECT cl.*
       FROM contenido_lecciones cl
       INNER JOIN lecciones l ON l.id = cl.leccion_id
       INNER JOIN secciones s ON s.id = l.seccion_id
       WHERE s.curso_id = ?
         AND s.eliminado_en IS NULL
         AND l.eliminado_en IS NULL
         AND cl.eliminado_en IS NULL
       ORDER BY cl.orden, cl.id`,
      courseId,
    ),
  ]);

  const contentByLesson = new Map<string, Record<string, unknown>[]>();
  contentRows.forEach((row) => {
    const lessonId = toId(row.leccion_id);
    const items = contentByLesson.get(lessonId) ?? [];
    items.push(mapContentItem(row));
    contentByLesson.set(lessonId, items);
  });

  const lessonsBySection = new Map<string, Record<string, unknown>[]>();
  lessonRows.forEach((row) => {
    const sectionId = toId(row.seccion_id);
    const items = lessonsBySection.get(sectionId) ?? [];
    items.push(mapLesson(row, contentByLesson.get(toId(row.id)) ?? []));
    lessonsBySection.set(sectionId, items);
  });

  return {
    cursoId: courseId,
    objetivos: objectiveRows.map((row, index) => ({
      id: toId(row.id),
      cursoId: courseId,
      descripcion: String(row.descripcion ?? ''),
      orden: toNumber(row.orden, index),
    })),
    secciones: sectionRows.map((row) =>
      mapContentSection(row, lessonsBySection.get(toId(row.id)) ?? []),
    ),
  };
};

// ============================================================
// Cursos
// ============================================================

cursos.get('/cursos', async (c) => {
  const query = c.req.query();
  const { limit, offset } = parsePagination(query);
  const conditions: string[] = ['c.eliminado_en IS NULL'];
  const params: unknown[] = [];

  const instructorId = parseId(query.instructorId ?? query.instructor_id);
  if (instructorId) {
    conditions.push('c.instructor_id = ?');
    params.push(instructorId);
  }

  const category = query.category ?? query.categoria;
  if (category) {
    conditions.push('c.categoria = ?');
    params.push(category);
  }

  const level = query.level ?? query.nivel;
  if (level) {
    conditions.push('c.nivel = ?');
    params.push(level);
  }

  const status = query.status ?? query.estado;
  if (status && status !== 'todos') {
    conditions.push('c.estado = ?');
    params.push(status);
  }

  const search = query.search ?? query.q;
  if (search) {
    conditions.push('(c.titulo LIKE ? OR c.descripcion LIKE ?)');
    params.push(`%${search}%`, `%${search}%`);
  }

  const rows = await all<DbRow>(
    c,
    `${COURSE_SUMMARY_SELECT}
     WHERE ${conditions.join(' AND ')}
     ORDER BY c.fecha_creacion DESC
     LIMIT ? OFFSET ?`,
    ...params,
    limit,
    offset,
  );

  return c.json(rows.map((row) => mapCourse(row)));
});

cursos.get('/cursos/:id', async (c) => {
  const id = parseId(c.req.param('id'));
  if (!id) return c.json({ message: 'ID de curso no válido.' }, 400);

  const row = await getCourseRow(c, id);
  if (!row) return c.json({ message: 'Curso no encontrado.' }, 404);

  return c.json(await buildCourseResponse(c, row));
});

cursos.post('/cursos', async (c) => {
  const body = await readJson(c);

  const title = pickString(body, 'title', 'titulo');
  const description = pickString(body, 'description', 'descripcion');

  if (!title) return c.json({ message: 'El título del curso es obligatorio.' }, 400);
  if (!description) {
    return c.json({ message: 'La descripción del curso es obligatoria.' }, 400);
  }

  const instructorId = await resolveInstructorId(c, body);
  if (!instructorId) {
    return c.json(
      { message: 'No hay un instructor válido para asignar al curso.' },
      400,
    );
  }

  const price = pickNumberValue(body, 'price', 'precio') ?? 0;
  if (price < 0) {
    return c.json({ message: 'El precio no puede ser negativo.' }, 400);
  }

  const levelRaw = pickString(body, 'level', 'nivel') ?? 'Beginner';
  const level = validLevels.has(levelRaw) ? levelRaw : 'Beginner';
  const statusRaw = pickString(body, 'status', 'estado') ?? 'publicado';
  const status = validStatuses.has(statusRaw) ? statusRaw : 'publicado';

  const result = await run(
    c,
    `INSERT INTO cursos
      (titulo, descripcion, descripcion_larga, portada_url, instructor_id,
       precio, nivel, categoria, idioma, duracion, bestseller, modalidad, estado)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    title,
    description,
    pickString(body, 'fullDescription', 'descripcion_larga') ?? null,
    pickString(body, 'thumbnail', 'portada_url') ?? null,
    instructorId,
    price,
    level,
    pickString(body, 'category', 'categoria') ?? null,
    pickString(body, 'language', 'idioma') ?? 'Español',
    pickString(body, 'duration', 'duracion') ?? null,
    pickBooleanValue(body, 'bestseller') ? 1 : 0,
    pickString(body, 'modality', 'modalidad') ?? 'En línea',
    status,
  );

  const courseId = toId(result.meta.last_row_id);

  const objectives =
    pickJsonArray(
      body,
      'learningObjectives',
      'learning_objectives',
      'objectives',
      'objetivos',
    ) ?? [];
  if (objectives.length > 0) {
    await replaceObjectives(c, courseId, objectives);
  }

  const sections = asArray(body.sections ?? body.secciones);
  if (sections.length > 0) {
    const statements = sections.map((raw, index) => {
      const section = asRecord(raw);
      return c.env.DB.prepare(
        `INSERT INTO secciones
          (curso_id, titulo, descripcion, duracion, orden, porcentaje)
         VALUES (?, ?, ?, ?, ?, ?)`,
      ).bind(
        courseId,
        pickString(section, 'titulo', 'title') ?? `Sección ${index + 1}`,
        pickString(section, 'descripcion', 'description') ?? null,
        pickString(section, 'duracion', 'duration') ?? null,
        pickNumberValue(section, 'orden', 'order') ?? index,
        leerPorcentaje(section),
      );
    });
    await batch(c, statements);
  }

  const row = await getCourseRow(c, courseId);
  if (!row) return c.json({ message: 'No se pudo crear el curso.' }, 500);

  return c.json(await buildCourseResponse(c, row), 201);
});

cursos.put('/cursos/:id', async (c) => {
  const id = parseId(c.req.param('id'));
  if (!id) return c.json({ message: 'ID de curso no válido.' }, 400);

  const existing = await getCourseRow(c, id);
  if (!existing) return c.json({ message: 'Curso no encontrado.' }, 404);

  const denied = ensureCourseAccess(c, existing);
  if (denied) return denied;

  return updateCourseFromBody(c, id);
});

cursos.patch('/cursos/:id', async (c) => {
  const id = parseId(c.req.param('id'));
  if (!id) return c.json({ message: 'ID de curso no válido.' }, 400);

  const existing = await getCourseRow(c, id);
  if (!existing) return c.json({ message: 'Curso no encontrado.' }, 404);

  const denied = ensureCourseAccess(c, existing);
  if (denied) return denied;

  return updateCourseFromBody(c, id);
});

cursos.delete('/cursos/:id', async (c) => {
  const id = parseId(c.req.param('id'));
  if (!id) return c.json({ message: 'ID de curso no válido.' }, 400);

  const existing = await getCourseRow(c, id);
  if (!existing) return c.json({ message: 'Curso no encontrado.' }, 404);

  // La eliminación requiere sesión: un super administrador puede eliminar
  // cualquier curso, pero un instructor solo los que creó.
  const denied = ensureCourseAccess(c, existing);
  if (denied) return denied;

  await run(
    c,
    'UPDATE cursos SET eliminado_en = CURRENT_TIMESTAMP WHERE id = ?',
    id,
  );

  return c.json({ success: true, message: 'Curso eliminado.' });
});

// ============================================================
// Contenido del curso
// ============================================================

cursos.get('/cursos/:cursoId/contenido', async (c) => {
  const courseId = c.req.param('cursoId');
  if (!parseId(courseId)) {
    return c.json({ message: 'ID de curso no válido.' }, 400);
  }

  const content = await buildCourseContent(c, courseId);
  if (!content) return c.json({ message: 'Curso no encontrado.' }, 404);

  return c.json(content);
});

cursos.post('/cursos/:cursoId/contenido', async (c) => {
  const courseId = c.req.param('cursoId');
  if (!parseId(courseId)) {
    return c.json({ message: 'ID de curso no válido.' }, 400);
  }

  const course = await first<{ id: number }>(
    c,
    'SELECT id FROM cursos WHERE id = ? AND eliminado_en IS NULL LIMIT 1',
    courseId,
  );
  if (!course) return c.json({ message: 'Curso no encontrado.' }, 404);

  const body = await readJson(c);
  const objectives = asArray(body.objetivos ?? body.objectives);
  const sections = asArray(body.secciones ?? body.sections);

  const statements: D1PreparedStatement[] = [
    c.env.DB.prepare('DELETE FROM objetivos_curso WHERE curso_id = ?').bind(courseId),
  ];

  objectives.forEach((raw, index) => {
    const objective = asRecord(raw);
    const descripcion =
      typeof raw === 'string'
        ? raw
        : pickString(objective, 'descripcion', 'description');
    if (!descripcion) return;

    statements.push(
      c.env.DB.prepare(
        'INSERT INTO objetivos_curso (curso_id, descripcion, orden) VALUES (?, ?, ?)',
      ).bind(
        courseId,
        descripcion,
        pickNumberValue(objective, 'orden', 'order') ?? index,
      ),
    );
  });

  sections.forEach((raw, index) => {
    const section = asRecord(raw);
    statements.push(
      c.env.DB.prepare(
        `INSERT INTO secciones
          (curso_id, titulo, descripcion, duracion, orden, porcentaje)
         VALUES (?, ?, ?, ?, ?, ?)`,
      ).bind(
        courseId,
        pickString(section, 'titulo', 'title') ?? `Sección ${index + 1}`,
        pickString(section, 'descripcion', 'description') ?? null,
        pickString(section, 'duracion', 'duration') ?? null,
        pickNumberValue(section, 'orden', 'order') ?? index,
        leerPorcentaje(section),
      ),
    );
  });

  await batch(c, statements);

  const content = await buildCourseContent(c, courseId);
  return c.json(content, 201);
});

/**
 * Reemplaza los objetivos y sincroniza las secciones de un curso.
 * Las secciones que llegan con un id existente se actualizan (conservando
 * sus lecciones); las que no lo tienen se crean y las ausentes se eliminan.
 */
cursos.put('/cursos/:cursoId/contenido', async (c) => {
  const courseId = c.req.param('cursoId');
  const parsedCourseId = parseId(courseId);
  if (!parsedCourseId) {
    return c.json({ message: 'ID de curso no válido.' }, 400);
  }

  const course = await getCourseRow(c, parsedCourseId);
  if (!course) return c.json({ message: 'Curso no encontrado.' }, 404);

  const denied = ensureCourseAccess(c, course);
  if (denied) return denied;

  const body = await readJson(c);
  const objectives = asArray(body.objetivos ?? body.objectives);
  const sections = asArray(body.secciones ?? body.sections);

  const existingSectionRows = await all<{
    id: number;
    descripcion: string | null;
    porcentaje: number;
  }>(
    c,
    `SELECT id, descripcion, porcentaje FROM secciones
     WHERE curso_id = ? AND eliminado_en IS NULL`,
    parsedCourseId,
  );
  const existingIds = new Set(existingSectionRows.map((row) => String(row.id)));
  const existingDescriptions = new Map(
    existingSectionRows.map((row) => [String(row.id), row.descripcion]),
  );
  const existingPercentages = new Map(
    existingSectionRows.map((row) => [String(row.id), Number(row.porcentaje ?? 0)]),
  );
  const keptIds = new Set<string>();

  const statements: D1PreparedStatement[] = [
    c.env.DB.prepare('DELETE FROM objetivos_curso WHERE curso_id = ?').bind(
      parsedCourseId,
    ),
  ];

  objectives.forEach((raw, index) => {
    const objective = asRecord(raw);
    const descripcion =
      typeof raw === 'string'
        ? raw
        : pickString(objective, 'descripcion', 'description');
    if (!descripcion) return;

    statements.push(
      c.env.DB.prepare(
        'INSERT INTO objetivos_curso (curso_id, descripcion, orden) VALUES (?, ?, ?)',
      ).bind(
        parsedCourseId,
        descripcion,
        pickNumberValue(objective, 'orden', 'order') ?? index,
      ),
    );
  });

  sections.forEach((raw, index) => {
    const section = asRecord(raw);
    const titulo =
      pickString(section, 'titulo', 'title') ?? `Sección ${index + 1}`;
    const duracion = pickString(section, 'duracion', 'duration') ?? null;
    const orden = pickNumberValue(section, 'orden', 'order') ?? index;

    const rawId = section.id ?? section.seccionId ?? section.seccion_id;
    const sectionId =
      rawId === undefined || rawId === null || rawId === ''
        ? null
        : Number.parseInt(String(rawId), 10);

    if (
      sectionId &&
      Number.isFinite(sectionId) &&
      existingIds.has(String(sectionId))
    ) {
      // El formulario de edición no expone la descripción de la sección, así
      // que se conserva la actual cuando no llega en el cuerpo.
      const descripcion =
        pickString(section, 'descripcion', 'description') ??
        existingDescriptions.get(String(sectionId)) ??
        null;
      const porcentaje = leerPorcentaje(
        section,
        existingPercentages.get(String(sectionId)) ?? 0,
      );

      keptIds.add(String(sectionId));
      statements.push(
        c.env.DB.prepare(
          `UPDATE secciones
           SET titulo = ?, descripcion = ?, duracion = ?, orden = ?, porcentaje = ?
           WHERE id = ? AND curso_id = ?`,
        ).bind(
          titulo,
          descripcion,
          duracion,
          orden,
          porcentaje,
          sectionId,
          parsedCourseId,
        ),
      );
      return;
    }

    const descripcion =
      pickString(section, 'descripcion', 'description') ?? null;

    statements.push(
      c.env.DB.prepare(
        `INSERT INTO secciones
          (curso_id, titulo, descripcion, duracion, orden, porcentaje)
         VALUES (?, ?, ?, ?, ?, ?)`,
      ).bind(
        parsedCourseId,
        titulo,
        descripcion,
        duracion,
        orden,
        leerPorcentaje(section),
      ),
    );
  });

  existingIds.forEach((existingId) => {
    if (keptIds.has(existingId)) return;
    statements.push(
      c.env.DB.prepare(
        `UPDATE secciones
         SET eliminado_en = CURRENT_TIMESTAMP
         WHERE id = ? AND curso_id = ?`,
      ).bind(existingId, parsedCourseId),
    );
  });

  await batch(c, statements);

  // Las secciones eliminadas o sus cambios de peso afectan el progreso
  // ponderado de las inscripciones existentes.
  await recalcularProgresoCurso(c, parsedCourseId);

  const content = await buildCourseContent(c, courseId);
  return c.json(content);
});

/**
 * Guarda la ponderación completa de un curso.
 *
 * Las secciones activas deben sumar 100%. Cada sección con lecciones debe
 * recibir el porcentaje de todas sus lecciones activas y estas deben sumar
 * 100% dentro de la sección. Una sección sin lecciones solo puede tener 0%.
 */
cursos.put('/cursos/:cursoId/ponderacion', async (c) => {
  const parsedCourseId = parseId(c.req.param('cursoId'));
  if (!parsedCourseId) {
    return c.json({ message: 'ID de curso no válido.' }, 400);
  }

  const course = await getCourseRow(c, parsedCourseId);
  if (!course) return c.json({ message: 'Curso no encontrado.' }, 404);

  const denied = ensureCourseAccess(c, course);
  if (denied) return denied;

  const body = await readJson(c);
  const sectionPayload = asArray(
    body.secciones ?? body.sections ?? body.ponderacion,
  );
  if (sectionPayload.length === 0) {
    return c.json(
      { message: 'Agrega al menos una sección con su porcentaje.' },
      400,
    );
  }

  const [sectionRows, lessonRows] = await Promise.all([
    all<{ id: number }>(
      c,
      `SELECT id FROM secciones
       WHERE curso_id = ? AND eliminado_en IS NULL`,
      parsedCourseId,
    ),
    all<{ id: number; seccion_id: number }>(
      c,
      `SELECT l.id, l.seccion_id
       FROM lecciones l
       INNER JOIN secciones s ON s.id = l.seccion_id
       WHERE s.curso_id = ?
         AND s.eliminado_en IS NULL
         AND l.eliminado_en IS NULL`,
      parsedCourseId,
    ),
  ]);

  const sectionIds = new Set(sectionRows.map((row) => String(row.id)));
  const lessonsBySection = new Map<string, Set<string>>();
  lessonRows.forEach((row) => {
    const sectionId = String(row.seccion_id);
    const items = lessonsBySection.get(sectionId) ?? new Set<string>();
    items.add(String(row.id));
    lessonsBySection.set(sectionId, items);
  });

  const parsedSections = new Map<
    string,
    { porcentaje: number; lecciones: Map<string, number> }
  >();

  for (const raw of sectionPayload) {
    const section = asRecord(raw);
    const sectionId = toId(
      section.id ?? section.seccionId ?? section.seccion_id,
    );

    if (!sectionId || !sectionIds.has(sectionId)) {
      return c.json(
        { message: 'Una de las secciones no pertenece a este curso.' },
        400,
      );
    }
    if (parsedSections.has(sectionId)) {
      return c.json(
        { message: 'Hay una sección repetida en la ponderación.' },
        400,
      );
    }

    const porcentajeRaw = pickNumberValue(
      section,
      'porcentaje',
      'percentage',
      'peso',
    );
    if (porcentajeRaw === undefined || !porcentajeValido(porcentajeRaw)) {
      return c.json(
        { message: 'Cada sección debe tener un porcentaje entre 0 y 100.' },
        400,
      );
    }

    const lessons = new Map<string, number>();
    for (const lessonRaw of asArray(section.lecciones ?? section.lessons)) {
      const lesson = asRecord(lessonRaw);
      const lessonId = toId(
        lesson.id ?? lesson.leccionId ?? lesson.leccion_id,
      );
      const lessonPercentage = pickNumberValue(
        lesson,
        'porcentaje',
        'percentage',
        'peso',
      );

      if (
        !lessonId ||
        !lessonsBySection.get(sectionId)?.has(lessonId)
      ) {
        return c.json(
          { message: 'Una de las lecciones no pertenece a su sección.' },
          400,
        );
      }
      if (lessonPercentage === undefined || !porcentajeValido(lessonPercentage)) {
        return c.json(
          { message: 'Cada lección debe tener un porcentaje entre 0 y 100.' },
          400,
        );
      }
      if (lessons.has(lessonId)) {
        return c.json(
          { message: 'Hay una lección repetida en la ponderación.' },
          400,
        );
      }

      lessons.set(lessonId, normalizarPorcentaje(lessonPercentage));
    }

    parsedSections.set(sectionId, {
      porcentaje: normalizarPorcentaje(porcentajeRaw),
      lecciones: lessons,
    });
  }

  for (const sectionId of sectionIds) {
    if (!parsedSections.has(sectionId)) {
      return c.json(
        {
          message:
            'La ponderación debe incluir todas las secciones activas del curso.',
        },
        400,
      );
    }
  }

  const sectionPercentages = Array.from(parsedSections.values()).map(
    (section) => section.porcentaje,
  );
  if (!sumaCercaDeCien(sectionPercentages)) {
    const total = sectionPercentages.reduce((sum, value) => sum + value, 0);
    return c.json(
      {
        message: `Los porcentajes de las secciones deben sumar 100%. Actualmente suman ${normalizarPorcentaje(total)}%.`,
      },
      400,
    );
  }

  for (const [sectionId, section] of parsedSections) {
    const lessonIds = lessonsBySection.get(sectionId) ?? new Set<string>();

    if (lessonIds.size === 0) {
      if (section.porcentaje > 0) {
        return c.json(
          {
            message:
              'Una sección sin lecciones no puede tener porcentaje. Agrega al menos una lección o asígnale 0%.',
          },
          400,
        );
      }
      continue;
    }

    if (section.lecciones.size !== lessonIds.size) {
      return c.json(
        {
          message:
            'Asigna el porcentaje de todas las lecciones activas de cada sección.',
        },
        400,
      );
    }

    const lessonPercentages = Array.from(section.lecciones.entries())
      .filter(([lessonId]) => lessonIds.has(lessonId))
      .map(([, porcentaje]) => porcentaje);
    if (!sumaCercaDeCien(lessonPercentages)) {
      const total = lessonPercentages.reduce((sum, value) => sum + value, 0);
      return c.json(
        {
          message: `Las lecciones de una sección deben sumar 100%. Actualmente suman ${normalizarPorcentaje(total)}%.`,
        },
        400,
      );
    }
  }

  const statements: D1PreparedStatement[] = [];
  for (const [sectionId, section] of parsedSections) {
    statements.push(
      c.env.DB.prepare(
        'UPDATE secciones SET porcentaje = ? WHERE id = ? AND curso_id = ?',
      ).bind(section.porcentaje, sectionId, parsedCourseId),
    );

    for (const [lessonId, porcentaje] of section.lecciones) {
      statements.push(
        c.env.DB.prepare(
          'UPDATE lecciones SET porcentaje = ? WHERE id = ? AND seccion_id = ?',
        ).bind(porcentaje, lessonId, sectionId),
      );
    }
  }

  await batch(c, statements);
  await recalcularProgresoCurso(c, parsedCourseId);

  const content = await buildCourseContent(c, toId(parsedCourseId));
  return c.json(content);
});

cursos.post('/cursos/:cursoId/secciones', async (c) => {
  const courseId = c.req.param('cursoId');
  if (!parseId(courseId)) {
    return c.json({ message: 'ID de curso no válido.' }, 400);
  }

  const course = await first<{ id: number }>(
    c,
    'SELECT id FROM cursos WHERE id = ? AND eliminado_en IS NULL LIMIT 1',
    courseId,
  );
  if (!course) return c.json({ message: 'Curso no encontrado.' }, 404);

  const body = await readJson(c);
  const titulo = pickString(body, 'titulo', 'title');
  if (!titulo) {
    return c.json({ message: 'El título de la sección es obligatorio.' }, 400);
  }

  const count = await first<{ total: number }>(
    c,
    `SELECT COUNT(*) AS total FROM secciones
     WHERE curso_id = ? AND eliminado_en IS NULL`,
    courseId,
  );

  const porcentaje = leerPorcentaje(body);
  const result = await run(
    c,
    `INSERT INTO secciones
      (curso_id, titulo, descripcion, duracion, orden, porcentaje)
     VALUES (?, ?, ?, ?, ?, ?)`,
    courseId,
    titulo,
    pickString(body, 'descripcion', 'description') ?? null,
    pickString(body, 'duracion', 'duration') ?? null,
    pickNumberValue(body, 'orden', 'order') ?? count?.total ?? 0,
    porcentaje,
  );

  return c.json(
    mapContentSection(
      {
        id: result.meta.last_row_id,
        curso_id: courseId,
        titulo,
        descripcion: pickString(body, 'descripcion', 'description') ?? null,
        duracion: pickString(body, 'duracion', 'duration') ?? null,
        orden: pickNumberValue(body, 'orden', 'order') ?? count?.total ?? 0,
        porcentaje,
      },
      [],
    ),
    201,
  );
});

cursos.delete('/secciones/:seccionId', async (c) => {
  const sectionId = parseId(c.req.param('seccionId'));
  if (!sectionId) return c.json({ message: 'ID de sección no válido.' }, 400);

  const section = await first<{ id: number; curso_id: number }>(
    c,
    `SELECT id, curso_id FROM secciones
     WHERE id = ? AND eliminado_en IS NULL LIMIT 1`,
    sectionId,
  );
  if (!section) return c.json({ message: 'Sección no encontrada.' }, 404);

  await batch(c, [
    c.env.DB.prepare(
      `UPDATE contenido_lecciones
       SET eliminado_en = CURRENT_TIMESTAMP
       WHERE leccion_id IN (
         SELECT id FROM lecciones WHERE seccion_id = ?
       )`,
    ).bind(sectionId),
    c.env.DB.prepare(
      `UPDATE lecciones
       SET eliminado_en = CURRENT_TIMESTAMP
       WHERE seccion_id = ? AND eliminado_en IS NULL`,
    ).bind(sectionId),
    c.env.DB.prepare(
      'UPDATE secciones SET eliminado_en = CURRENT_TIMESTAMP WHERE id = ?',
    ).bind(sectionId),
  ]);

  await recalcularProgresoCurso(c, section.curso_id);

  return c.json({ success: true, message: 'Sección eliminada.' });
});

cursos.post('/secciones/:seccionId/lecciones', async (c) => {
  const sectionId = parseId(c.req.param('seccionId'));
  if (!sectionId) return c.json({ message: 'ID de sección no válido.' }, 400);

  const section = await first<{ id: number; curso_id: number }>(
    c,
    'SELECT id, curso_id FROM secciones WHERE id = ? AND eliminado_en IS NULL LIMIT 1',
    sectionId,
  );
  if (!section) return c.json({ message: 'Sección no encontrada.' }, 404);

  const body = await readJson(c);
  const titulo = pickString(body, 'titulo', 'title');
  if (!titulo) {
    return c.json({ message: 'El título de la lección es obligatorio.' }, 400);
  }

  const count = await first<{ total: number }>(
    c,
    'SELECT COUNT(*) AS total FROM lecciones WHERE seccion_id = ? AND eliminado_en IS NULL',
    sectionId,
  );

  const esPreview = pickBooleanValue(body, 'esPreview', 'es_preview', 'isPreview');
  const orden = pickNumberValue(body, 'orden', 'order') ?? count?.total ?? 0;
  const porcentaje = leerPorcentaje(body);

  const result = await run(
    c,
    `INSERT INTO lecciones
      (seccion_id, titulo, descripcion, orden, es_preview, porcentaje)
     VALUES (?, ?, ?, ?, ?, ?)`,
    sectionId,
    titulo,
    pickString(body, 'descripcion', 'description') ?? null,
    orden,
    esPreview ? 1 : 0,
    porcentaje,
  );

  await recalcularProgresoCurso(c, section.curso_id);

  return c.json(
    mapLesson(
      {
        id: result.meta.last_row_id,
        seccion_id: sectionId,
        titulo,
        descripcion: pickString(body, 'descripcion', 'description') ?? null,
        orden,
        es_preview: esPreview ? 1 : 0,
        porcentaje,
      },
      [],
    ),
    201,
  );
});

cursos.delete('/lecciones/:leccionId', async (c) => {
  const lessonId = parseId(c.req.param('leccionId'));
  if (!lessonId) return c.json({ message: 'ID de lección no válido.' }, 400);

  const lesson = await first<{ id: number; curso_id: number }>(
    c,
    `SELECT l.id, s.curso_id
     FROM lecciones l
     INNER JOIN secciones s ON s.id = l.seccion_id
     WHERE l.id = ? AND l.eliminado_en IS NULL
     LIMIT 1`,
    lessonId,
  );
  if (!lesson) return c.json({ message: 'Lección no encontrada.' }, 404);

  await batch(c, [
    c.env.DB.prepare(
      `UPDATE contenido_lecciones
       SET eliminado_en = CURRENT_TIMESTAMP
       WHERE leccion_id = ? AND eliminado_en IS NULL`,
    ).bind(lessonId),
    c.env.DB.prepare(
      'UPDATE lecciones SET eliminado_en = CURRENT_TIMESTAMP WHERE id = ?',
    ).bind(lessonId),
  ]);

  await recalcularProgresoCurso(c, lesson.curso_id);

  return c.json({ success: true, message: 'Lección eliminada.' });
});

cursos.post('/lecciones/:leccionId/contenidos', async (c) => {
  const lessonId = parseId(c.req.param('leccionId'));
  if (!lessonId) return c.json({ message: 'ID de lección no válido.' }, 400);

  const lesson = await first<{ id: number }>(
    c,
    'SELECT id FROM lecciones WHERE id = ? AND eliminado_en IS NULL LIMIT 1',
    lessonId,
  );
  if (!lesson) return c.json({ message: 'Lección no encontrada.' }, 404);

  const body = await readJson(c);
  const tipo = pickString(body, 'tipo', 'type') ?? 'file';
  if (!validContentTypes.has(tipo)) {
    return c.json({ message: 'Tipo de contenido no válido.' }, 400);
  }

  const titulo = pickString(body, 'titulo', 'title');
  const url = pickString(body, 'url');
  const contenido = pickString(body, 'contenido', 'content');

  if (!titulo) {
    return c.json({ message: 'El título del contenido es obligatorio.' }, 400);
  }
  if (tipo === 'text' && !contenido) {
    return c.json({ message: 'El contenido de texto es obligatorio.' }, 400);
  }
  if (tipo !== 'text' && !url) {
    return c.json({ message: 'La URL del archivo es obligatoria.' }, 400);
  }

  const count = await first<{ total: number }>(
    c,
    `SELECT COUNT(*) AS total FROM contenido_lecciones
     WHERE leccion_id = ? AND eliminado_en IS NULL`,
    lessonId,
  );

  const orden = pickNumberValue(body, 'orden', 'order') ?? count?.total ?? 0;
  const descargable =
    pickBooleanValue(body, 'descargable', 'allowDownload', 'allow_download') ??
    true;
  const result = await run(
    c,
    `INSERT INTO contenido_lecciones
      (leccion_id, tipo, titulo, url, contenido, duracion, tamano_archivo, descargable, orden)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    lessonId,
    tipo,
    titulo,
    url ?? null,
    contenido ?? null,
    pickString(body, 'duracion', 'duration') ?? null,
    pickString(body, 'tamanoArchivo', 'tamano_archivo', 'fileSize') ?? null,
    descargable ? 1 : 0,
    orden,
  );

  return c.json(
    mapContentItem({
      id: result.meta.last_row_id,
      leccion_id: lessonId,
      tipo,
      titulo,
      url,
      contenido,
      duracion: pickString(body, 'duracion', 'duration') ?? null,
      tamano_archivo:
        pickString(body, 'tamanoArchivo', 'tamano_archivo', 'fileSize') ?? null,
      descargable: descargable ? 1 : 0,
      orden,
    }),
    201,
  );
});

/**
 * Actualiza un contenido existente (título, URL, texto libre, tamaño,
 * permiso de descarga y orden). Solo modifica los campos enviados.
 */
cursos.patch('/contenidos/:contenidoId', async (c) => {
  const contentId = parseId(c.req.param('contenidoId'));
  if (!contentId) return c.json({ message: 'ID de contenido no válido.' }, 400);

  const current = await first<DbRow>(
    c,
    'SELECT * FROM contenido_lecciones WHERE id = ? AND eliminado_en IS NULL LIMIT 1',
    contentId,
  );
  if (!current) return c.json({ message: 'Contenido no encontrado.' }, 404);

  const body = await readJson(c);
  const sets: string[] = [];
  const params: unknown[] = [];

  const titulo = pickString(body, 'titulo', 'title');
  if (titulo !== undefined) {
    sets.push('titulo = ?');
    params.push(titulo);
  }

  const url = pickString(body, 'url');
  if (url !== undefined) {
    sets.push('url = ?');
    params.push(url);
  }

  const contenido = pickString(body, 'contenido', 'content');
  if (contenido !== undefined) {
    sets.push('contenido = ?');
    params.push(contenido);
  }

  const duracion = pickString(body, 'duracion', 'duration');
  if (duracion !== undefined) {
    sets.push('duracion = ?');
    params.push(duracion);
  }

  const tamanoArchivo = pickString(
    body,
    'tamanoArchivo',
    'tamano_archivo',
    'fileSize',
  );
  if (tamanoArchivo !== undefined) {
    sets.push('tamano_archivo = ?');
    params.push(tamanoArchivo);
  }

  const descargable = pickBooleanValue(
    body,
    'descargable',
    'allowDownload',
    'allow_download',
  );
  if (descargable !== undefined) {
    sets.push('descargable = ?');
    params.push(descargable ? 1 : 0);
  }

  const orden = pickNumberValue(body, 'orden', 'order');
  if (orden !== undefined) {
    sets.push('orden = ?');
    params.push(orden);
  }

  if (sets.length === 0) {
    return c.json({ message: 'No hay cambios para aplicar.' }, 400);
  }

  await run(
    c,
    `UPDATE contenido_lecciones
        SET ${sets.join(', ')}, fecha_actualizacion = CURRENT_TIMESTAMP
      WHERE id = ?`,
    ...params,
    contentId,
  );

  const updated = await first<DbRow>(
    c,
    'SELECT * FROM contenido_lecciones WHERE id = ? LIMIT 1',
    contentId,
  );

  return c.json(mapContentItem(updated ?? current));
});

/**
 * Guarda el orden de los contenidos de una lección.
 * Recibe `contenidoIds` en el orden deseado (primero a último).
 */
cursos.put('/lecciones/:leccionId/contenidos/orden', async (c) => {
  const lessonId = parseId(c.req.param('leccionId'));
  if (!lessonId) return c.json({ message: 'ID de lección no válido.' }, 400);

  const lesson = await first<{ id: number }>(
    c,
    'SELECT id FROM lecciones WHERE id = ? AND eliminado_en IS NULL LIMIT 1',
    lessonId,
  );
  if (!lesson) return c.json({ message: 'Lección no encontrada.' }, 404);

  const body = await readJson(c);
  const raw =
    body.contenidoIds ?? body.contentIds ?? body.contenidos ?? body.ids;
  if (!Array.isArray(raw)) {
    return c.json(
      { message: 'Envía la lista de contenidos en el orden deseado.' },
      400,
    );
  }

  const ids = Array.from(
    new Set(
      raw
        .map((item) => parseId(String(item)))
        .filter((id): id is number => id !== null),
    ),
  );
  if (ids.length === 0) {
    return c.json({ message: 'La lista de contenidos está vacía.' }, 400);
  }

  const rows = await all<{ id: number }>(
    c,
    `SELECT id FROM contenido_lecciones
      WHERE leccion_id = ? AND eliminado_en IS NULL`,
    lessonId,
  );
  const existentes = rows.map((row) => Number(row.id));
  const existentesSet = new Set(existentes);

  if (ids.some((id) => !existentesSet.has(id))) {
    return c.json(
      { message: 'El orden incluye contenidos que no pertenecen a la lección.' },
      400,
    );
  }

  // Los contenidos que no vengan en la lista se mantienen al final.
  const ordenFinal = [
    ...ids,
    ...existentes.filter((id) => !ids.includes(id)),
  ];

  await batch(
    c,
    ordenFinal.map((id, index) =>
      c.env.DB.prepare(
        `UPDATE contenido_lecciones
            SET orden = ?, fecha_actualizacion = CURRENT_TIMESTAMP
          WHERE id = ? AND leccion_id = ?`,
      ).bind(index, id, lessonId),
    ),
  );

  return c.json({ success: true, message: 'Orden actualizado.' });
});

cursos.delete('/contenidos/:contenidoId', async (c) => {
  const contentId = parseId(c.req.param('contenidoId'));
  if (!contentId) return c.json({ message: 'ID de contenido no válido.' }, 400);

  const content = await first<{ id: number }>(
    c,
    'SELECT id FROM contenido_lecciones WHERE id = ? AND eliminado_en IS NULL LIMIT 1',
    contentId,
  );
  if (!content) return c.json({ message: 'Contenido no encontrado.' }, 404);

  await run(
    c,
    'UPDATE contenido_lecciones SET eliminado_en = CURRENT_TIMESTAMP WHERE id = ?',
    contentId,
  );

  return c.json({ success: true, message: 'Contenido eliminado.' });
});

export default cursos;
