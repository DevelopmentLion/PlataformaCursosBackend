-- ============================================================
-- Plataforma de Cursos · Esquema completo (SQLite 3)
-- 17 tablas: usuarios, alumnos, instructores, cursos, inscripciones,
-- cursos_guardados, objetivos_curso, secciones, lecciones,
-- contenido_lecciones, recursos, resenas, progreso_lecciones,
-- pagos, certificados, payment_orders y payment_order_items.
--
-- Ejecuta TODO este archivo sobre la misma base de datos.
-- Si usas la consola:
--   sqlite3 plataforma.db < database/schema.sql
--
-- Si necesitas empezar de cero, descomenta las líneas DROP
-- (el orden respeta las claves foráneas):
-- DROP TABLE IF EXISTS recursos;
-- DROP TABLE IF EXISTS progreso_lecciones;
-- DROP TABLE IF EXISTS certificados;
-- DROP TABLE IF EXISTS pagos;
-- DROP TABLE IF EXISTS resenas;
-- DROP TABLE IF EXISTS cursos_guardados;
-- DROP TABLE IF EXISTS contenido_lecciones;
-- DROP TABLE IF EXISTS lecciones;
-- DROP TABLE IF EXISTS secciones;
-- DROP TABLE IF EXISTS objetivos_curso;
-- DROP TABLE IF EXISTS inscripciones;
-- DROP TABLE IF EXISTS instructores;
-- DROP TABLE IF EXISTS cursos;
-- DROP TABLE IF EXISTS alumnos;
-- DROP TABLE IF EXISTS usuarios;
-- ============================================================

PRAGMA foreign_keys = ON;

-- ============================================================
-- 1. Usuarios: identidad y acceso de todos los roles
-- ============================================================

CREATE TABLE IF NOT EXISTS usuarios (
  id                       INTEGER         NOT NULL PRIMARY KEY AUTOINCREMENT,

  -- Autenticación
  email                    TEXT            NOT NULL COLLATE NOCASE,
  password_hash            TEXT            NOT NULL,
  email_verificado         INTEGER         NOT NULL DEFAULT 0
                                           CHECK (email_verificado IN (0, 1)),

  -- Identidad
  nombres                  TEXT            NOT NULL,
  apellidos                TEXT            NOT NULL,
  telefono                 TEXT,
  avatar_url               TEXT,

  -- Rol y estado de la cuenta
  rol                      TEXT            NOT NULL
                                           CHECK (rol IN ('super_admin', 'instructor', 'student')),
  estado                   TEXT            NOT NULL DEFAULT 'activo'
                                           CHECK (estado IN ('activo', 'inactivo', 'suspendido')),
  terminos_aceptados_en    TEXT,
  ultimo_acceso            TEXT,

  -- Auditoría
  fecha_registro           TEXT            NOT NULL DEFAULT CURRENT_TIMESTAMP,
  fecha_actualizacion      TEXT            NOT NULL DEFAULT CURRENT_TIMESTAMP,
  eliminado_en             TEXT            -- NULL = vigente (borrado lógico)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_usuarios_email ON usuarios (email);
CREATE INDEX IF NOT EXISTS idx_usuarios_rol ON usuarios (rol);
CREATE INDEX IF NOT EXISTS idx_usuarios_estado ON usuarios (estado);
CREATE INDEX IF NOT EXISTS idx_usuarios_nombre ON usuarios (apellidos, nombres);
CREATE INDEX IF NOT EXISTS idx_usuarios_fecha_registro ON usuarios (fecha_registro);

-- IMPORTANTE: los triggers deben ejecutarse después de crear sus tablas.
-- No ejecutes este bloque por separado.
CREATE TRIGGER IF NOT EXISTS trg_usuarios_fecha_actualizacion
AFTER UPDATE ON usuarios
FOR EACH ROW
BEGIN
  UPDATE usuarios
  SET fecha_actualizacion = CURRENT_TIMESTAMP
  WHERE id = OLD.id;
END;

-- ============================================================
-- 2. Alumnos: perfil del estudiante
-- ============================================================

CREATE TABLE IF NOT EXISTS alumnos (
  usuario_id             INTEGER         NOT NULL PRIMARY KEY,

  -- Auditoría del perfil
  fecha_creacion         TEXT            NOT NULL DEFAULT CURRENT_TIMESTAMP,
  fecha_actualizacion    TEXT            NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT fk_alumnos_usuario
    FOREIGN KEY (usuario_id) REFERENCES usuarios (id)
    ON DELETE CASCADE
    ON UPDATE CASCADE
);

-- IMPORTANTE: este trigger requiere que la tabla alumnos ya exista.
-- Si ejecutas solo este bloque, SQLite dará "no such table: main.alumnos".
CREATE TRIGGER IF NOT EXISTS trg_alumnos_fecha_actualizacion
AFTER UPDATE ON alumnos
FOR EACH ROW
BEGIN
  UPDATE alumnos
  SET fecha_actualizacion = CURRENT_TIMESTAMP
  WHERE usuario_id = OLD.usuario_id;
END;

-- ============================================================
-- 3. Cursos: información general del curso
-- ============================================================

CREATE TABLE IF NOT EXISTS cursos (
  id                     INTEGER         NOT NULL PRIMARY KEY AUTOINCREMENT,

  -- Información del curso
  titulo                 TEXT            NOT NULL,
  descripcion            TEXT            NOT NULL,
  descripcion_larga      TEXT,
  portada_url            TEXT,

  -- Instructor responsable
  instructor_id          INTEGER         NOT NULL,

  -- Datos comerciales y académicos
  precio                 REAL            NOT NULL DEFAULT 0 CHECK (precio >= 0),
  nivel                  TEXT            NOT NULL DEFAULT 'Beginner'
                                         CHECK (nivel IN ('Beginner', 'Intermediate', 'Advanced')),
  categoria              TEXT,
  idioma                 TEXT            NOT NULL DEFAULT 'Español',
  duracion               TEXT,
  bestseller             INTEGER         NOT NULL DEFAULT 0 CHECK (bestseller IN (0, 1)),
  modalidad              TEXT            NOT NULL DEFAULT 'En línea',

  -- Estado y auditoría
  estado                 TEXT            NOT NULL DEFAULT 'publicado'
                                         CHECK (estado IN ('borrador', 'publicado', 'archivado')),
  fecha_creacion         TEXT            NOT NULL DEFAULT CURRENT_TIMESTAMP,
  fecha_actualizacion    TEXT            NOT NULL DEFAULT CURRENT_TIMESTAMP,
  eliminado_en           TEXT,           -- NULL = vigente (borrado lógico)

  CONSTRAINT fk_cursos_instructor
    FOREIGN KEY (instructor_id) REFERENCES usuarios (id)
    ON DELETE RESTRICT
    ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_cursos_instructor ON cursos (instructor_id);
CREATE INDEX IF NOT EXISTS idx_cursos_estado ON cursos (estado);
CREATE INDEX IF NOT EXISTS idx_cursos_categoria ON cursos (categoria);
CREATE INDEX IF NOT EXISTS idx_cursos_fecha_creacion ON cursos (fecha_creacion);

CREATE TRIGGER IF NOT EXISTS trg_cursos_fecha_actualizacion
AFTER UPDATE ON cursos
FOR EACH ROW
BEGIN
  UPDATE cursos
  SET fecha_actualizacion = CURRENT_TIMESTAMP
  WHERE id = OLD.id;
END;

-- ============================================================
-- 4. Inscripciones: relación entre alumno y curso
-- ============================================================

CREATE TABLE IF NOT EXISTS inscripciones (
  id                     INTEGER         NOT NULL PRIMARY KEY AUTOINCREMENT,

  usuario_id             INTEGER         NOT NULL,
  curso_id               INTEGER         NOT NULL,

  -- Estado y avance
  estado                 TEXT            NOT NULL DEFAULT 'activa'
                                         CHECK (estado IN ('activa', 'completada', 'cancelada')),
  progreso               INTEGER         NOT NULL DEFAULT 0
                                         CHECK (progreso BETWEEN 0 AND 100),

  -- Fechas
  fecha_inscripcion      TEXT            NOT NULL DEFAULT CURRENT_TIMESTAMP,
  fecha_completado       TEXT,
  ultimo_acceso          TEXT,
  fecha_actualizacion    TEXT            NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT uq_inscripciones_usuario_curso UNIQUE (usuario_id, curso_id),

  CONSTRAINT fk_inscripciones_usuario
    FOREIGN KEY (usuario_id) REFERENCES usuarios (id)
    ON DELETE CASCADE
    ON UPDATE CASCADE,

  CONSTRAINT fk_inscripciones_curso
    FOREIGN KEY (curso_id) REFERENCES cursos (id)
    ON DELETE CASCADE
    ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_inscripciones_curso ON inscripciones (curso_id);
CREATE INDEX IF NOT EXISTS idx_inscripciones_estado ON inscripciones (estado);
CREATE INDEX IF NOT EXISTS idx_inscripciones_usuario_fecha
  ON inscripciones (usuario_id, fecha_inscripcion);

CREATE TRIGGER IF NOT EXISTS trg_inscripciones_fecha_actualizacion
AFTER UPDATE ON inscripciones
FOR EACH ROW
BEGIN
  UPDATE inscripciones
  SET fecha_actualizacion = CURRENT_TIMESTAMP
  WHERE id = OLD.id;
END;

-- ============================================================
-- 5. Cursos guardados: lista personal de cada usuario
-- ============================================================

CREATE TABLE IF NOT EXISTS cursos_guardados (
  id                     INTEGER         NOT NULL PRIMARY KEY AUTOINCREMENT,

  usuario_id             INTEGER         NOT NULL,
  curso_id               INTEGER         NOT NULL,

  fecha_guardado         TEXT            NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT uq_cursos_guardados_usuario_curso UNIQUE (usuario_id, curso_id),

  CONSTRAINT fk_cursos_guardados_usuario
    FOREIGN KEY (usuario_id) REFERENCES usuarios (id)
    ON DELETE CASCADE
    ON UPDATE CASCADE,

  CONSTRAINT fk_cursos_guardados_curso
    FOREIGN KEY (curso_id) REFERENCES cursos (id)
    ON DELETE CASCADE
    ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_cursos_guardados_usuario
  ON cursos_guardados (usuario_id, fecha_guardado);
CREATE INDEX IF NOT EXISTS idx_cursos_guardados_curso ON cursos_guardados (curso_id);

-- ============================================================
-- 6. Objetivos de aprendizaje del curso
-- ============================================================

CREATE TABLE IF NOT EXISTS objetivos_curso (
  id                     INTEGER         NOT NULL PRIMARY KEY AUTOINCREMENT,

  curso_id               INTEGER         NOT NULL,
  descripcion            TEXT            NOT NULL,
  orden                  INTEGER         NOT NULL DEFAULT 0,

  fecha_creacion         TEXT            NOT NULL DEFAULT CURRENT_TIMESTAMP,
  fecha_actualizacion    TEXT            NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT fk_objetivos_curso_curso
    FOREIGN KEY (curso_id) REFERENCES cursos (id)
    ON DELETE CASCADE
    ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_objetivos_curso_curso
  ON objetivos_curso (curso_id, orden);

CREATE TRIGGER IF NOT EXISTS trg_objetivos_curso_fecha_actualizacion
AFTER UPDATE ON objetivos_curso
FOR EACH ROW
BEGIN
  UPDATE objetivos_curso
  SET fecha_actualizacion = CURRENT_TIMESTAMP
  WHERE id = OLD.id;
END;

-- ============================================================
-- 7. Secciones del curso
-- ============================================================

CREATE TABLE IF NOT EXISTS secciones (
  id                     INTEGER         NOT NULL PRIMARY KEY AUTOINCREMENT,

  curso_id               INTEGER         NOT NULL,
  titulo                 TEXT            NOT NULL,
  descripcion            TEXT,
  duracion               TEXT,
  orden                  INTEGER         NOT NULL DEFAULT 0,

  fecha_creacion         TEXT            NOT NULL DEFAULT CURRENT_TIMESTAMP,
  fecha_actualizacion    TEXT            NOT NULL DEFAULT CURRENT_TIMESTAMP,
  eliminado_en           TEXT,

  CONSTRAINT fk_secciones_curso
    FOREIGN KEY (curso_id) REFERENCES cursos (id)
    ON DELETE CASCADE
    ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_secciones_curso ON secciones (curso_id, orden);

CREATE TRIGGER IF NOT EXISTS trg_secciones_fecha_actualizacion
AFTER UPDATE ON secciones
FOR EACH ROW
BEGIN
  UPDATE secciones
  SET fecha_actualizacion = CURRENT_TIMESTAMP
  WHERE id = OLD.id;
END;

-- ============================================================
-- 8. Lecciones de cada sección
-- ============================================================

CREATE TABLE IF NOT EXISTS lecciones (
  id                     INTEGER         NOT NULL PRIMARY KEY AUTOINCREMENT,

  seccion_id             INTEGER         NOT NULL,
  titulo                 TEXT            NOT NULL,
  descripcion            TEXT,
  orden                  INTEGER         NOT NULL DEFAULT 0,
  es_preview             INTEGER         NOT NULL DEFAULT 0
                                         CHECK (es_preview IN (0, 1)),

  fecha_creacion         TEXT            NOT NULL DEFAULT CURRENT_TIMESTAMP,
  fecha_actualizacion    TEXT            NOT NULL DEFAULT CURRENT_TIMESTAMP,
  eliminado_en           TEXT,

  CONSTRAINT fk_lecciones_seccion
    FOREIGN KEY (seccion_id) REFERENCES secciones (id)
    ON DELETE CASCADE
    ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_lecciones_seccion ON lecciones (seccion_id, orden);

CREATE TRIGGER IF NOT EXISTS trg_lecciones_fecha_actualizacion
AFTER UPDATE ON lecciones
FOR EACH ROW
BEGIN
  UPDATE lecciones
  SET fecha_actualizacion = CURRENT_TIMESTAMP
  WHERE id = OLD.id;
END;

-- ============================================================
-- 9. Contenido multimedia o de texto de cada lección
-- ============================================================

CREATE TABLE IF NOT EXISTS contenido_lecciones (
  id                     INTEGER         NOT NULL PRIMARY KEY AUTOINCREMENT,

  leccion_id             INTEGER         NOT NULL,

  tipo                   TEXT            NOT NULL
                                         CHECK (tipo IN ('video', 'pdf', 'text', 'image', 'file')),
  titulo                 TEXT            NOT NULL,

  url                    TEXT,
  contenido              TEXT,

  duracion               TEXT,
  tamano_archivo         TEXT,
  descargable            INTEGER         NOT NULL DEFAULT 1
                                         CHECK (descargable IN (0, 1)),
  orden                  INTEGER         NOT NULL DEFAULT 0,

  fecha_creacion         TEXT            NOT NULL DEFAULT CURRENT_TIMESTAMP,
  fecha_actualizacion    TEXT            NOT NULL DEFAULT CURRENT_TIMESTAMP,
  eliminado_en           TEXT,

  CONSTRAINT ck_contenido_lecciones_fuente
    CHECK (
      (tipo = 'text' AND contenido IS NOT NULL) OR
      (tipo <> 'text' AND url IS NOT NULL)
    ),

  CONSTRAINT fk_contenido_lecciones_leccion
    FOREIGN KEY (leccion_id) REFERENCES lecciones (id)
    ON DELETE CASCADE
    ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_contenido_lecciones_leccion
  ON contenido_lecciones (leccion_id, orden);

CREATE TRIGGER IF NOT EXISTS trg_contenido_lecciones_fecha_actualizacion
AFTER UPDATE ON contenido_lecciones
FOR EACH ROW
BEGIN
  UPDATE contenido_lecciones
  SET fecha_actualizacion = CURRENT_TIMESTAMP
  WHERE id = OLD.id;
END;

-- ============================================================
-- 10. Recursos subidos por los usuarios
-- ============================================================

CREATE TABLE IF NOT EXISTS recursos (
  id                     INTEGER         NOT NULL PRIMARY KEY AUTOINCREMENT,

  curso_id               INTEGER,
  subido_por             INTEGER         NOT NULL,

  tipo                   TEXT            NOT NULL
                                         CHECK (tipo IN ('video', 'pdf', 'image', 'file')),
  titulo                 TEXT            NOT NULL,
  nombre_archivo         TEXT            NOT NULL,
  url                    TEXT            NOT NULL,
  tamano_archivo         TEXT,

  fecha_subida           TEXT            NOT NULL DEFAULT CURRENT_TIMESTAMP,
  fecha_actualizacion    TEXT            NOT NULL DEFAULT CURRENT_TIMESTAMP,
  eliminado_en           TEXT,

  CONSTRAINT fk_recursos_curso
    FOREIGN KEY (curso_id) REFERENCES cursos (id)
    ON DELETE SET NULL
    ON UPDATE CASCADE,

  CONSTRAINT fk_recursos_usuario
    FOREIGN KEY (subido_por) REFERENCES usuarios (id)
    ON DELETE CASCADE
    ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_recursos_curso ON recursos (curso_id);
CREATE INDEX IF NOT EXISTS idx_recursos_usuario ON recursos (subido_por);
CREATE INDEX IF NOT EXISTS idx_recursos_tipo ON recursos (tipo);
CREATE INDEX IF NOT EXISTS idx_recursos_fecha_subida ON recursos (fecha_subida);

CREATE TRIGGER IF NOT EXISTS trg_recursos_fecha_actualizacion
AFTER UPDATE ON recursos
FOR EACH ROW
BEGIN
  UPDATE recursos
  SET fecha_actualizacion = CURRENT_TIMESTAMP
  WHERE id = OLD.id;
END;

-- ============================================================
-- 11. Instructores: perfil académico y profesional
-- ============================================================

CREATE TABLE IF NOT EXISTS instructores (
  usuario_id             INTEGER         NOT NULL PRIMARY KEY,

  -- Perfil académico y profesional
  titulo_academico       TEXT,
  especializacion        TEXT,
  institucion            TEXT,
  grado                  TEXT,
  experiencia            TEXT,
  biografia              TEXT,
  linkedin               TEXT,
  sitio_web              TEXT,
  telefono               TEXT,
  ubicacion              TEXT,

  -- Listas en formato JSON (TEXT)
  idiomas                TEXT,
  certificaciones        TEXT,

  -- Auditoría
  fecha_creacion         TEXT            NOT NULL DEFAULT CURRENT_TIMESTAMP,
  fecha_actualizacion    TEXT            NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT fk_instructores_usuario
    FOREIGN KEY (usuario_id) REFERENCES usuarios (id)
    ON DELETE CASCADE
    ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_instructores_especializacion
  ON instructores (especializacion);

CREATE TRIGGER IF NOT EXISTS trg_instructores_fecha_actualizacion
AFTER UPDATE ON instructores
FOR EACH ROW
BEGIN
  UPDATE instructores
  SET fecha_actualizacion = CURRENT_TIMESTAMP
  WHERE usuario_id = OLD.usuario_id;
END;

-- ============================================================
-- 12. Reseñas y calificaciones de cursos
-- ============================================================

CREATE TABLE IF NOT EXISTS resenas (
  id                     INTEGER         NOT NULL PRIMARY KEY AUTOINCREMENT,

  usuario_id             INTEGER         NOT NULL,
  curso_id               INTEGER         NOT NULL,

  calificacion           INTEGER         NOT NULL
                                         CHECK (calificacion BETWEEN 1 AND 5),
  comentario             TEXT,

  -- Auditoría
  fecha_creacion         TEXT            NOT NULL DEFAULT CURRENT_TIMESTAMP,
  fecha_actualizacion    TEXT            NOT NULL DEFAULT CURRENT_TIMESTAMP,
  eliminado_en           TEXT,           -- NULL = vigente

  CONSTRAINT uq_resenas_usuario_curso UNIQUE (usuario_id, curso_id),

  CONSTRAINT fk_resenas_usuario
    FOREIGN KEY (usuario_id) REFERENCES usuarios (id)
    ON DELETE CASCADE
    ON UPDATE CASCADE,

  CONSTRAINT fk_resenas_curso
    FOREIGN KEY (curso_id) REFERENCES cursos (id)
    ON DELETE CASCADE
    ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_resenas_curso
  ON resenas (curso_id, fecha_creacion);
CREATE INDEX IF NOT EXISTS idx_resenas_usuario ON resenas (usuario_id);
CREATE INDEX IF NOT EXISTS idx_resenas_calificacion
  ON resenas (curso_id, calificacion);

CREATE TRIGGER IF NOT EXISTS trg_resenas_fecha_actualizacion
AFTER UPDATE ON resenas
FOR EACH ROW
BEGIN
  UPDATE resenas
  SET fecha_actualizacion = CURRENT_TIMESTAMP
  WHERE id = OLD.id;
END;

-- ============================================================
-- 13. Progreso por lección dentro de una inscripción
-- ============================================================

CREATE TABLE IF NOT EXISTS progreso_lecciones (
  id                     INTEGER         NOT NULL PRIMARY KEY AUTOINCREMENT,

  inscripcion_id         INTEGER         NOT NULL,
  leccion_id             INTEGER         NOT NULL,

  completado             INTEGER         NOT NULL DEFAULT 0
                                         CHECK (completado IN (0, 1)),
  fecha_completado       TEXT,

  -- Auditoría
  fecha_creacion         TEXT            NOT NULL DEFAULT CURRENT_TIMESTAMP,
  fecha_actualizacion    TEXT            NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT uq_progreso_lecciones_inscripcion_leccion
    UNIQUE (inscripcion_id, leccion_id),

  CONSTRAINT fk_progreso_lecciones_inscripcion
    FOREIGN KEY (inscripcion_id) REFERENCES inscripciones (id)
    ON DELETE CASCADE
    ON UPDATE CASCADE,

  CONSTRAINT fk_progreso_lecciones_leccion
    FOREIGN KEY (leccion_id) REFERENCES lecciones (id)
    ON DELETE CASCADE
    ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_progreso_lecciones_leccion
  ON progreso_lecciones (leccion_id);
CREATE INDEX IF NOT EXISTS idx_progreso_lecciones_inscripcion
  ON progreso_lecciones (inscripcion_id, completado);

CREATE TRIGGER IF NOT EXISTS trg_progreso_lecciones_fecha_actualizacion
AFTER UPDATE ON progreso_lecciones
FOR EACH ROW
BEGIN
  UPDATE progreso_lecciones
  SET fecha_actualizacion = CURRENT_TIMESTAMP
  WHERE id = OLD.id;
END;

-- Recalcular `inscripciones.progreso` (0-100) al insertar
-- El curso solo se completa con todas las lecciones y la reseña.
CREATE TRIGGER IF NOT EXISTS trg_progreso_lecciones_insert
AFTER INSERT ON progreso_lecciones
FOR EACH ROW
BEGIN
  UPDATE inscripciones
  SET progreso = (
    SELECT CASE
      WHEN COUNT(l.id) = 0 THEN 0
      WHEN SUM(CASE WHEN pl.completado = 1 THEN 1 ELSE 0 END) = COUNT(l.id)
        AND EXISTS (
          SELECT 1
          FROM resenas r
          WHERE r.curso_id = (
              SELECT curso_id FROM inscripciones WHERE id = NEW.inscripcion_id
            )
            AND r.usuario_id = (
              SELECT usuario_id FROM inscripciones WHERE id = NEW.inscripcion_id
            )
            AND r.eliminado_en IS NULL
        )
        THEN 100
      ELSE MIN(
        99,
        CAST(
          ROUND(
            COALESCE(
              SUM(
                CASE
                  WHEN pl.completado = 1
                    THEN s.porcentaje * l.porcentaje / 100.0
                  ELSE 0
                END
              ),
              0
            )
          ) AS INTEGER
        )
      )
    END
    FROM lecciones l
    INNER JOIN secciones s ON s.id = l.seccion_id
    LEFT JOIN progreso_lecciones pl
      ON pl.leccion_id = l.id
     AND pl.inscripcion_id = NEW.inscripcion_id
    WHERE s.curso_id = (
      SELECT curso_id FROM inscripciones WHERE id = NEW.inscripcion_id
    )
      AND s.eliminado_en IS NULL
      AND l.eliminado_en IS NULL
  )
  WHERE id = NEW.inscripcion_id;

  UPDATE inscripciones
  SET estado = CASE
        WHEN (
          SELECT CASE
            WHEN COUNT(l.id) > 0
              AND SUM(CASE WHEN pl.completado = 1 THEN 1 ELSE 0 END) = COUNT(l.id)
              AND EXISTS (
                SELECT 1
                FROM resenas r
                WHERE r.curso_id = (
                    SELECT curso_id FROM inscripciones WHERE id = NEW.inscripcion_id
                  )
                  AND r.usuario_id = (
                    SELECT usuario_id FROM inscripciones WHERE id = NEW.inscripcion_id
                  )
                  AND r.eliminado_en IS NULL
              )
              THEN 1
            ELSE 0
          END
          FROM lecciones l
          INNER JOIN secciones s ON s.id = l.seccion_id
          LEFT JOIN progreso_lecciones pl
            ON pl.leccion_id = l.id
           AND pl.inscripcion_id = NEW.inscripcion_id
          WHERE s.curso_id = (
            SELECT curso_id FROM inscripciones WHERE id = NEW.inscripcion_id
          )
            AND s.eliminado_en IS NULL
            AND l.eliminado_en IS NULL
        ) = 1 THEN 'completada'
        WHEN estado = 'cancelada' THEN 'cancelada'
        ELSE 'activa'
      END,
      fecha_completado = CASE
        WHEN (
          SELECT CASE
            WHEN COUNT(l.id) > 0
              AND SUM(CASE WHEN pl.completado = 1 THEN 1 ELSE 0 END) = COUNT(l.id)
              AND EXISTS (
                SELECT 1
                FROM resenas r
                WHERE r.curso_id = (
                    SELECT curso_id FROM inscripciones WHERE id = NEW.inscripcion_id
                  )
                  AND r.usuario_id = (
                    SELECT usuario_id FROM inscripciones WHERE id = NEW.inscripcion_id
                  )
                  AND r.eliminado_en IS NULL
              )
              THEN 1
            ELSE 0
          END
          FROM lecciones l
          INNER JOIN secciones s ON s.id = l.seccion_id
          LEFT JOIN progreso_lecciones pl
            ON pl.leccion_id = l.id
           AND pl.inscripcion_id = NEW.inscripcion_id
          WHERE s.curso_id = (
            SELECT curso_id FROM inscripciones WHERE id = NEW.inscripcion_id
          )
            AND s.eliminado_en IS NULL
            AND l.eliminado_en IS NULL
        ) = 1 THEN COALESCE(fecha_completado, CURRENT_TIMESTAMP)
        ELSE NULL
      END
  WHERE id = NEW.inscripcion_id;
END;

-- Recalcular al actualizar
CREATE TRIGGER IF NOT EXISTS trg_progreso_lecciones_update
AFTER UPDATE ON progreso_lecciones
FOR EACH ROW
BEGIN
  UPDATE inscripciones
  SET progreso = (
    SELECT CASE
      WHEN COUNT(l.id) = 0 THEN 0
      WHEN SUM(CASE WHEN pl.completado = 1 THEN 1 ELSE 0 END) = COUNT(l.id)
        AND EXISTS (
          SELECT 1
          FROM resenas r
          WHERE r.curso_id = (
              SELECT curso_id FROM inscripciones WHERE id = NEW.inscripcion_id
            )
            AND r.usuario_id = (
              SELECT usuario_id FROM inscripciones WHERE id = NEW.inscripcion_id
            )
            AND r.eliminado_en IS NULL
        )
        THEN 100
      ELSE MIN(
        99,
        CAST(
          ROUND(
            COALESCE(
              SUM(
                CASE
                  WHEN pl.completado = 1
                    THEN s.porcentaje * l.porcentaje / 100.0
                  ELSE 0
                END
              ),
              0
            )
          ) AS INTEGER
        )
      )
    END
    FROM lecciones l
    INNER JOIN secciones s ON s.id = l.seccion_id
    LEFT JOIN progreso_lecciones pl
      ON pl.leccion_id = l.id
     AND pl.inscripcion_id = NEW.inscripcion_id
    WHERE s.curso_id = (
      SELECT curso_id FROM inscripciones WHERE id = NEW.inscripcion_id
    )
      AND s.eliminado_en IS NULL
      AND l.eliminado_en IS NULL
  )
  WHERE id = NEW.inscripcion_id;

  UPDATE inscripciones
  SET estado = CASE
        WHEN (
          SELECT CASE
            WHEN COUNT(l.id) > 0
              AND SUM(CASE WHEN pl.completado = 1 THEN 1 ELSE 0 END) = COUNT(l.id)
              AND EXISTS (
                SELECT 1
                FROM resenas r
                WHERE r.curso_id = (
                    SELECT curso_id FROM inscripciones WHERE id = NEW.inscripcion_id
                  )
                  AND r.usuario_id = (
                    SELECT usuario_id FROM inscripciones WHERE id = NEW.inscripcion_id
                  )
                  AND r.eliminado_en IS NULL
              )
              THEN 1
            ELSE 0
          END
          FROM lecciones l
          INNER JOIN secciones s ON s.id = l.seccion_id
          LEFT JOIN progreso_lecciones pl
            ON pl.leccion_id = l.id
           AND pl.inscripcion_id = NEW.inscripcion_id
          WHERE s.curso_id = (
            SELECT curso_id FROM inscripciones WHERE id = NEW.inscripcion_id
          )
            AND s.eliminado_en IS NULL
            AND l.eliminado_en IS NULL
        ) = 1 THEN 'completada'
        WHEN estado = 'cancelada' THEN 'cancelada'
        ELSE 'activa'
      END,
      fecha_completado = CASE
        WHEN (
          SELECT CASE
            WHEN COUNT(l.id) > 0
              AND SUM(CASE WHEN pl.completado = 1 THEN 1 ELSE 0 END) = COUNT(l.id)
              AND EXISTS (
                SELECT 1
                FROM resenas r
                WHERE r.curso_id = (
                    SELECT curso_id FROM inscripciones WHERE id = NEW.inscripcion_id
                  )
                  AND r.usuario_id = (
                    SELECT usuario_id FROM inscripciones WHERE id = NEW.inscripcion_id
                  )
                  AND r.eliminado_en IS NULL
              )
              THEN 1
            ELSE 0
          END
          FROM lecciones l
          INNER JOIN secciones s ON s.id = l.seccion_id
          LEFT JOIN progreso_lecciones pl
            ON pl.leccion_id = l.id
           AND pl.inscripcion_id = NEW.inscripcion_id
          WHERE s.curso_id = (
            SELECT curso_id FROM inscripciones WHERE id = NEW.inscripcion_id
          )
            AND s.eliminado_en IS NULL
            AND l.eliminado_en IS NULL
        ) = 1 THEN COALESCE(fecha_completado, CURRENT_TIMESTAMP)
        ELSE NULL
      END
  WHERE id = NEW.inscripcion_id;
END;

-- Recalcular al eliminar
CREATE TRIGGER IF NOT EXISTS trg_progreso_lecciones_delete
AFTER DELETE ON progreso_lecciones
FOR EACH ROW
BEGIN
  UPDATE inscripciones
  SET progreso = (
    SELECT CASE
      WHEN COUNT(l.id) = 0 THEN 0
      WHEN SUM(CASE WHEN pl.completado = 1 THEN 1 ELSE 0 END) = COUNT(l.id)
        AND EXISTS (
          SELECT 1
          FROM resenas r
          WHERE r.curso_id = (
              SELECT curso_id FROM inscripciones WHERE id = OLD.inscripcion_id
            )
            AND r.usuario_id = (
              SELECT usuario_id FROM inscripciones WHERE id = OLD.inscripcion_id
            )
            AND r.eliminado_en IS NULL
        )
        THEN 100
      ELSE MIN(
        99,
        CAST(
          ROUND(
            COALESCE(
              SUM(
                CASE
                  WHEN pl.completado = 1
                    THEN s.porcentaje * l.porcentaje / 100.0
                  ELSE 0
                END
              ),
              0
            )
          ) AS INTEGER
        )
      )
    END
    FROM lecciones l
    INNER JOIN secciones s ON s.id = l.seccion_id
    LEFT JOIN progreso_lecciones pl
      ON pl.leccion_id = l.id
     AND pl.inscripcion_id = OLD.inscripcion_id
    WHERE s.curso_id = (
      SELECT curso_id FROM inscripciones WHERE id = OLD.inscripcion_id
    )
      AND s.eliminado_en IS NULL
      AND l.eliminado_en IS NULL
  )
  WHERE id = OLD.inscripcion_id;

  UPDATE inscripciones
  SET estado = CASE
        WHEN (
          SELECT CASE
            WHEN COUNT(l.id) > 0
              AND SUM(CASE WHEN pl.completado = 1 THEN 1 ELSE 0 END) = COUNT(l.id)
              AND EXISTS (
                SELECT 1
                FROM resenas r
                WHERE r.curso_id = (
                    SELECT curso_id FROM inscripciones WHERE id = OLD.inscripcion_id
                  )
                  AND r.usuario_id = (
                    SELECT usuario_id FROM inscripciones WHERE id = OLD.inscripcion_id
                  )
                  AND r.eliminado_en IS NULL
              )
              THEN 1
            ELSE 0
          END
          FROM lecciones l
          INNER JOIN secciones s ON s.id = l.seccion_id
          LEFT JOIN progreso_lecciones pl
            ON pl.leccion_id = l.id
           AND pl.inscripcion_id = OLD.inscripcion_id
          WHERE s.curso_id = (
            SELECT curso_id FROM inscripciones WHERE id = OLD.inscripcion_id
          )
            AND s.eliminado_en IS NULL
            AND l.eliminado_en IS NULL
        ) = 1 THEN 'completada'
        WHEN estado = 'cancelada' THEN 'cancelada'
        ELSE 'activa'
      END,
      fecha_completado = CASE
        WHEN (
          SELECT CASE
            WHEN COUNT(l.id) > 0
              AND SUM(CASE WHEN pl.completado = 1 THEN 1 ELSE 0 END) = COUNT(l.id)
              AND EXISTS (
                SELECT 1
                FROM resenas r
                WHERE r.curso_id = (
                    SELECT curso_id FROM inscripciones WHERE id = OLD.inscripcion_id
                  )
                  AND r.usuario_id = (
                    SELECT usuario_id FROM inscripciones WHERE id = OLD.inscripcion_id
                  )
                  AND r.eliminado_en IS NULL
              )
              THEN 1
            ELSE 0
          END
          FROM lecciones l
          INNER JOIN secciones s ON s.id = l.seccion_id
          LEFT JOIN progreso_lecciones pl
            ON pl.leccion_id = l.id
           AND pl.inscripcion_id = OLD.inscripcion_id
          WHERE s.curso_id = (
            SELECT curso_id FROM inscripciones WHERE id = OLD.inscripcion_id
          )
            AND s.eliminado_en IS NULL
            AND l.eliminado_en IS NULL
        ) = 1 THEN COALESCE(fecha_completado, CURRENT_TIMESTAMP)
        ELSE NULL
      END
  WHERE id = OLD.inscripcion_id;
END;

-- ============================================================
-- 14. Pagos de cursos
-- ============================================================

CREATE TABLE IF NOT EXISTS pagos (
  id                     INTEGER         NOT NULL PRIMARY KEY AUTOINCREMENT,

  inscripcion_id         INTEGER,        -- NULL = pago sin inscripción asociada
  usuario_id             INTEGER         NOT NULL,
  curso_id               INTEGER         NOT NULL,

  monto                  REAL            NOT NULL CHECK (monto >= 0),
  moneda                 TEXT            NOT NULL DEFAULT 'USD',
  metodo                 TEXT            NOT NULL DEFAULT 'tarjeta'
                                         CHECK (metodo IN ('tarjeta', 'paypal', 'transferencia', 'gratis', 'mercadopago')),
  estado                 TEXT            NOT NULL DEFAULT 'pendiente'
                                         CHECK (estado IN ('pendiente', 'completado', 'fallido', 'reembolsado', 'cancelado')),

  referencia             TEXT,
  fecha_pago             TEXT,

  -- Auditoría
  fecha_creacion         TEXT            NOT NULL DEFAULT CURRENT_TIMESTAMP,
  fecha_actualizacion    TEXT            NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT fk_pagos_inscripcion
    FOREIGN KEY (inscripcion_id) REFERENCES inscripciones (id)
    ON DELETE SET NULL
    ON UPDATE CASCADE,

  CONSTRAINT fk_pagos_usuario
    FOREIGN KEY (usuario_id) REFERENCES usuarios (id)
    ON DELETE CASCADE
    ON UPDATE CASCADE,

  CONSTRAINT fk_pagos_curso
    FOREIGN KEY (curso_id) REFERENCES cursos (id)
    ON DELETE CASCADE
    ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_pagos_usuario
  ON pagos (usuario_id, fecha_creacion);
CREATE INDEX IF NOT EXISTS idx_pagos_curso ON pagos (curso_id);
CREATE INDEX IF NOT EXISTS idx_pagos_estado ON pagos (estado);
CREATE INDEX IF NOT EXISTS idx_pagos_fecha_pago ON pagos (fecha_pago);

CREATE UNIQUE INDEX IF NOT EXISTS uq_pagos_referencia
  ON pagos (referencia)
  WHERE referencia IS NOT NULL;

CREATE TRIGGER IF NOT EXISTS trg_pagos_fecha_actualizacion
AFTER UPDATE ON pagos
FOR EACH ROW
BEGIN
  UPDATE pagos
  SET fecha_actualizacion = CURRENT_TIMESTAMP
  WHERE id = OLD.id;
END;

-- ============================================================
-- 15. Certificados emitidos
-- ============================================================

CREATE TABLE IF NOT EXISTS certificados (
  id                     INTEGER         NOT NULL PRIMARY KEY AUTOINCREMENT,

  inscripcion_id         INTEGER         NOT NULL,
  usuario_id             INTEGER         NOT NULL,
  curso_id               INTEGER         NOT NULL,

  codigo                 TEXT            NOT NULL,
  nombre_completo        TEXT            NOT NULL,
  curso_titulo           TEXT,           -- Nombre del curso al emitir
  url                    TEXT,

  -- Fotografía académica al momento de emitir la constancia
  duracion               TEXT,
  modalidad              TEXT            NOT NULL DEFAULT 'En línea',
  facilitador            TEXT,
  contenido_tematico     TEXT,           -- JSON array de temas

  fecha_emision          TEXT            NOT NULL DEFAULT CURRENT_TIMESTAMP,
  fecha_creacion         TEXT            NOT NULL DEFAULT CURRENT_TIMESTAMP,
  fecha_actualizacion    TEXT            NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT uq_certificados_inscripcion UNIQUE (inscripcion_id),
  CONSTRAINT uq_certificados_codigo UNIQUE (codigo),

  CONSTRAINT fk_certificados_inscripcion
    FOREIGN KEY (inscripcion_id) REFERENCES inscripciones (id)
    ON DELETE CASCADE
    ON UPDATE CASCADE,

  CONSTRAINT fk_certificados_usuario
    FOREIGN KEY (usuario_id) REFERENCES usuarios (id)
    ON DELETE CASCADE
    ON UPDATE CASCADE,

  CONSTRAINT fk_certificados_curso
    FOREIGN KEY (curso_id) REFERENCES cursos (id)
    ON DELETE CASCADE
    ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_certificados_usuario
  ON certificados (usuario_id, fecha_emision);
CREATE INDEX IF NOT EXISTS idx_certificados_curso ON certificados (curso_id);
CREATE INDEX IF NOT EXISTS idx_certificados_fecha ON certificados (fecha_emision);

CREATE TRIGGER IF NOT EXISTS trg_certificados_fecha_actualizacion
AFTER UPDATE ON certificados
FOR EACH ROW
BEGIN
  UPDATE certificados
  SET fecha_actualizacion = CURRENT_TIMESTAMP
  WHERE id = OLD.id;
END;

-- ============================================================
-- 16. Órdenes de pago de Mercado Pago
-- ============================================================

CREATE TABLE IF NOT EXISTS payment_orders (
  id                  TEXT            NOT NULL PRIMARY KEY, -- UUID generado por el backend
  usuario_id          INTEGER         NOT NULL,
  description         TEXT            NOT NULL,
  amount_cents        INTEGER         NOT NULL CHECK (amount_cents >= 0),
  currency            TEXT            NOT NULL DEFAULT 'MXN'
                                      CHECK (currency IN ('MXN')),
  payer_email         TEXT            NOT NULL,
  status              TEXT            NOT NULL DEFAULT 'pending'
                                      CHECK (status IN (
                                        'pending', 'in_process', 'approved',
                                        'rejected', 'cancelled', 'refunded',
                                        'charged_back'
                                      )),
  status_detail       TEXT,
  mp_preference_id    TEXT,
  mp_payment_id       TEXT,
  external_reference  TEXT            NOT NULL,

  created_at          TEXT            NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at          TEXT            NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT fk_payment_orders_usuario
    FOREIGN KEY (usuario_id) REFERENCES usuarios (id)
    ON DELETE CASCADE
    ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS payment_order_items (
  id                 INTEGER         NOT NULL PRIMARY KEY AUTOINCREMENT,
  order_id           TEXT            NOT NULL,
  curso_id           INTEGER         NOT NULL,
  titulo             TEXT            NOT NULL,
  unit_amount_cents  INTEGER         NOT NULL CHECK (unit_amount_cents >= 0),
  quantity           INTEGER         NOT NULL DEFAULT 1 CHECK (quantity > 0),

  created_at         TEXT            NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT fk_payment_order_items_order
    FOREIGN KEY (order_id) REFERENCES payment_orders (id)
    ON DELETE CASCADE
    ON UPDATE CASCADE,

  CONSTRAINT fk_payment_order_items_curso
    FOREIGN KEY (curso_id) REFERENCES cursos (id)
    ON DELETE CASCADE
    ON UPDATE CASCADE,

  CONSTRAINT uq_payment_order_items_curso UNIQUE (order_id, curso_id)
);

CREATE INDEX IF NOT EXISTS idx_payment_orders_usuario
  ON payment_orders (usuario_id, created_at);
CREATE INDEX IF NOT EXISTS idx_payment_orders_status
  ON payment_orders (status);

CREATE UNIQUE INDEX IF NOT EXISTS uq_payment_orders_preference
  ON payment_orders (mp_preference_id)
  WHERE mp_preference_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_payment_orders_payment
  ON payment_orders (mp_payment_id)
  WHERE mp_payment_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_payment_orders_external_ref
  ON payment_orders (external_reference);

CREATE INDEX IF NOT EXISTS idx_payment_order_items_order
  ON payment_order_items (order_id);
CREATE INDEX IF NOT EXISTS idx_payment_order_items_curso
  ON payment_order_items (curso_id);

CREATE TRIGGER IF NOT EXISTS trg_payment_orders_fecha_actualizacion
AFTER UPDATE ON payment_orders
FOR EACH ROW
BEGIN
  UPDATE payment_orders
  SET updated_at = CURRENT_TIMESTAMP
  WHERE id = OLD.id;
END;
