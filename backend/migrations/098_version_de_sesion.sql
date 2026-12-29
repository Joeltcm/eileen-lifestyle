-- Cambiar la contraseña cierra las sesiones abiertas en otros aparatos (v396). La sesión guarda la versión con la que se firmó; si la cuenta sube de versión, deja de valer.
-- Todas empiezan en 0: nadie tiene que volver a entrar por esta migración.
ALTER TABLE users ADD COLUMN IF NOT EXISTS session_version integer NOT NULL DEFAULT 0;
