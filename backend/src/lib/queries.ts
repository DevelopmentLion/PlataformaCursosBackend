/**
 * Consultas reutilizables.
 *
 * Los campos calculados (rating, reviews_count, students_count, lectures_count)
 * no se guardan en la base para evitar datos desincronizados: se derivan de
 * resenas, inscripciones y lecciones en el momento de la consulta.
 */

export const COURSE_SUMMARY_SELECT = `
  SELECT
    c.*,
    TRIM(u.nombres || ' ' || u.apellidos) AS instructor_nombre,
    u.avatar_url AS instructor_avatar,
    u.email AS instructor_email,
    i.biografia AS instructor_bio,
    i.titulo_academico AS instructor_academic_title,
    i.especializacion AS instructor_specialization,
    i.institucion AS instructor_institution,
    i.grado AS instructor_degree,
    i.experiencia AS instructor_experience,
    i.ubicacion AS instructor_location,
    i.linkedin AS instructor_linkedin,
    i.sitio_web AS instructor_website,
    i.idiomas AS instructor_languages,
    i.certificaciones AS instructor_certifications,
    (
      SELECT COALESCE(ROUND(AVG(r.calificacion), 1), 0)
      FROM resenas r
      INNER JOIN cursos c2 ON c2.id = r.curso_id
      WHERE c2.instructor_id = u.id AND r.eliminado_en IS NULL
    ) AS instructor_rating,
    (
      SELECT COUNT(*)
      FROM cursos c2
      WHERE c2.instructor_id = u.id AND c2.eliminado_en IS NULL
    ) AS instructor_courses_count,
    (
      SELECT COUNT(*)
      FROM inscripciones ins
      INNER JOIN cursos c2 ON c2.id = ins.curso_id
      WHERE c2.instructor_id = u.id AND ins.estado <> 'cancelada'
    ) AS instructor_students_count,
    COALESCE((
      SELECT ROUND(AVG(r.calificacion), 1)
      FROM resenas r
      WHERE r.curso_id = c.id AND r.eliminado_en IS NULL
    ), 0) AS rating,
    (
      SELECT COUNT(*)
      FROM resenas r
      WHERE r.curso_id = c.id AND r.eliminado_en IS NULL
    ) AS reviews_count,
    (
      SELECT COUNT(*)
      FROM inscripciones i
      WHERE i.curso_id = c.id AND i.estado <> 'cancelada'
    ) AS students_count,
    (
      SELECT COUNT(*)
      FROM lecciones l
      INNER JOIN secciones s ON s.id = l.seccion_id
      WHERE s.curso_id = c.id
        AND s.eliminado_en IS NULL
        AND l.eliminado_en IS NULL
    ) AS lectures_count
  FROM cursos c
  INNER JOIN usuarios u ON u.id = c.instructor_id
  LEFT JOIN instructores i ON i.usuario_id = u.id
`;

export const USER_SELECT = `
  SELECT
    u.*,
    i.titulo_academico,
    i.especializacion,
    i.institucion,
    i.grado,
    i.experiencia,
    i.biografia,
    i.linkedin,
    i.sitio_web,
    i.telefono,
    i.ubicacion,
    i.idiomas,
    i.certificaciones,
    (
      SELECT COUNT(*)
      FROM cursos c
      WHERE c.instructor_id = u.id AND c.eliminado_en IS NULL
    ) AS courses_count,
    (
      SELECT COUNT(*)
      FROM inscripciones ins
      INNER JOIN cursos c ON c.id = ins.curso_id
      WHERE c.instructor_id = u.id AND ins.estado <> 'cancelada'
    ) AS students_count,
    (
      SELECT COALESCE(ROUND(AVG(r.calificacion), 1), 0)
      FROM resenas r
      INNER JOIN cursos c ON c.id = r.curso_id
      WHERE c.instructor_id = u.id AND r.eliminado_en IS NULL
    ) AS rating
  FROM usuarios u
  LEFT JOIN instructores i ON i.usuario_id = u.id
`;

export const CERTIFICATE_SELECT = `
  SELECT
    cert.*,
    COALESCE(cert.curso_titulo, c.titulo) AS curso_titulo
  FROM certificados cert
  LEFT JOIN cursos c ON c.id = cert.curso_id
`;

export const RESENA_SELECT = `
  SELECT
    r.*,
    TRIM(u.nombres || ' ' || u.apellidos) AS nombre_usuario
  FROM resenas r
  LEFT JOIN usuarios u ON u.id = r.usuario_id
`;
