import { Hono } from 'hono';
import type { Context } from 'hono';
import type { AppEnv, DbRow, UserRole } from '../types';
import { all, first, run } from '../lib/db';
import {
  mapInscripcion,
  mapPago,
  mapResena,
  mapSavedCourse,
  mapUser,
} from '../lib/mappers';
import { hashPassword } from '../lib/password';
import {
  isValidEmail,
  parseId,
  parsePagination,
  pickBooleanValue,
  pickNumberValue,
  pickString,
  readJson,
  toId,
  toTrimmedString,
} from '../lib/http';
import { RESENA_SELECT, USER_SELECT } from '../lib/queries';

const usuarios = new Hono<AppEnv>();

const validRoles: UserRole[] = ['super_admin', 'instructor', 'student'];
const validEstados = new Set(['activo', 'inactivo', 'suspendido']);
const validEnrollmentEstados = new Set(['activa', 'completada', 'cancelada']);

const findUser = async (
  c: Context<AppEnv>,
  id: string | number,
): Promise<DbRow | null> =>
  first<DbRow>(c, `${USER_SELECT} WHERE u.id = ? LIMIT 1`, id);

const ensureProfile = async (
  c: Context<AppEnv>,
  userId: string | number,
  role: UserRole,
  bio?: string | null,
): Promise<void> => {
  if (role === 'instructor') {
    await run(
      c,
      'INSERT OR IGNORE INTO instructores (usuario_id, biografia) VALUES (?, ?)',
      userId,
      bio ?? null,
    );
    return;
  }

  if (role === 'student') {
    await run(
      c,
      'INSERT OR IGNORE INTO alumnos (usuario_id) VALUES (?)',
      userId,
    );
  }
};

const profileFields: Array<{ column: string; keys: string[] }> = [
  { column: 'titulo_academico', keys: ['academicTitle', 'titulo_academico'] },
  { column: 'especializacion', keys: ['specialization', 'especializacion'] },
  { column: 'institucion', keys: ['institution', 'institucion'] },
  { column: 'grado', keys: ['degree', 'grado'] },
  { column: 'experiencia', keys: ['experience', 'experiencia'] },
  { column: 'biografia', keys: ['bio', 'biografia'] },
  { column: 'linkedin', keys: ['linkedin'] },
  { column: 'sitio_web', keys: ['website', 'sitio_web'] },
  { column: 'ubicacion', keys: ['location', 'ubicacion'] },
];

const updateInstructorProfile = async (
  c: Context<AppEnv>,
  userId: string | number,
  body: Record<string, unknown>,
): Promise<void> => {
  const sets: string[] = [];
  const params: unknown[] = [];

  profileFields.forEach(({ column, keys }) => {
    const value = pickString(body, ...keys);
    if (value !== undefined) {
      sets.push(`${column} = ?`);
      params.push(value);
    }
  });

  const idiomas = pickString(body, 'languages', 'idiomas');
  if (idiomas !== undefined) {
    sets.push('idiomas = ?');
    params.push(idiomas);
  }

  const certificaciones = pickString(body, 'certifications', 'certificaciones');
  if (certificaciones !== undefined) {
    sets.push('certificaciones = ?');
    params.push(certificaciones);
  }

  const telefono = pickString(body, 'phone', 'telefono');
  if (telefono !== undefined) {
    sets.push('telefono = ?');
    params.push(telefono);
  }

  const exists = await first<{ usuario_id: number }>(
    c,
    'SELECT usuario_id FROM instructores WHERE usuario_id = ? LIMIT 1',
    userId,
  );

  if (!exists && sets.length === 0) return;

  if (exists) {
    if (sets.length === 0) return;
    await run(
      c,
      `UPDATE instructores SET ${sets.join(', ')} WHERE usuario_id = ?`,
      ...params,
      userId,
    );
    return;
  }

  const columns = sets.map((set) => set.replace(' = ?', ''));
  await run(
    c,
    `INSERT INTO instructores (usuario_id${columns.length ? `, ${columns.join(', ')}` : ''})
     VALUES (?${columns.length ? `, ${columns.map(() => '?').join(', ')}` : ''})`,
    userId,
    ...params,
  );
};

const updateUserFromBody = async (
  c: Context<AppEnv>,
  id: number,
  existing: DbRow,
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

  assignText('nombres', 'nombres', 'firstName', 'nombre');
  assignText('apellidos', 'apellidos', 'lastName');
  assignText('telefono', 'telefono', 'phone');
  assignText('avatar_url', 'avatar', 'avatar_url');

  const email = pickString(body, 'email');
  if (email) {
    if (!isValidEmail(email)) {
      return c.json({ message: 'El correo electrónico no es válido.' }, 400);
    }
    const duplicate = await first<{ id: number }>(
      c,
      'SELECT id FROM usuarios WHERE email = ? COLLATE NOCASE AND id <> ? LIMIT 1',
      email,
      id,
    );
    if (duplicate) {
      return c.json({ message: 'Ya existe otra cuenta con ese correo.' }, 409);
    }
    sets.push('email = ?');
    params.push(email.toLowerCase());
  }

  const password = pickString(body, 'password', 'contrasena');
  if (password) {
    if (password.length < 6) {
      return c.json(
        { message: 'La contraseña debe tener al menos 6 caracteres.' },
        400,
      );
    }
    sets.push('password_hash = ?');
    params.push(await hashPassword(password));
  }

  const role = pickString(body, 'role', 'rol');
  if (role) {
    if (!validRoles.includes(role as UserRole)) {
      return c.json({ message: 'Rol de usuario no válido.' }, 400);
    }
    sets.push('rol = ?');
    params.push(role);
  }

  const estado = pickString(body, 'estado', 'status');
  if (estado) {
    if (!validEstados.has(estado)) {
      return c.json({ message: 'Estado de usuario no válido.' }, 400);
    }
    sets.push('estado = ?');
    params.push(estado);
  }

  const isActive = pickBooleanValue(body, 'isActive', 'activo');
  if (isActive !== undefined) {
    sets.push('estado = ?');
    params.push(isActive ? 'activo' : 'inactivo');
  }

  if (sets.length > 0) {
    await run(
      c,
      `UPDATE usuarios SET ${sets.join(', ')} WHERE id = ?`,
      ...params,
      id,
    );
  }

  const finalRole =
    (role as UserRole | undefined) ??
    (toTrimmedString(existing.rol, 'student') as UserRole);
  await ensureProfile(
    c,
    id,
    finalRole,
    pickString(body, 'bio', 'biografia') ?? null,
  );

  if (finalRole === 'instructor') {
    await updateInstructorProfile(c, id, body);
  }

  const row = await findUser(c, id);
  if (!row) return c.json({ message: 'Usuario no encontrado.' }, 404);

  return c.json(mapUser(row));
};

// ============================================================
// Usuarios
// ============================================================

usuarios.get('/usuarios', async (c) => {
  const query = c.req.query();
  const { limit, offset } = parsePagination(query);
  const conditions: string[] = ['u.eliminado_en IS NULL'];
  const params: unknown[] = [];

  const rol = query.role ?? query.rol;
  if (rol) {
    conditions.push('u.rol = ?');
    params.push(rol);
  }

  const estado = query.estado ?? query.status;
  if (estado) {
    conditions.push('u.estado = ?');
    params.push(estado);
  }

  const search = query.search ?? query.q;
  if (search) {
    conditions.push(
      `(u.email LIKE ? OR u.nombres LIKE ? OR u.apellidos LIKE ?)`,
    );
    params.push(`%${search}%`, `%${search}%`, `%${search}%`);
  }

  const rows = await all<DbRow>(
    c,
    `${USER_SELECT}
     WHERE ${conditions.join(' AND ')}
     ORDER BY u.fecha_registro DESC, u.id DESC
     LIMIT ? OFFSET ?`,
    ...params,
    limit,
    offset,
  );

  return c.json(rows.map(mapUser));
});

usuarios.get('/usuarios/:id', async (c) => {
  const id = parseId(c.req.param('id'));
  if (!id) return c.json({ message: 'ID de usuario no válido.' }, 400);

  const row = await findUser(c, id);
  if (!row) return c.json({ message: 'Usuario no encontrado.' }, 404);

  return c.json(mapUser(row));
});

usuarios.post('/usuarios', async (c) => {
  const body = await readJson(c);

  const email = toTrimmedString(pickString(body, 'email')).toLowerCase();
  const password = toTrimmedString(pickString(body, 'password', 'contrasena'));
  const nombres = toTrimmedString(
    pickString(body, 'nombres', 'firstName', 'nombre'),
  );
  const apellidos = toTrimmedString(
    pickString(body, 'apellidos', 'lastName'),
  );
  const roleRaw = toTrimmedString(pickString(body, 'role', 'rol'), 'student') as UserRole;
  const role = validRoles.includes(roleRaw) ? roleRaw : 'student';
  const estadoRaw = pickString(body, 'estado', 'status') ?? 'activo';
  const estado = validEstados.has(estadoRaw) ? estadoRaw : 'activo';

  if (!email || !isValidEmail(email)) {
    return c.json({ message: 'El correo electrónico no es válido.' }, 400);
  }
  if (password.length < 6) {
    return c.json({ message: 'La contraseña debe tener al menos 6 caracteres.' }, 400);
  }
  if (!nombres || !apellidos) {
    return c.json({ message: 'El nombre y los apellidos son obligatorios.' }, 400);
  }

  const duplicate = await first<{ id: number }>(
    c,
    'SELECT id FROM usuarios WHERE email = ? COLLATE NOCASE LIMIT 1',
    email,
  );
  if (duplicate) {
    return c.json({ message: 'Ya existe una cuenta con ese correo electrónico.' }, 409);
  }

  const passwordHash = await hashPassword(password);
  const result = await run(
    c,
    `INSERT INTO usuarios
      (email, password_hash, email_verificado, nombres, apellidos, telefono,
       avatar_url, rol, estado)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    email,
    passwordHash,
    pickBooleanValue(body, 'emailVerified', 'email_verificado') ? 1 : 0,
    nombres,
    apellidos,
    pickString(body, 'telefono', 'phone') ?? null,
    pickString(body, 'avatar', 'avatar_url') ?? null,
    role,
    estado,
  );

  const userId = toId(result.meta.last_row_id);
  await ensureProfile(
    c,
    userId,
    role,
    pickString(body, 'bio', 'biografia') ?? null,
  );

  if (role === 'instructor') {
    await updateInstructorProfile(c, userId, body);
  }

  const row = await findUser(c, userId);
  if (!row) return c.json({ message: 'No se pudo crear el usuario.' }, 500);

  return c.json(mapUser(row), 201);
});

usuarios.put('/usuarios/:id', async (c) => {
  const id = parseId(c.req.param('id'));
  if (!id) return c.json({ message: 'ID de usuario no válido.' }, 400);

  const existing = await findUser(c, id);
  if (!existing) return c.json({ message: 'Usuario no encontrado.' }, 404);

  return updateUserFromBody(c, id, existing);
});

usuarios.patch('/usuarios/:id', async (c) => {
  const id = parseId(c.req.param('id'));
  if (!id) return c.json({ message: 'ID de usuario no válido.' }, 400);

  const existing = await findUser(c, id);
  if (!existing) return c.json({ message: 'Usuario no encontrado.' }, 404);

  return updateUserFromBody(c, id, existing);
});

usuarios.delete('/usuarios/:id', async (c) => {
  const id = parseId(c.req.param('id'));
  if (!id) return c.json({ message: 'ID de usuario no válido.' }, 400);

  const existing = await findUser(c, id);
  if (!existing) return c.json({ message: 'Usuario no encontrado.' }, 404);

  await run(
    c,
    `UPDATE usuarios
     SET eliminado_en = CURRENT_TIMESTAMP, estado = 'inactivo'
     WHERE id = ?`,
    id,
  );

  return c.json({ success: true, message: 'Usuario eliminado.' });
});

// ============================================================
// Cursos guardados
// ============================================================

usuarios.get('/usuarios/:usuarioId/cursos-guardados', async (c) => {
  const usuarioId = parseId(c.req.param('usuarioId'));
  if (!usuarioId) {
    return c.json({ message: 'ID de usuario no válido.' }, 400);
  }

  const rows = await all<DbRow>(
    c,
    `SELECT * FROM cursos_guardados
     WHERE usuario_id = ?
     ORDER BY fecha_guardado DESC, id DESC`,
    usuarioId,
  );

  return c.json(rows.map(mapSavedCourse));
});

usuarios.post('/usuarios/:usuarioId/cursos-guardados', async (c) => {
  const usuarioId = parseId(c.req.param('usuarioId'));
  if (!usuarioId) {
    return c.json({ message: 'ID de usuario no válido.' }, 400);
  }

  const body = await readJson(c);
  const cursoId = pickNumberValue(body, 'cursoId', 'curso_id');
  if (!cursoId) {
    return c.json({ message: 'El ID del curso es obligatorio.' }, 400);
  }

  const userRow = await first<{ id: number }>(
    c,
    'SELECT id FROM usuarios WHERE id = ? AND eliminado_en IS NULL LIMIT 1',
    usuarioId,
  );
  if (!userRow) return c.json({ message: 'Usuario no encontrado.' }, 404);

  const courseRow = await first<{ id: number }>(
    c,
    'SELECT id FROM cursos WHERE id = ? AND eliminado_en IS NULL LIMIT 1',
    cursoId,
  );
  if (!courseRow) return c.json({ message: 'Curso no encontrado.' }, 404);

  await run(
    c,
    `INSERT OR IGNORE INTO cursos_guardados (usuario_id, curso_id)
     VALUES (?, ?)`,
    usuarioId,
    cursoId,
  );

  const row = await first<DbRow>(
    c,
    `SELECT * FROM cursos_guardados
     WHERE usuario_id = ? AND curso_id = ?
     LIMIT 1`,
    usuarioId,
    cursoId,
  );
  if (!row) return c.json({ message: 'No se pudo guardar el curso.' }, 500);

  return c.json(mapSavedCourse(row), 201);
});

usuarios.delete('/usuarios/:usuarioId/cursos-guardados/:cursoId', async (c) => {
  const usuarioId = parseId(c.req.param('usuarioId'));
  const cursoId = parseId(c.req.param('cursoId'));
  if (!usuarioId || !cursoId) {
    return c.json({ message: 'IDs no válidos.' }, 400);
  }

  const existing = await first<{ id: number }>(
    c,
    `SELECT id FROM cursos_guardados
     WHERE usuario_id = ? AND curso_id = ?
     LIMIT 1`,
    usuarioId,
    cursoId,
  );
  if (!existing) {
    return c.json({ message: 'El curso no está guardado.' }, 404);
  }

  await run(
    c,
    'DELETE FROM cursos_guardados WHERE usuario_id = ? AND curso_id = ?',
    usuarioId,
    cursoId,
  );

  return c.json({ success: true, message: 'Curso eliminado de guardados.' });
});

// ============================================================
// Inscripciones
// ============================================================

usuarios.get('/inscripciones', async (c) => {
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

  const rows = await all<DbRow>(
    c,
    `SELECT * FROM inscripciones
     WHERE ${conditions.join(' AND ')}
     ORDER BY fecha_inscripcion DESC, id DESC
     LIMIT ? OFFSET ?`,
    ...params,
    limit,
    offset,
  );

  return c.json(rows.map(mapInscripcion));
});

usuarios.get('/inscripciones/:id', async (c) => {
  const id = parseId(c.req.param('id'));
  if (!id) return c.json({ message: 'ID de inscripción no válido.' }, 400);

  const row = await first<DbRow>(
    c,
    'SELECT * FROM inscripciones WHERE id = ? LIMIT 1',
    id,
  );
  if (!row) return c.json({ message: 'Inscripción no encontrada.' }, 404);

  return c.json(mapInscripcion(row));
});

usuarios.get('/usuarios/:usuarioId/inscripciones', async (c) => {
  const usuarioId = parseId(c.req.param('usuarioId'));
  if (!usuarioId) {
    return c.json({ message: 'ID de usuario no válido.' }, 400);
  }

  const query = c.req.query();
  const includeCancelled =
    query.incluirCanceladas === 'true' || query.includeCancelled === 'true';

  const rows = await all<DbRow>(
    c,
    `SELECT * FROM inscripciones
     WHERE usuario_id = ?${includeCancelled ? '' : " AND estado <> 'cancelada'"}
     ORDER BY fecha_inscripcion DESC, id DESC`,
    usuarioId,
  );

  return c.json(rows.map(mapInscripcion));
});

usuarios.post('/usuarios/:usuarioId/inscripciones', async (c) => {
  const usuarioId = parseId(c.req.param('usuarioId'));
  if (!usuarioId) {
    return c.json({ message: 'ID de usuario no válido.' }, 400);
  }

  const body = await readJson(c);
  const cursoId = pickNumberValue(body, 'cursoId', 'curso_id');
  if (!cursoId) {
    return c.json({ message: 'El ID del curso es obligatorio.' }, 400);
  }

  // Solo el propio estudiante (o un super administrador) puede inscribirse.
  const authUser = c.get('user');
  if (!authUser) {
    return c.json({ message: 'Inicia sesión para inscribirte en un curso.' }, 401);
  }
  if (authUser.role !== 'super_admin' && authUser.id !== String(usuarioId)) {
    return c.json({ message: 'Solo puedes inscribirte a ti mismo.' }, 403);
  }

  const [userRow, courseRow] = await Promise.all([
    first<{ id: number }>(
      c,
      'SELECT id FROM usuarios WHERE id = ? AND eliminado_en IS NULL LIMIT 1',
      usuarioId,
    ),
    first<{ id: number; titulo: string; precio: number }>(
      c,
      'SELECT id, titulo, precio FROM cursos WHERE id = ? AND eliminado_en IS NULL LIMIT 1',
      cursoId,
    ),
  ]);

  if (!userRow) return c.json({ message: 'Usuario no encontrado.' }, 404);
  if (!courseRow) return c.json({ message: 'Curso no encontrado.' }, 404);

  const existing = await first<DbRow>(
    c,
    `SELECT * FROM inscripciones
     WHERE usuario_id = ? AND curso_id = ?
     LIMIT 1`,
    usuarioId,
    cursoId,
  );

  if (existing && toTrimmedString(existing.estado, 'activa') !== 'cancelada') {
    return c.json(mapInscripcion(existing));
  }

  // Los cursos de pago solo se habilitan con una orden aprobada de Mercado
  // Pago que incluya exactamente este curso. Los gratuitos no requieren pago.
  const precio = Number(courseRow.precio ?? 0);
  if (precio > 0 && authUser.role !== 'super_admin') {
    const approvedOrder = await first<{ id: string }>(
      c,
      `SELECT o.id
         FROM payment_orders o
         JOIN payment_order_items i ON i.order_id = o.id
        WHERE o.usuario_id = ? AND i.curso_id = ? AND o.status = 'approved'
        LIMIT 1`,
      usuarioId,
      cursoId,
    );

    if (!approvedOrder) {
      return c.json(
        {
          message:
            'Este curso requiere un pago aprobado antes de inscribirte. Completa tu compra para obtener acceso.',
          requiresPayment: true,
          cursoId,
          precio,
        },
        402,
      );
    }
  }

  if (existing) {
    await run(
      c,
      `UPDATE inscripciones
       SET estado = 'activa', progreso = 0, fecha_inscripcion = CURRENT_TIMESTAMP,
           fecha_completado = NULL, fecha_actualizacion = CURRENT_TIMESTAMP
       WHERE id = ?`,
      existing.id,
    );
  } else {
    await run(
      c,
      `INSERT INTO inscripciones (usuario_id, curso_id, estado, progreso)
       VALUES (?, ?, 'activa', 0)`,
      usuarioId,
      cursoId,
    );
  }

  const row = await first<DbRow>(
    c,
    `SELECT * FROM inscripciones
     WHERE usuario_id = ? AND curso_id = ?
     LIMIT 1`,
    usuarioId,
    cursoId,
  );
  if (!row) return c.json({ message: 'No se pudo crear la inscripción.' }, 500);

  return c.json(mapInscripcion(row), 201);
});

usuarios.delete('/usuarios/:usuarioId/inscripciones/:cursoId', async (c) => {
  const usuarioId = parseId(c.req.param('usuarioId'));
  const cursoId = parseId(c.req.param('cursoId'));
  if (!usuarioId || !cursoId) {
    return c.json({ message: 'IDs no válidos.' }, 400);
  }

  // Un estudiante solo puede cancelar sus propias inscripciones.
  const authUser = c.get('user');
  if (!authUser) {
    return c.json(
      { message: 'Inicia sesión para salir de un curso.' },
      401,
    );
  }

  if (
    authUser.role === 'student' &&
    authUser.id !== String(usuarioId)
  ) {
    return c.json(
      { message: 'Solo puedes salir de tus propias inscripciones.' },
      403,
    );
  }

  const existing = await first<{ id: number }>(
    c,
    `SELECT id FROM inscripciones
     WHERE usuario_id = ? AND curso_id = ?
     LIMIT 1`,
    usuarioId,
    cursoId,
  );
  if (!existing) {
    return c.json({ message: 'Inscripción no encontrada.' }, 404);
  }

  await run(
    c,
    `UPDATE inscripciones
     SET estado = 'cancelada', fecha_actualizacion = CURRENT_TIMESTAMP
     WHERE id = ?`,
    existing.id,
  );

  return c.json({ success: true, message: 'Inscripción cancelada.' });
});

usuarios.patch('/inscripciones/:id', async (c) => {
  const id = parseId(c.req.param('id'));
  if (!id) return c.json({ message: 'ID de inscripción no válido.' }, 400);

  const existing = await first<DbRow>(
    c,
    'SELECT * FROM inscripciones WHERE id = ? LIMIT 1',
    id,
  );
  if (!existing) return c.json({ message: 'Inscripción no encontrada.' }, 404);

  const body = await readJson(c);
  const sets: string[] = [];
  const params: unknown[] = [];

  const estado = pickString(body, 'estado', 'status');
  if (estado) {
    if (!validEnrollmentEstados.has(estado)) {
      return c.json({ message: 'Estado de inscripción no válido.' }, 400);
    }
    sets.push('estado = ?');
    params.push(estado);
    if (estado === 'completada') {
      sets.push('fecha_completado = COALESCE(fecha_completado, CURRENT_TIMESTAMP)');
    }
  }

  const progreso = pickNumberValue(body, 'progreso', 'progress');
  if (progreso !== undefined) {
    const normalized = Math.max(0, Math.min(100, Math.round(progreso)));
    sets.push('progreso = ?');
    params.push(normalized);
    if (normalized === 100) {
      sets.push(`estado = 'completada'`);
      sets.push('fecha_completado = COALESCE(fecha_completado, CURRENT_TIMESTAMP)');
    }
  }

  if (pickBooleanValue(body, 'touchAccess', 'actualizarAcceso')) {
    sets.push('ultimo_acceso = CURRENT_TIMESTAMP');
  }

  if (sets.length === 0) {
    return c.json(mapInscripcion(existing));
  }

  await run(
    c,
    `UPDATE inscripciones SET ${sets.join(', ')}, fecha_actualizacion = CURRENT_TIMESTAMP
     WHERE id = ?`,
    ...params,
    id,
  );

  const row = await first<DbRow>(
    c,
    'SELECT * FROM inscripciones WHERE id = ? LIMIT 1',
    id,
  );
  if (!row) return c.json({ message: 'Inscripción no encontrada.' }, 404);

  return c.json(mapInscripcion(row));
});

// ============================================================
// Datos relacionados del usuario
// ============================================================

usuarios.get('/usuarios/:usuarioId/pagos', async (c) => {
  const usuarioId = parseId(c.req.param('usuarioId'));
  if (!usuarioId) {
    return c.json({ message: 'ID de usuario no válido.' }, 400);
  }

  const rows = await all<DbRow>(
    c,
    'SELECT * FROM pagos WHERE usuario_id = ? ORDER BY fecha_creacion DESC, id DESC',
    usuarioId,
  );

  return c.json(rows.map(mapPago));
});

usuarios.get('/usuarios/:usuarioId/resenas', async (c) => {
  const usuarioId = parseId(c.req.param('usuarioId'));
  if (!usuarioId) {
    return c.json({ message: 'ID de usuario no válido.' }, 400);
  }

  const rows = await all<DbRow>(
    c,
    `${RESENA_SELECT}
     WHERE r.usuario_id = ? AND r.eliminado_en IS NULL
     ORDER BY r.fecha_creacion DESC, r.id DESC`,
    usuarioId,
  );

  return c.json(rows.map(mapResena));
});


export default usuarios;
