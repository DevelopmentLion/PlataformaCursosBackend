-- Hace obligatoria la reseña para completar un curso.
-- Reemplaza los disparadores de progreso para que el 100% y el estado
-- "completada" solo se alcancen con todas las lecciones y una reseña activa.

DROP TRIGGER IF EXISTS trg_progreso_lecciones_insert;
DROP TRIGGER IF EXISTS trg_progreso_lecciones_update;
DROP TRIGGER IF EXISTS trg_progreso_lecciones_delete;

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


-- Las inscripciones que ya figuraban al 100% sin reseña vuelven a 99% y
-- quedan activas hasta que el alumno registre su reseña.
UPDATE inscripciones
SET progreso = 99,
    estado = 'activa',
    fecha_completado = NULL
WHERE estado = 'completada'
  AND progreso >= 100
  AND NOT EXISTS (
    SELECT 1
    FROM resenas r
    WHERE r.curso_id = inscripciones.curso_id
      AND r.usuario_id = inscripciones.usuario_id
      AND r.eliminado_en IS NULL
  );
