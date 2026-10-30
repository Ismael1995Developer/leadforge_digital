/**
 * Ajustes HTTP do Express aplicados ao app Nest antes do `listen`/`init`.
 *
 * Separado de `main.ts` (que sobe o servidor ao ser importado) para os testes
 * de contrato montarem o app com a mesma configuração da produção.
 */

import type { NestExpressApplication } from "@nestjs/platform-express";

/**
 * Teto do corpo JSON/form. O padrão do body-parser (100 kb) recusava o lote
 * de sync do gateway do WhatsApp (até 300 mensagens com miniatura em base64)
 * e o logo em data URI — rotas que no Next não tinham limite (Bug-005).
 * Arquivo grande continua indo por multipart (`saveUpload`), não por JSON.
 */
export const LIMITE_CORPO = "10mb";

export function configurarHttp(app: NestExpressApplication): void {
  app.getHttpAdapter().getInstance().disable("x-powered-by");
  // Registrados antes do `init`: o Nest pula os parsers padrão já aplicados.
  app.useBodyParser("json", { limit: LIMITE_CORPO });
  app.useBodyParser("urlencoded", { limit: LIMITE_CORPO, extended: true });
}
