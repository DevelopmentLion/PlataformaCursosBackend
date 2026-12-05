import { Hono } from 'hono';
import type { AppEnv, DbRow, UserRole } from '../types';
import { first, run } from '../lib/db';
import { signAuthToken } from '../lib/auth';
import { verifyFirebaseIdToken } from '../lib/firebase';
import { mapUser } from '../lib/mappers';
import { hashPassword, verifyPassword } from '../lib/password';
import {
  isValidEmail,
  pickString,
  readJson,
  toId,
  toTrimmedString,
} from '../lib/http';
import { USER_SELECT } from '../lib/queries';

const auth = new Hono<AppEnv>();

const allowedRoles: UserRole[] = ['student', 'instructor'];

const findUserRow = async (
  c: Parameters<typeof first>[0],
  id: string | number,
): Promise<DbRow | null> =>
  first<DbRow>(c, `${USER_SELECT} WHERE u.id = ? LIMIT 1`, id);

const createProfile = async (
  c: Parameters<typeof run>[0],
  userId: string,
  role: UserRole,
  bio?: string,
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

auth.post('/register', async (c) => {
  const body = await readJson(c);

  const email = toTrimmedString(pickString(body, 'email')).toLowerCase();
  const password = toTrimmedString(pickString(body, 'password', 'contrasena'));
  const nombres = toTrimmedString(
    pickString(body, 'nombres', 'firstName', 'nombre'),
  );
  const apellidos = toTrimmedString(
    pickString(body, 'apellidos', 'lastName'),
  );
  const telefono = pickString(body, 'telefono', 'phone') ?? null;
  const avatar = pickString(body, 'avatar', 'avatar_url') ?? null;
  const bio = pickString(body, 'bio', 'biografia');
  const requestedRole = toTrimmedString(
    pickString(body, 'role', 'rol'),
    'student',
  ) as UserRole;
  const role = allowedRoles.includes(requestedRole) ? requestedRole : 'student';

  if (!email || !isValidEmail(email)) {
    return c.json({ message: 'El correo electrónico no es válido.' }, 400);
  }
  if (password.length < 6) {
    return c.json({ message: 'La contraseña debe tener al menos 6 caracteres.' }, 400);
  }
  if (!nombres || !apellidos) {
    return c.json({ message: 'El nombre y los apellidos son obligatorios.' }, 400);
  }

  const existing = await first<{ id: number }>(
    c,
    'SELECT id FROM usuarios WHERE email = ? COLLATE NOCASE LIMIT 1',
    email,
  );
  if (existing) {
    return c.json({ message: 'Ya existe una cuenta con ese correo electrónico.' }, 409);
  }

  const passwordHash = await hashPassword(password);
  const result = await run(
    c,
    `INSERT INTO usuarios
      (email, password_hash, email_verificado, nombres, apellidos, telefono,
       avatar_url, rol, estado)
     VALUES (?, ?, 0, ?, ?, ?, ?, ?, 'activo')`,
    email,
    passwordHash,
    nombres,
    apellidos,
    telefono,
    avatar,
    role,
  );

  const userId = toId(result.meta.last_row_id);
  await createProfile(c, userId, role, bio);

  const userRow = await findUserRow(c, userId);
  if (!userRow) {
    return c.json({ message: 'No se pudo crear la cuenta.' }, 500);
  }

  const user = mapUser(userRow);
  const token = await signAuthToken(c.env, {
    id: userId,
    email,
    role,
    nombre: `${nombres} ${apellidos}`.trim(),
  });

  return c.json({ token, tokenType: 'Bearer', user }, 201);
});

auth.post('/login', async (c) => {
  const body = await readJson(c);
  const email = toTrimmedString(pickString(body, 'email')).toLowerCase();
  const password = toTrimmedString(pickString(body, 'password', 'contrasena'));

  if (!email || !password) {
    return c.json({ message: 'Ingresa tu correo y contraseña.' }, 400);
  }

  const userRow = await first<DbRow>(
    c,
    `${USER_SELECT} WHERE u.email = ? COLLATE NOCASE AND u.eliminado_en IS NULL LIMIT 1`,
    email,
  );

  if (!userRow) {
    return c.json({ message: 'Correo o contraseña incorrectos.' }, 401);
  }
  if (toTrimmedString(userRow.estado, 'activo') !== 'activo') {
    return c.json({ message: 'Esta cuenta está desactivada.' }, 403);
  }

  const valid = await verifyPassword(password, String(userRow.password_hash ?? ''));
  if (!valid) {
    return c.json({ message: 'Correo o contraseña incorrectos.' }, 401);
  }

  await run(
    c,
    'UPDATE usuarios SET ultimo_acceso = CURRENT_TIMESTAMP WHERE id = ?',
    userRow.id,
  );

  const role = toTrimmedString(userRow.rol, 'student') as UserRole;
  const token = await signAuthToken(c.env, {
    id: toId(userRow.id),
    email: String(userRow.email ?? ''),
    role,
    nombre: `${String(userRow.nombres ?? '')} ${String(userRow.apellidos ?? '')}`.trim(),
  });

  return c.json({ token, tokenType: 'Bearer', user: mapUser(userRow) });
});

auth.post('/google', async (c) => {
  const body = await readJson(c);
  const idToken = pickString(body, 'idToken', 'id_token', 'token');

  if (!idToken) {
    return c.json({ message: 'Falta el token de Google.' }, 400);
  }

  let firebaseUser;
  try {
    firebaseUser = await verifyFirebaseIdToken(c.env, idToken);
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : 'No se pudo verificar la cuenta de Google.';
    return c.json({ message }, 401);
  }

  const email = firebaseUser.email.toLowerCase();

  let userRow = await first<DbRow>(
    c,
    `${USER_SELECT} WHERE u.email = ? COLLATE NOCASE AND u.eliminado_en IS NULL LIMIT 1`,
    email,
  );

  let created = false;

  if (!userRow) {
    const deletedAccount = await first<{ id: number; eliminado_en: string | null }>(
      c,
      'SELECT id, eliminado_en FROM usuarios WHERE email = ? COLLATE NOCASE LIMIT 1',
      email,
    );

    if (deletedAccount) {
      return c.json(
        {
          message:
            'Ese correo pertenece a una cuenta eliminada. Contacta al administrador de la plataforma.',
        },
        409,
      );
    }

    const displayName = toTrimmedString(firebaseUser.name);
    const bodyNames = `${toTrimmedString(
      pickString(body, 'firstName', 'nombres'),
    )} ${toTrimmedString(pickString(body, 'lastName', 'apellidos'))}`.trim();
    const nameParts = (displayName || bodyNames).split(/\s+/).filter(Boolean);
    const nombres = nameParts[0] || email.split('@')[0] || 'Alumno';
    const apellidos = nameParts.slice(1).join(' ') || 'Google';

    // password_hash es obligatorio en el esquema. Para cuentas de Google se
    // guarda un marcador que verifyPassword nunca acepta como contraseña.
    const result = await run(
      c,
      `INSERT INTO usuarios
        (email, password_hash, email_verificado, nombres, apellidos, avatar_url,
         rol, estado)
       VALUES (?, ?, 1, ?, ?, ?, 'student', 'activo')`,
      email,
      `firebase-google$${firebaseUser.uid}`,
      nombres,
      apellidos,
      firebaseUser.picture ?? null,
    );

    const userId = toId(result.meta.last_row_id);
    await createProfile(c, userId, 'student');

    userRow = await findUserRow(c, userId);
    if (!userRow) {
      return c.json({ message: 'No se pudo crear la cuenta.' }, 500);
    }
    created = true;
  } else {
    if (toTrimmedString(userRow.estado, 'activo') !== 'activo') {
      return c.json({ message: 'Esta cuenta está desactivada.' }, 403);
    }

    await run(
      c,
      'UPDATE usuarios SET ultimo_acceso = CURRENT_TIMESTAMP WHERE id = ?',
      userRow.id,
    );

    if (!userRow.avatar_url && firebaseUser.picture) {
      await run(
        c,
        'UPDATE usuarios SET avatar_url = ? WHERE id = ?',
        firebaseUser.picture,
        userRow.id,
      );
      userRow.avatar_url = firebaseUser.picture;
    }
  }

  const role = toTrimmedString(userRow.rol, 'student') as UserRole;
  const token = await signAuthToken(c.env, {
    id: toId(userRow.id),
    email: String(userRow.email ?? email),
    role,
    nombre: `${String(userRow.nombres ?? '')} ${String(userRow.apellidos ?? '')}`.trim(),
  });

  return c.json(
    {
      token,
      tokenType: 'Bearer',
      user: mapUser(userRow),
      isNew: created,
    },
    created ? 201 : 200,
  );
});

auth.get('/me', async (c) => {
  const authUser = c.get('user');
  if (!authUser) {
    return c.json({ message: 'No autenticado. Inicia sesión para continuar.' }, 401);
  }

  const userRow = await findUserRow(c, authUser.id);
  if (!userRow) {
    return c.json({ message: 'La cuenta ya no existe.' }, 404);
  }

  return c.json({ user: mapUser(userRow) });
});

auth.post('/logout', (c) => c.json({ success: true }));

export default auth;
