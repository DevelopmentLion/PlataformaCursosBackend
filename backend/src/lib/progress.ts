import type { Context } from 'hono';
import type { AppEnv } from '../types';
import { run } from './db';

/**
 * Comprueba si el alumno ya dejó una reseña activa del curso.
 * El curso solo puede darse por finalizado cuando todas las lecciones están
 * completas y existe esta reseña.
 */
const REVIEW_EXISTS = `
  EXISTS (
    SELECT 1 FROM resenas r
    WHERE r.curso_id = inscripciones.curso_id
      AND r.usuario_id = inscripciones.usuario_id
      AND r.eliminado_en IS NULL
  )
`;

/**
 * Expresión SQL que calcula el progreso ponderado de una inscripción.
 * Referencia la fila que se está actualizando mediante `inscripciones.id`
 * y `inscripciones.curso_id`.
 */
const PROGRESS_VALUE = `
  SELECT CASE
    WHEN COUNT(l.id) = 0 THEN 0
    WHEN SUM(CASE WHEN pl.completado = 1 THEN 1 ELSE 0 END) = COUNT(l.id)
      AND ${REVIEW_EXISTS}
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
   AND pl.inscripcion_id = inscripciones.id
  WHERE s.curso_id = inscripciones.curso_id
    AND s.eliminado_en IS NULL
    AND l.eliminado_en IS NULL
`;

/**
 * Expresión SQL que indica si el curso está finalizado: todas las lecciones
 * completas y la reseña obligatoria registrada.
 */
const COMPLETED_FLAG = `
  SELECT CASE
    WHEN COUNT(l.id) > 0
      AND SUM(CASE WHEN pl.completado = 1 THEN 1 ELSE 0 END) = COUNT(l.id)
      AND ${REVIEW_EXISTS}
      THEN 1
    ELSE 0
  END
  FROM lecciones l
  INNER JOIN secciones s ON s.id = l.seccion_id
  LEFT JOIN progreso_lecciones pl
    ON pl.leccion_id = l.id
   AND pl.inscripcion_id = inscripciones.id
  WHERE s.curso_id = inscripciones.curso_id
    AND s.eliminado_en IS NULL
    AND l.eliminado_en IS NULL
`;

const updateEnrollmentState = async (
  c: Context<AppEnv>,
  whereSql: string,
  param: string | number,
): Promise<void> => {
  await run(
    c,
    `UPDATE inscripciones
     SET estado = CASE
           WHEN (${COMPLETED_FLAG}) = 1 THEN 'completada'
           WHEN estado = 'cancelada' THEN 'cancelada'
           ELSE 'activa'
         END,
         fecha_completado = CASE
           WHEN (${COMPLETED_FLAG}) = 1
             THEN COALESCE(fecha_completado, CURRENT_TIMESTAMP)
           ELSE NULL
         END,
         fecha_actualizacion = CURRENT_TIMESTAMP
     WHERE ${whereSql} AND estado <> 'cancelada'`,
    param,
  );
};

/**
 * Recalcula el progreso ponderado de una sola inscripción.
 * Se usa después de cambiar la ponderación de un curso o su estructura.
 */
export const recalcularProgresoInscripcion = async (
  c: Context<AppEnv>,
  inscripcionId: string | number,
): Promise<void> => {
  await run(
    c,
    `UPDATE inscripciones
     SET progreso = (${PROGRESS_VALUE}),
         fecha_actualizacion = CURRENT_TIMESTAMP
     WHERE id = ? AND estado <> 'cancelada'`,
    inscripcionId,
  );

  await updateEnrollmentState(c, 'id = ?', inscripcionId);
};

/**
 * Recalcula el progreso ponderado de todas las inscripciones de un curso.
 */
export const recalcularProgresoCurso = async (
  c: Context<AppEnv>,
  cursoId: string | number,
): Promise<void> => {
  await run(
    c,
    `UPDATE inscripciones
     SET progreso = (${PROGRESS_VALUE}),
         fecha_actualizacion = CURRENT_TIMESTAMP
     WHERE curso_id = ? AND estado <> 'cancelada'`,
    cursoId,
  );

  await updateEnrollmentState(c, 'curso_id = ?', cursoId);
};
