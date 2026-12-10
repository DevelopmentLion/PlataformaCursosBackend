-- Permite que el docente decida si un contenido (sobre todo PDF) se puede
-- descargar. Por defecto se mantiene la descarga habilitada para no romper
-- los recursos existentes.
ALTER TABLE contenido_lecciones
  ADD COLUMN descargable INTEGER NOT NULL DEFAULT 1
  CHECK (descargable IN (0, 1));
