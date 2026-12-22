import type { FastifyReply } from 'fastify';

export function sendPdf(reply: FastifyReply, buffer: Buffer, fileName: string) {
  reply.header('Content-Type', 'application/pdf');
  reply.header('Content-Disposition', `inline; filename="${fileName.replace(/[^a-zA-Z0-9._-]/g, '-')}"`);
  reply.header('Cache-Control', 'private, no-store');
  reply.header('X-Content-Type-Options', 'nosniff');
  return reply.send(buffer);
}
