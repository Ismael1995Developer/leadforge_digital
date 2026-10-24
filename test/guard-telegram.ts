/**
 * Nenhum teste fala com a Bot API REAL do Telegram — mesma lógica de
 * `guard-smtp.ts`, em duas travas independentes:
 *
 *   1. Ambiente (`neutralizeTelegram`): `TELEGRAM_BOT_TOKEN` DEFINIDO e
 *      vazio. Definido porque o Prisma não sobrescreve variável que já existe
 *      — é isso que impede o `.env` do desenvolvedor de trazer o token real.
 *   2. Código (`Back_end/src/lib/telegram/bot-api.ts`): num processo do Vitest, a
 *      chamada sem transporte injetado (`fetchImpl`) é recusada antes de
 *      abrir conexão com `api.telegram.org`.
 *
 * E a checagem: toda chamada barrada fica registrada, e o setup reprova o
 * teste que chegou à Bot API sem injetar transporte nem mockar o cliente.
 * Teste que PROVA a trava consome o registro com `takeTelegramGuardAttempts()`.
 */

import { takeTelegramGuardAttempts } from "@backend/lib/telegram/bot-api";

export function neutralizeTelegram(env: NodeJS.ProcessEnv): void {
  env.TELEGRAM_BOT_TOKEN = "";
}

export function assertNoTelegramGuardAttempts(where: string): void {
  const attempts = takeTelegramGuardAttempts();
  if (attempts.length === 0) return;
  throw new Error(
    `[telegram-guard] ${where} chegou à Bot API real sem transporte injetado ` +
      `(${[...new Set(attempts)].join(", ")}). Injete fetchImpl ou mocke ` +
      `"@backend/lib/telegram/bot-api".`,
  );
}
