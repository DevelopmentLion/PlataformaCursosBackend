# EDUNOVA API

Backend de la plataforma EDUNOVA, construido con **Hono** para **Cloudflare Workers** y **Cloudflare D1**.

```text
Frontend: Cloudflare Pages       → https://tudominio.com
Backend:  Cloudflare Workers     → https://api.tudominio.com/api
Base:     Cloudflare D1 (SQLite)
Archivos: Cloudflare R2 (opcional, para PDFs, videos o imágenes)
```

## Requisitos

- Node.js 20 o superior
- Cuenta de Cloudflare
- Wrangler (se instala como dependencia del proyecto)

## Estructura

```text
backend/
├── migrations/
│   ├── 0001_schema.sql      Esquema completo de la base
│   └── 0002_seed_demo.sql   Datos demo (opcional)
├── src/
│   ├── index.ts             Worker principal y montaje de rutas
│   ├── lib/                 Utilidades de D1, auth, mappers, etc.
│   └── routes/              Rutas de la API
├── wrangler.toml
└── .dev.vars.example
```

## 1. Instalación

```bash
cd backend
npm install
```

## 2. Crear la base D1

Desde la terminal:

```bash
npx wrangler login
npx wrangler d1 create edunova-db
```

Wrangler mostrará un `database_id`. Cópialo en `wrangler.toml`:

```toml
[[d1_databases]]
binding = "DB"
database_name = "edunova-db"
database_id = "AQUI-VA-EL-ID-REAL"
```

También puedes crear la base desde el dashboard:

```text
Cloudflare Dashboard
→ Storage & Databases
→ D1 SQL Database
→ Create
```

Nombre sugerido: `edunova-db`.

## 3. Aplicar el esquema

Para producción (D1 remoto):

```bash
npm run db:apply:remote
```

Para desarrollo local:

```bash
npm run db:apply:local
```

El esquema incluye las 15 tablas originales más los campos necesarios para las constancias:

- `cursos.modalidad`
- `certificados.curso_titulo`
- `certificados.duracion`
- `certificados.modalidad`
- `certificados.facilitador`
- `certificados.contenido_tematico`

Si ya tenías una base creada antes de estos cambios, aplica solo la migración
incremental desde la raíz del proyecto:

```bash
npx wrangler d1 execute edunova-db --remote \
  --file=./database/017_add_curso_modalidad_y_curso_titulo.sql
```

## 4. Cargar datos de demostración (opcional)

```bash
npm run db:seed:remote
```

Cuentas demo, todas con contraseña **`edunova123`**:

| Correo | Rol |
|---|---|
| `admin@plataforma.com` | super_admin |
| `docente1@plataforma.com` | instructor |
| `docente2@plataforma.com` | instructor |
| `docente3@plataforma.com` | instructor |
| `alumno1@plataforma.com` | student |
| `alumno2@plataforma.com` | student |
| `alumno3@plataforma.com` | student |

Constancias de prueba:

```text
EDU-2026-1-ANA001
EDU-2026-4-PED001
```

Verificación pública:

```text
GET https://api.tudominio.com/api/certificados/verificar/EDU-2026-1-ANA001
```

## 5. Variables y secretos

### Desarrollo local

Copia el archivo de ejemplo:

```bash
cp .dev.vars.example .dev.vars
```

Contenido recomendado:

```env
JWT_SECRET="un-secreto-largo-y-aleatorio"
CORS_ORIGINS="http://localhost:3000"
AUTH_REQUIRED="false"
```

### Producción

Configura el secreto del JWT:

```bash
npx wrangler secret put JWT_SECRET
```

Las variables públicas están en `wrangler.toml`:

```toml
[vars]
CORS_ORIGINS = "https://tudominio.com,https://www.tudominio.com"
JWT_ISSUER = "edunova-api"
AUTH_REQUIRED = "false"
FIREBASE_PROJECT_ID = "plataforma-cursos-c8cb8"
```

- `CORS_ORIGINS`: lista separada por comas. Usa `*` solo mientras pruebas.
- `AUTH_REQUIRED`: si está en `"true"`, las operaciones de escritura exigen token JWT.
  Se deja en `"false"` para poder conectar primero el frontend actual, que todavía
  trabaja con `localStorage`.
- `JWT_SECRET`: secreto para firmar tokens. Nunca lo subas al repositorio.
- `FIREBASE_PROJECT_ID`: ID del proyecto de Firebase que emite los ID tokens de
  Google. El Worker valida la firma RS256 contra las claves públicas de Firebase,
  además de `iss`, `aud`, `exp` y el proveedor `google.com`.

### Mercado Pago (Checkout Pro)

Variables requeridas:

```env
MP_ACCESS_TOKEN="TEST-... o APP_USR-..."
MP_WEBHOOK_SECRET="secreto-de-firma-del-webhook"
MP_ENV="sandbox"          # "production" al publicar
FRONTEND_URL="https://tudominio.com"
API_PUBLIC_URL="https://api.tudominio.com"
```

En producción se guardan como secretos:

```bash
npx wrangler secret put MP_ACCESS_TOKEN
npx wrangler secret put MP_WEBHOOK_SECRET
```

`FRONTEND_URL` y `API_PUBLIC_URL` pueden ir en `[vars]` de `wrangler.toml`
(no son secretos). Si `API_PUBLIC_URL` se omite, se usa el origen de la
petición para construir el `notification_url`.

Aplica la migración de las órdenes de pago antes de usar el checkout:

```bash
npx wrangler d1 execute plataforma_cursos --remote \
  --file=./database/018_create_payment_orders.sql

npx wrangler d1 execute plataforma_cursos --remote \
  --file=./database/019_add_mercadopago_metodo.sql
```

Configura el webhook en el panel de Mercado Pago con esta URL:

```text
https://api.tudominio.com/api/webhooks/mercadopago
```

Eventos: `payment`. El endpoint valida `x-signature` con `MP_WEBHOOK_SECRET`,
consulta el pago real a Mercado Pago y solo entonces habilita los cursos.
La página de retorno **no** otorga acceso por sí sola.

### Inicio de sesión con Google

El frontend obtiene un ID token con Firebase Web SDK y lo envía a
`POST /api/auth/google`. El Worker:

1. Verifica la firma del token con el JWKS público de Firebase (WebCrypto).
2. Busca en D1 una cuenta con el correo verificado.
3. Si no existe, la crea con rol `student` y perfil de alumno.
4. Devuelve el JWT propio de EDUNOVA, igual que `/auth/login`.

No se necesita Firebase Admin SDK ni `serviceAccount`. Solo el
`FIREBASE_PROJECT_ID` público.

## 6. Ejecutar en local

```bash
npm run dev
```

La API quedará en:

```text
http://localhost:8787/api
```

Comprueba la salud del Worker:

```bash
curl http://localhost:8787/api/health
```

> Nota: Wrangler requiere macOS 13.5+ para ejecutar el runtime local.
> Si `wrangler dev` falla por la versión de macOS, puedes desplegar a Cloudflare
> y probar directamente contra la URL del Worker, o usar un DevContainer Linux.

## 7. Desplegar en Cloudflare Workers

```bash
npm run deploy
```

O directamente:

```bash
npx wrangler deploy
```

El Worker se llama `edunova-api` y quedará disponible en una URL como:

```text
https://edunova-api.tu-subdominio.workers.dev
```

En el dashboard el backend se encuentra en:

```text
Compute (Workers)
→ Workers & Pages
→ edunova-api
```

La base D1 se encuentra en:

```text
Storage & Databases
→ D1 SQL Database
→ edunova-db
```

### Dominio personalizado

En el Worker:

```text
Settings
→ Domains & Routes
→ Add
→ Custom domain
```

Ejemplo:

```text
api.tudominio.com
```

## 8. Conectar el frontend

En Cloudflare Pages, dentro del proyecto del frontend:

```text
Settings
→ Environment variables
```

Agrega:

```env
REACT_APP_API_URL=https://api.tudominio.com/api
```

Después haz un nuevo deploy del frontend. Todas las peticiones de `apiClient.ts`
se dirigirán al Worker.

## 9. Rutas principales

### Autenticación

```text
POST   /api/auth/register
POST   /api/auth/login
POST   /api/auth/google        { "idToken": "..." }
GET    /api/auth/me
POST   /api/auth/logout
```

### Cursos y contenido

```text
GET    /api/cursos
GET    /api/cursos/:id
POST   /api/cursos
PUT    /api/cursos/:id
PATCH  /api/cursos/:id
DELETE /api/cursos/:id

GET    /api/cursos/:cursoId/contenido
POST   /api/cursos/:cursoId/contenido
POST   /api/cursos/:cursoId/secciones
DELETE /api/secciones/:seccionId
POST   /api/secciones/:seccionId/lecciones
DELETE /api/lecciones/:leccionId
POST   /api/lecciones/:leccionId/contenidos
DELETE /api/contenidos/:contenidoId
```

### Recursos

```text
GET    /api/recursos
GET    /api/recursos?tipo=video&cursoId=1&subidoPor=1
GET    /api/recursos/:id
POST   /api/recursos
DELETE /api/recursos/:id
```

### Usuarios, cursos guardados e inscripciones

```text
GET    /api/usuarios
GET    /api/usuarios/:id
POST   /api/usuarios
PUT    /api/usuarios/:id
PATCH  /api/usuarios/:id
DELETE /api/usuarios/:id

GET    /api/usuarios/:usuarioId/cursos-guardados
POST   /api/usuarios/:usuarioId/cursos-guardados       { "curso_id": "1" }
DELETE /api/usuarios/:usuarioId/cursos-guardados/:cursoId

GET    /api/usuarios/:usuarioId/inscripciones
POST   /api/usuarios/:usuarioId/inscripciones          { "curso_id": "1" }
DELETE /api/usuarios/:usuarioId/inscripciones/:cursoId

GET    /api/inscripciones
GET    /api/inscripciones/:id
PATCH  /api/inscripciones/:id
```

### Constancias

```text
GET    /api/certificados/verificar/:codigo    ← público, sin login
GET    /api/certificados/verificar?folio=...
GET    /api/certificados
GET    /api/certificados/:id
GET    /api/certificados/usuario/:usuarioId
POST   /api/certificados
DELETE /api/certificados/:id
```

La verificación pública devuelve los campos de la constancia y las leyendas:

```json
{
  "folio": "EDU-2026-1-ANA001",
  "nombreCompleto": "Ana Martínez",
  "cursoTitulo": "Desarrollo Web Completo 2024: De Cero a Experto",
  "duracion": "42h total",
  "modalidad": "En línea",
  "facilitador": "Juan Pérez",
  "contenidoTematico": ["Introducción y fundamentos", "HTML y CSS", "JavaScript", "React"],
  "fechaEmision": "2026-02-20T18:30:00.000Z",
  "verificado": true,
  "leyendas": [
    "Constancia emitida por EDUNOVA Plataforma de aprendizaje Online.",
    "Documento verificado y registrado en la base de datos institucional"
  ]
}
```

### Reseñas y pagos

```text
GET    /api/cursos/:cursoId/resenas
POST   /api/cursos/:cursoId/resenas
GET    /api/resenas
GET    /api/resenas/:id
PATCH  /api/resenas/:id
DELETE /api/resenas/:id

GET    /api/pagos
GET    /api/pagos/:id
POST   /api/pagos
PATCH  /api/pagos/:id
DELETE /api/pagos/:id
```

## 10. Notas de diseño

- `rating`, `reviewsCount`, `studentsCount` y `lecturesCount` se calculan en
  consultas, no se guardan como columnas. Así no se desincronizan.
- Las constancias guardan una fotografía del curso al momento de emitirse
  (`curso_titulo`, `duracion`, `modalidad`, `facilitador`, `contenido_tematico`).
- Los borrados de cursos, secciones, lecciones, contenidos, recursos, usuarios
  y reseñas son lógicos mediante `eliminado_en`.
- Las contraseñas se guardan con PBKDF2-SHA256 (100 000 iteraciones) usando
  `crypto.subtle`, disponible nativamente en Workers. Workers no permite más
  de 100 000 iteraciones, por lo que ese es el máximo soportado.
- Los tokens son JWT HS256 firmados con `JWT_SECRET` y válidos por 7 días.
- Los inicios de sesión con Google se validan contra Firebase (RS256 + JWKS).
  La cuenta se vincula por correo verificado; nunca se acepta un rol enviado
  por el cliente en `/auth/google`.
- CORS se configura con `CORS_ORIGINS`. En producción no uses `*`.

## 11. R2 para archivos (opcional)

`wrangler.toml` incluye un bloque comentado para R2:

```toml
# [[r2_buckets]]
# binding = "BUCKET"
# bucket_name = "edunova-files"
```

Descoméntalo cuando quieras subir PDFs, videos o imágenes al Worker. El binding
estará disponible como `c.env.BUCKET`.
