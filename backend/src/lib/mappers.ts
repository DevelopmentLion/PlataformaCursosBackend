import type { DbRow, UserRole } from '../types';
import { parseJsonArray, toId, toNumber, toTrimmedString } from './http';

export type JsonObject = Record<string, unknown>;

const text = (value: unknown, fallback = ''): string =>
  value === undefined || value === null ? fallback : String(value);

const optionalText = (value: unknown): string | undefined => {
  if (value === undefined || value === null || value === '') return undefined;
  return String(value);
};

const optionalId = (value: unknown): string | undefined =>
  value === undefined || value === null || value === '' ? undefined : toId(value);

const bool = (value: unknown): boolean =>
  value === true || value === 1 || value === '1' || value === 'true';

export const mapUser = (row: DbRow): JsonObject => {
  const role = (text(row.rol, 'student') as UserRole) || 'student';
  const user: JsonObject = {
    id: toId(row.id),
    email: text(row.email),
    firstName: text(row.nombres),
    lastName: text(row.apellidos),
    avatar: optionalText(row.avatar_url),
    role,
    createdAt: optionalText(row.fecha_registro),
    isActive: text(row.estado, 'activo') === 'activo',
  };

  const bio = optionalText(row.biografia);
  if (bio) user.bio = bio;
  if (row.courses_count !== undefined) user.coursesCount = toNumber(row.courses_count);
  if (row.students_count !== undefined) user.studentsCount = toNumber(row.students_count);
  if (row.rating !== undefined) user.rating = toNumber(row.rating);

  const profileFields: Array<[string, string]> = [
    ['academicTitle', 'titulo_academico'],
    ['specialization', 'especializacion'],
    ['institution', 'institucion'],
    ['degree', 'grado'],
    ['experience', 'experiencia'],
    ['linkedin', 'linkedin'],
    ['website', 'sitio_web'],
    ['phone', 'telefono'],
    ['location', 'ubicacion'],
  ];

  profileFields.forEach(([key, column]) => {
    const value = optionalText(row[column]);
    if (value) user[key] = value;
  });

  const languages = parseJsonArray(row.idiomas);
  if (languages.length > 0) user.languages = languages;

  const certifications = parseJsonArray(row.certificaciones);
  if (certifications.length > 0) user.certifications = certifications;

  return user;
};

export const mapSection = (row: DbRow): JsonObject => ({
  id: toId(row.id),
  cursoId: toId(row.curso_id),
  title: text(row.titulo),
  description: optionalText(row.descripcion),
  duracion: optionalText(row.duracion),
  lessonsCount: toNumber(row.lecciones_count),
  duration: optionalText(row.duracion),
  orden: toNumber(row.orden),
  porcentaje: toNumber(row.porcentaje),
});

export const mapCourse = (
  row: DbRow,
  sections: JsonObject[] = [],
  objectives: string[] = [],
): JsonObject => ({
  id: toId(row.id),
  title: text(row.titulo),
  description: text(row.descripcion),
  instructor: text(row.instructor_nombre),
  instructorId: optionalId(row.instructor_id),
  instructorAvatar: optionalText(row.instructor_avatar),
  instructorEmail: optionalText(row.instructor_email),
  instructorBio: optionalText(row.instructor_bio),
  instructorAcademicTitle: optionalText(row.instructor_academic_title),
  instructorSpecialization: optionalText(row.instructor_specialization),
  instructorInstitution: optionalText(row.instructor_institution),
  instructorDegree: optionalText(row.instructor_degree),
  instructorExperience: optionalText(row.instructor_experience),
  instructorLocation: optionalText(row.instructor_location),
  instructorLinkedin: optionalText(row.instructor_linkedin),
  instructorWebsite: optionalText(row.instructor_website),
  instructorLanguages: parseJsonArray(row.instructor_languages),
  instructorCertifications: parseJsonArray(row.instructor_certifications),
  instructorRating: toNumber(row.instructor_rating),
  instructorCoursesCount: toNumber(row.instructor_courses_count),
  instructorStudentsCount: toNumber(row.instructor_students_count),
  thumbnail: text(row.portada_url),
  price: toNumber(row.precio),
  rating: toNumber(row.rating),
  reviewsCount: toNumber(row.reviews_count),
  studentsCount: toNumber(row.students_count),
  duration: text(row.duracion),
  lecturesCount: toNumber(row.lectures_count),
  category: text(row.categoria),
  level: text(row.nivel, 'Beginner'),
  language: text(row.idioma, 'Español'),
  lastUpdated: text(row.fecha_actualizacion),
  bestseller: bool(row.bestseller),
  modality: text(row.modalidad, 'En línea'),
  learningObjectives: objectives,
  sections,
  fullDescription: text(row.descripcion_larga),
  status: text(row.estado, 'publicado'),
});

export const mapContentItem = (row: DbRow): JsonObject => ({
  id: toId(row.id),
  leccionId: toId(row.leccion_id),
  tipo: text(row.tipo, 'file'),
  titulo: text(row.titulo),
  url: optionalText(row.url),
  contenido: optionalText(row.contenido),
  duracion: optionalText(row.duracion),
  tamanoArchivo: optionalText(row.tamano_archivo),
  descargable:
    row.descargable === undefined || row.descargable === null
      ? true
      : bool(row.descargable),
  orden: toNumber(row.orden),
});

export const mapLesson = (row: DbRow, contenido: JsonObject[] = []): JsonObject => ({
  id: toId(row.id),
  seccionId: toId(row.seccion_id),
  titulo: text(row.titulo),
  descripcion: optionalText(row.descripcion),
  orden: toNumber(row.orden),
  esPreview: bool(row.es_preview),
  porcentaje: toNumber(row.porcentaje),
  contenido,
});

export const mapContentSection = (row: DbRow, lessons: JsonObject[] = []): JsonObject => ({
  id: toId(row.id),
  cursoId: toId(row.curso_id),
  titulo: text(row.titulo),
  descripcion: optionalText(row.descripcion),
  duracion: optionalText(row.duracion),
  orden: toNumber(row.orden),
  porcentaje: toNumber(row.porcentaje),
  lecciones: lessons,
});

export const mapResource = (row: DbRow): JsonObject => ({
  id: toId(row.id),
  type: text(row.tipo, 'file'),
  title: text(row.titulo),
  fileName: text(row.nombre_archivo),
  url: text(row.url),
  fileSize: text(row.tamano_archivo),
  uploadedBy: toId(row.subido_por),
  uploadedAt: text(row.fecha_subida),
  courseId: optionalText(row.curso_id),
});

export const mapInscripcion = (row: DbRow): JsonObject => ({
  id: toId(row.id),
  usuarioId: toId(row.usuario_id),
  cursoId: toId(row.curso_id),
  estado: text(row.estado, 'activa'),
  progreso: toNumber(row.progreso),
  fechaInscripcion: text(row.fecha_inscripcion),
  fechaCompletado: optionalText(row.fecha_completado),
  ultimoAcceso: optionalText(row.ultimo_acceso),
  fechaActualizacion: text(row.fecha_actualizacion),
});

export const mapSavedCourse = (row: DbRow): JsonObject => ({
  id: toId(row.id),
  usuarioId: toId(row.usuario_id),
  cursoId: toId(row.curso_id),
  fechaGuardado: text(row.fecha_guardado),
});

export const mapCertificate = (row: DbRow): JsonObject => ({
  id: toId(row.id),
  folio: text(row.codigo),
  inscripcionId: optionalId(row.inscripcion_id),
  usuarioId: optionalId(row.usuario_id),
  nombreCompleto: text(row.nombre_completo),
  cursoTitulo: text(row.curso_titulo ?? row.titulo),
  cursoId: toId(row.curso_id),
  duracion: text(row.duracion),
  modalidad: text(row.modalidad, 'En línea'),
  facilitador: text(row.facilitador),
  contenidoTematico: parseJsonArray(row.contenido_tematico),
  fechaEmision: text(row.fecha_emision),
  url: optionalText(row.url),
});

export const mapResena = (row: DbRow): JsonObject => ({
  id: toId(row.id),
  usuarioId: toId(row.usuario_id),
  cursoId: toId(row.curso_id),
  calificacion: toNumber(row.calificacion),
  comentario: optionalText(row.comentario),
  nombreUsuario: optionalText(row.nombre_usuario),
  fechaCreacion: text(row.fecha_creacion),
  fechaActualizacion: text(row.fecha_actualizacion),
});

export const mapPago = (row: DbRow): JsonObject => ({
  id: toId(row.id),
  inscripcionId: optionalId(row.inscripcion_id),
  usuarioId: toId(row.usuario_id),
  cursoId: toId(row.curso_id),
  monto: toNumber(row.monto),
  moneda: text(row.moneda, 'USD'),
  metodo: text(row.metodo, 'tarjeta'),
  estado: text(row.estado, 'pendiente'),
  referencia: optionalText(row.referencia),
  fechaPago: optionalText(row.fecha_pago),
  fechaCreacion: text(row.fecha_creacion),
  fechaActualizacion: text(row.fecha_actualizacion),
});

export const normalizeValue = (value: unknown): string | number | null => {
  if (value === undefined || value === null) return null;
  if (typeof value === 'number' || typeof value === 'string') return value;
  return toTrimmedString(value) || null;
};
