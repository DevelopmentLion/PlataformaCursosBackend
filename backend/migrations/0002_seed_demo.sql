-- ============================================================
-- Datos de demostración de EDUNOVA
--
-- Contraseña para todas las cuentas demo: edunova123
--
-- Este archivo es idempotente: usa INSERT OR IGNORE con IDs fijos
-- para que puedas ejecutarlo varias veces sin duplicar registros.
-- ============================================================

PRAGMA foreign_keys = ON;

-- ------------------------------------------------------------
-- Usuarios
-- ------------------------------------------------------------

INSERT OR IGNORE INTO usuarios
  (id, email, password_hash, email_verificado, nombres, apellidos, avatar_url, rol, estado, fecha_registro)
VALUES
  (0, 'admin@plataforma.com', 'pbkdf2$sha256$100000$5SPvuY4mI38gaHg7QFAFbA==$9bLW75jwyebMLlZoJG8srHGl17KHZnjL8/e4AHYMxeY=', 1, 'Super', 'Admin', 'https://images.unsplash.com/photo-1518791841217-8f162f221734?w=150&h=150&fit=crop', 'super_admin', 'activo', '2026-01-10T10:00:00.000Z'),
  (1, 'docente1@plataforma.com', 'pbkdf2$sha256$100000$5SPvuY4mI38gaHg7QFAFbA==$9bLW75jwyebMLlZoJG8srHGl17KHZnjL8/e4AHYMxeY=', 1, 'Juan', 'Pérez', 'https://images.unsplash.com/photo-157415863266-57b8c7739499?w=150&h=150&fit=crop', 'instructor', 'activo', '2026-01-10T10:00:00.000Z'),
  (2, 'docente2@plataforma.com', 'pbkdf2$sha256$100000$5SPvuY4mI38gaHg7QFAFbA==$9bLW75jwyebMLlZoJG8srHGl17KHZnjL8/e4AHYMxeY=', 1, 'María', 'García', 'https://images.unsplash.com/photo-1514888286974-6c03e2ca1dba?w=150&h=150&fit=crop', 'instructor', 'activo', '2026-01-10T10:00:00.000Z'),
  (3, 'docente3@plataforma.com', 'pbkdf2$sha256$100000$5SPvuY4mI38gaHg7QFAFbA==$9bLW75jwyebMLlZoJG8srHGl17KHZnjL8/e4AHYMxeY=', 1, 'Carlos', 'Rodríguez', 'https://images.unsplash.com/photo-1534361960057-19889db9621e?w=150&h=150&fit=crop', 'instructor', 'activo', '2026-01-10T10:00:00.000Z'),
  (4, 'alumno1@plataforma.com', 'pbkdf2$sha256$100000$5SPvuY4mI38gaHg7QFAFbA==$9bLW75jwyebMLlZoJG8srHGl17KHZnjL8/e4AHYMxeY=', 1, 'Pedro', 'Sánchez', 'https://images.unsplash.com/photo-1507146426996-ef05306b995a?w=150&h=150&fit=crop', 'student', 'activo', '2026-01-10T10:00:00.000Z'),
  (5, 'alumno2@plataforma.com', 'pbkdf2$sha256$100000$5SPvuY4mI38gaHg7QFAFbA==$9bLW75jwyebMLlZoJG8srHGl17KHZnjL8/e4AHYMxeY=', 1, 'Ana', 'Martínez', 'https://images.unsplash.com/photo-1437622368312-923d51190f1e?w=150&h=150&fit=crop', 'student', 'activo', '2026-01-10T10:00:00.000Z'),
  (6, 'alumno3@plataforma.com', 'pbkdf2$sha256$100000$5SPvuY4mI38gaHg7QFAFbA==$9bLW75jwyebMLlZoJG8srHGl17KHZnjL8/e4AHYMxeY=', 1, 'Luis', 'Fernández', 'https://images.unsplash.com/photo-142508266369-366e49d79df6?w=150&h=150&fit=crop', 'student', 'activo', '2026-01-10T10:00:00.000Z'),
  (7, 'docente4@plataforma.com', 'pbkdf2$sha256$100000$5SPvuY4mI38gaHg7QFAFbA==$9bLW75jwyebMLlZoJG8srHGl17KHZnjL8/e4AHYMxeY=', 1, 'Ana', 'Martínez', 'https://images.unsplash.com/photo-1437622368312-923d51190f1e?w=150&h=150&fit=crop', 'instructor', 'activo', '2026-01-10T10:00:00.000Z');

INSERT OR IGNORE INTO alumnos (usuario_id) VALUES (4), (5), (6);

INSERT OR IGNORE INTO instructores
  (usuario_id, titulo_academico, especializacion, institucion, biografia, ubicacion)
VALUES
  (1, 'Ingeniero en Sistemas', 'Desarrollo Web', 'EDUNOVA', 'Experto en desarrollo web con 10 años de experiencia', 'Ciudad de México'),
  (2, 'Maestra en Ciencia de Datos', 'Data Science', 'EDUNOVA', 'Especialista en Data Science y Machine Learning', 'Guadalajara'),
  (3, 'Licenciado en Diseño', 'UI/UX', 'EDUNOVA', 'Profesor de diseño UI/UX y Figma', 'Monterrey'),
  (7, 'Licenciada en Diseño', 'UI/UX', 'EDUNOVA', 'Facilitadora de diseño de interfaces y prototipado', 'Puebla');

-- ------------------------------------------------------------
-- Cursos
-- ------------------------------------------------------------

INSERT OR IGNORE INTO cursos
  (id, titulo, descripcion, descripcion_larga, portada_url, instructor_id, precio, nivel, categoria, idioma, duracion, bestseller, modalidad, estado, fecha_creacion)
VALUES
  (1, 'Desarrollo Web Completo 2024: De Cero a Experto',
   'Aprende HTML, CSS, JavaScript, React, Node.js y más. Conviértete en un desarrollador web full-stack.',
   'Este curso está diseñado para llevarte desde los conceptos básicos hasta un nivel avanzado. Aprenderás a través de ejemplos prácticos y proyectos reales que podrás agregar a tu portafolio.',
   'https://images.unsplash.com/photo-1498050108023-c5249f4df085?w=400&h=225&fit=crop',
   1, 19.99, 'Beginner', 'Desarrollo Web', 'Español', '42h total', 1, 'En línea', 'publicado', '2026-01-10T10:00:00.000Z'),
  (2, 'Python para Data Science y Machine Learning',
   'Domina Python, Pandas, NumPy, Matplotlib, Scikit-Learn y más para análisis de datos.',
   'Domina Python, Pandas, NumPy, Matplotlib, Scikit-Learn y más para análisis de datos. Aprenderás con ejemplos prácticos y proyectos reales.',
   'https://images.unsplash.com/photo-1526374965328-7f61d4dc18c5?w=400&h=225&fit=crop',
   2, 24.99, 'Intermediate', 'Data Science', 'Español', '38h total', 1, 'En línea', 'publicado', '2026-01-10T10:00:00.000Z'),
  (3, 'React.js - El Curso Completo 2024',
   'Aprende React desde cero. Hooks, Redux, Next.js y mejores prácticas.',
   'Aprende React desde cero. Hooks, Redux, Next.js y mejores prácticas. Este curso te llevará desde los conceptos básicos hasta un nivel avanzado.',
   'https://images.unsplash.com/photo-1633356122544-f134324a6cee?w=400&h=225&fit=crop',
   3, 14.99, 'Intermediate', 'Desarrollo Web', 'Español', '28h total', 0, 'En línea', 'publicado', '2026-01-10T10:00:00.000Z'),
  (4, 'Diseño UI/UX con Figma - Curso Práctico',
   'Aprende a diseñar interfaces de usuario modernas y experiencias de usuario increíbles.',
   'Aprende a diseñar interfaces de usuario modernas y experiencias de usuario increíbles con Figma.',
   'https://images.unsplash.com/photo-1561070791-2526d30994b5?w=400&h=225&fit=crop',
   7, 12.99, 'Beginner', 'Diseño', 'Español', '18h total', 0, 'En línea', 'publicado', '2026-01-10T10:00:00.000Z');

-- ------------------------------------------------------------
-- Objetivos de aprendizaje
-- ------------------------------------------------------------

INSERT OR IGNORE INTO objetivos_curso (id, curso_id, descripcion, orden) VALUES
  (1, 1, 'Desarrollar aplicaciones web modernas', 0),
  (2, 1, 'Dominar las mejores prácticas', 1),
  (3, 1, 'Construir proyectos reales', 2),
  (4, 1, 'Entender conceptos avanzados', 3),
  (5, 1, 'Aplicar patrones de diseño', 4),
  (6, 2, 'Dominar Python para análisis de datos', 0),
  (7, 2, 'Manipular datos con Pandas y NumPy', 1),
  (8, 2, 'Construir modelos de Machine Learning', 2),
  (9, 2, 'Visualizar datos con Matplotlib', 3),
  (10, 3, 'Comprender los fundamentos de React', 0),
  (11, 3, 'Dominar Hooks y el ciclo de vida', 1),
  (12, 3, 'Implementar Redux para gestión de estado', 2),
  (13, 3, 'Construir aplicaciones con Next.js', 3),
  (14, 4, 'Dominar la interfaz de Figma', 0),
  (15, 4, 'Crear diseños responsivos', 1),
  (16, 4, 'Aplicar principios de diseño', 2),
  (17, 4, 'Prototipar interacciones', 3);

-- ------------------------------------------------------------
-- Secciones
-- ------------------------------------------------------------

INSERT OR IGNORE INTO secciones (id, curso_id, titulo, duracion, orden) VALUES
  (1, 1, 'Introducción y fundamentos', '45min', 0),
  (2, 1, 'HTML y CSS', '2h', 1),
  (3, 1, 'JavaScript', '4h', 2),
  (4, 1, 'React', '3.5h', 3),
  (5, 2, 'Introducción y fundamentos', '45min', 0),
  (6, 2, 'Python Básico', '3h', 1),
  (7, 2, 'Pandas y NumPy', '4h', 2),
  (8, 2, 'Machine Learning', '5h', 3),
  (9, 3, 'Introducción a React', '2h', 0),
  (10, 3, 'Hooks', '3h', 1),
  (11, 3, 'Redux', '2.5h', 2),
  (12, 3, 'Next.js', '4h', 3),
  (13, 4, 'Introducción a Figma', '1.5h', 0),
  (14, 4, 'Diseño de interfaces', '3h', 1),
  (15, 4, 'Prototipado', '2h', 2);

-- ------------------------------------------------------------
-- Inscripciones
-- ------------------------------------------------------------

INSERT OR IGNORE INTO inscripciones
  (id, usuario_id, curso_id, estado, progreso, fecha_inscripcion, fecha_completado, ultimo_acceso, fecha_actualizacion)
VALUES
  (1, 4, 1, 'activa', 45, '2026-01-15T10:00:00.000Z', NULL, '2026-02-01T10:00:00.000Z', '2026-02-01T10:00:00.000Z'),
  (2, 4, 2, 'activa', 20, '2026-01-15T10:00:00.000Z', NULL, '2026-02-01T10:00:00.000Z', '2026-02-01T10:00:00.000Z'),
  (3, 4, 4, 'completada', 100, '2026-01-15T10:00:00.000Z', '2026-02-20T18:30:00.000Z', '2026-02-20T18:30:00.000Z', '2026-02-20T18:30:00.000Z'),
  (4, 5, 3, 'activa', 30, '2026-01-15T10:00:00.000Z', NULL, '2026-02-01T10:00:00.000Z', '2026-02-01T10:00:00.000Z'),
  (5, 5, 1, 'completada', 100, '2026-01-15T10:00:00.000Z', '2026-02-20T18:30:00.000Z', '2026-02-20T18:30:00.000Z', '2026-02-20T18:30:00.000Z'),
  (6, 6, 1, 'activa', 80, '2026-01-15T10:00:00.000Z', NULL, '2026-02-01T10:00:00.000Z', '2026-02-01T10:00:00.000Z'),
  (7, 6, 2, 'activa', 60, '2026-01-15T10:00:00.000Z', NULL, '2026-02-01T10:00:00.000Z', '2026-02-01T10:00:00.000Z'),
  (8, 6, 3, 'activa', 45, '2026-01-15T10:00:00.000Z', NULL, '2026-02-01T10:00:00.000Z', '2026-02-01T10:00:00.000Z');

-- ------------------------------------------------------------
-- Recursos
-- ------------------------------------------------------------

INSERT OR IGNORE INTO recursos
  (id, curso_id, subido_por, tipo, titulo, nombre_archivo, url, tamano_archivo, fecha_subida)
VALUES
  (1, 1, 1, 'video', 'Introducción a React', 'intro-react.mp4', 'https://www.w3schools.com/html/mov_bbb.mp4', '15.2 MB', '2026-01-15T10:00:00.000Z'),
  (2, 1, 1, 'pdf', 'Guía de React Hooks', 'react-hooks-guide.pdf', '#', '2.5 MB', '2026-01-15T10:00:00.000Z'),
  (3, 1, 1, 'image', 'Diagrama de Componentes', 'components-diagram.png', 'https://images.unsplash.com/photo-1555066933-4365d14eda8c?w=800', '1.8 MB', '2026-01-15T10:00:00.000Z'),
  (4, 2, 2, 'pdf', 'Documentación de TypeScript', 'typescript-docs.pdf', '#', '5.4 MB', '2026-01-15T10:00:00.000Z'),
  (5, 2, 2, 'video', 'Tutorial de Node.js', 'node-tutorial.mp4', 'https://www.w3schools.com/html/mov_bbb.mp4', '3.1 MB', '2026-01-15T10:00:00.000Z');

-- ------------------------------------------------------------
-- Reseñas de ejemplo
-- ------------------------------------------------------------

INSERT OR IGNORE INTO resenas (id, usuario_id, curso_id, calificacion, comentario, fecha_creacion) VALUES
  (1, 4, 1, 5, 'Excelente curso, muy completo y bien explicado.', '2026-02-10T10:00:00.000Z'),
  (2, 5, 1, 5, 'Aprendí muchísimo. Las secciones son claras.', '2026-02-12T10:00:00.000Z'),
  (3, 6, 1, 4, 'Buen contenido y ejemplos prácticos.', '2026-02-14T10:00:00.000Z'),
  (4, 5, 3, 4, 'Muy buen curso de React.', '2026-02-15T10:00:00.000Z');

-- ------------------------------------------------------------
-- Constancias de demostración
-- ------------------------------------------------------------

INSERT OR IGNORE INTO certificados
  (id, inscripcion_id, usuario_id, curso_id, codigo, nombre_completo, curso_titulo,
   url, duracion, modalidad, facilitador, contenido_tematico, fecha_emision)
VALUES
  (1, 5, 5, 1, 'EDU-2026-1-ANA001', 'Ana Martínez',
   'Desarrollo Web Completo 2024: De Cero a Experto', NULL, '42h total', 'En línea',
   'Juan Pérez',
   '["Introducción y fundamentos","HTML y CSS","JavaScript","React"]',
   '2026-02-20T18:30:00.000Z'),
  (2, 3, 4, 4, 'EDU-2026-4-PED001', 'Pedro Sánchez',
   'Diseño UI/UX con Figma - Curso Práctico', NULL, '18h total', 'En línea',
   'Ana Martínez',
   '["Introducción a Figma","Diseño de interfaces","Prototipado"]',
   '2026-02-20T18:30:00.000Z');
