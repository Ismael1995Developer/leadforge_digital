/**
 * Helpers de data puros — sem Prisma, sem auth, sem `next/headers`, sem
 * `server-only`, sem dependência de domínio. Importável tanto por código
 * server quanto por componente `"use client"`.
 */

/**
 * Meia-noite LOCAL de `date` (ou de agora, se omitido). Nunca muta o
 * argumento recebido — sempre clona antes de zerar a hora, pra quem chama
 * poder reutilizar o `Date` original com segurança depois.
 */
export function startOfDay(date: Date = new Date()): Date {
  const d = new Date(date);
  d.setHours(0, 0, 0, 0);
  return d;
}
