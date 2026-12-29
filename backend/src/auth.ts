/**
 * Quién entra: la única comprobación de sesión de la API.
 *
 * La sesión lleva la versión (`sv`) que tenía la cuenta al firmarse. Cambiar la contraseña sube `users.session_version`, así que las sesiones
 * abiertas en otros aparatos dejan de valer al momento. Las firmadas antes de existir la versión equivalen a la 0: siguen valiendo hasta el
 * primer cambio de contraseña.
 */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { sql } from './db.js';

export type AuthUser = { sub: string; role: 'admin' | 'trainer' | 'client' | 'superadmin'; email: string; sv?: number; purpose?: string };

// 30 días, y se renueva en cada arranque de la aplicación: mientras se use, no vence.
const sessionLifetime = '30d';

export function firmarSesion(app: FastifyInstance, user: Record<string, any>) {
  return app.jwt.sign({ sub: user.id, email: user.email, role: user.role, sv: user.session_version }, { expiresIn: sessionLifetime });
}

const rechazo = (statusCode: number, mensaje: string) => Object.assign(new Error(mensaje), { statusCode });

export async function requireAuth(request: FastifyRequest) {
  await request.jwtVerify();
  const jwt = request.user as AuthUser;
  // Un token firmado para otra cosa (la conexión con Google) no es una sesión.
  if (jwt.purpose) throw rechazo(401, 'Sesión inválida');
  const [user] = await sql`SELECT role, active, session_version FROM users WHERE id = ${jwt.sub}`;
  if (!user || !user.active) throw rechazo(401, 'Cuenta desactivada');
  if (user.session_version !== (jwt.sv ?? 0)) throw rechazo(401, 'La contraseña de esta cuenta cambió. Inicia sesión nuevamente.');
  jwt.role = user.role;
  return jwt;
}

export async function requireStaff(request: FastifyRequest) {
  const user = await requireAuth(request);
  if (user.role === 'client') throw rechazo(403, 'Acceso restringido');
  return user;
}

export async function requireSuperadmin(request: FastifyRequest) {
  const user = await requireAuth(request);
  if (user.role !== 'superadmin') throw rechazo(403, 'Acceso restringido a superadmin');
  return user;
}
