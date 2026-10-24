/**
 * Vínculo `User` ↔ Telegram `chatId` (Fase 14) — só a identidade; o envio
 * pelo canal mora em `lib/notificacoes/telegramDispatch.ts`. Mesma disciplina segura de
 * `lib/auth/reset.ts` (só o HASH do código fica gravado; o valor cru só
 * existe na resposta HTTP que o dono autenticado recebe uma vez).
 *
 * `chatId` é a ÚNICA identidade confiável — nome/@username do Telegram nunca
 * são aceitos como prova de nada (podem ser trocados livremente pelo próprio
 * usuário do Telegram). A prova de posse é o código: só quem está autenticado
 * no LeadForge consegue GERAR um código, e só quem consegue mandar esse
 * código exato pro bot (ou seja, quem está na conversa daquele chatId)
 * consegue CONSUMI-lo.
 */

import crypto from "crypto";
import { prisma } from "@backend/lib/prisma";
import { Prisma } from "@prisma/client";

const CODE_TTL_MS = 10 * 60 * 1000; // 10 minutos — código curto, não é e-mail
const CODE_LENGTH = 6;
/** Colisão de hash entre o código novo e um código ainda ativo de OUTRO
 *  usuário — praticamente nunca acontece (10^6 códigos, poucos ativos ao
 *  mesmo tempo), mas trata gerando outro em vez de falhar a requisição. */
const MAX_GENERATE_RETRIES = 5;

// ---------------------------------------------------------------------------
// Rate limit por chat (Fase 15) — força bruta contra QUALQUER código válido
// de QUALQUER usuário. `attempts` em TelegramLinkToken não serve pra isso
// (um código adivinhado errado nunca bate com nenhuma linha, não há o que
// incrementar) — a origem real da tentativa é o `chatId` de quem está
// mandando `/vincular` pro bot, então é ele que precisa ser limitado.
// Persistente (TelegramChatRateLimit), não o limitador em memória de
// lib/rate-limit.ts — o callback vem do N8N, e um restart de container não
// pode resetar a proteção.
// ---------------------------------------------------------------------------

export const CHAT_RATE_LIMIT_MAX = 5;
export const CHAT_RATE_LIMIT_WINDOW_MS = 10 * 60 * 1000; // 10 minutos

/** true = chat já esgotou as tentativas dentro da janela atual (ainda não expirada). */
async function isChatRateLimited(
  tx: Prisma.TransactionClient,
  chatId: string,
): Promise<boolean> {
  const row = await tx.telegramChatRateLimit.findUnique({ where: { chatId } });
  if (!row) return false;
  const windowExpired =
    Date.now() - row.windowStart.getTime() > CHAT_RATE_LIMIT_WINDOW_MS;
  if (windowExpired) return false; // janela venceu — libera (reseta na próxima falha)
  return row.failCount >= CHAT_RATE_LIMIT_MAX;
}

/** Registra 1 falha do chat — abre uma janela nova se a anterior já expirou. */
async function recordChatFailure(
  tx: Prisma.TransactionClient,
  chatId: string,
): Promise<void> {
  const existing = await tx.telegramChatRateLimit.findUnique({
    where: { chatId },
  });
  const windowExpired =
    !existing ||
    Date.now() - existing.windowStart.getTime() > CHAT_RATE_LIMIT_WINDOW_MS;

  if (windowExpired) {
    await tx.telegramChatRateLimit.upsert({
      where: { chatId },
      create: { chatId, failCount: 1, windowStart: new Date() },
      update: { failCount: 1, windowStart: new Date() },
    });
  } else {
    await tx.telegramChatRateLimit.update({
      where: { chatId },
      data: { failCount: { increment: 1 } },
    });
  }
}

/** Um vínculo bem-sucedido zera o contador do chat — não carrega penalidade. */
async function resetChatFailures(
  tx: Prisma.TransactionClient,
  chatId: string,
): Promise<void> {
  await tx.telegramChatRateLimit.deleteMany({ where: { chatId } });
}

function hashCode(code: string): string {
  return crypto.createHash("sha256").update(code).digest("hex");
}

function randomNumericCode(length: number): string {
  const max = 10 ** length;
  return String(crypto.randomInt(0, max)).padStart(length, "0");
}

export type TelegramStatus = "CONNECTED" | "NOT_CONNECTED" | "PENDING";

export interface TelegramLinkStatus {
  status: TelegramStatus;
  /** Só presente quando PENDING — pro client mostrar a contagem regressiva. */
  expiresAt?: string;
}

/** Nunca devolve `chatId` nem o código — só o estado suficiente pra UI. */
export async function getTelegramLinkStatus(
  userId: string,
): Promise<TelegramLinkStatus> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { telegramChatId: true },
  });
  if (user?.telegramChatId) return { status: "CONNECTED" };

  const pending = await prisma.telegramLinkToken.findFirst({
    where: { userId, usedAt: null, expiresAt: { gt: new Date() } },
    orderBy: { createdAt: "desc" },
    select: { expiresAt: true },
  });
  if (pending) {
    return { status: "PENDING", expiresAt: pending.expiresAt.toISOString() };
  }
  return { status: "NOT_CONNECTED" };
}

/**
 * Gera um novo código — apaga qualquer código ainda válido do MESMO usuário
 * antes (só um vínculo ativo por usuário; "novo código invalida o
 * anterior"). O valor cru só é devolvido AQUI, uma vez; nunca fica gravado.
 */
export async function generateTelegramLinkCode(
  userId: string,
): Promise<{ code: string; expiresAt: Date }> {
  await prisma.telegramLinkToken.deleteMany({
    where: { userId, usedAt: null },
  });

  const expiresAt = new Date(Date.now() + CODE_TTL_MS);
  for (let attempt = 0; attempt < MAX_GENERATE_RETRIES; attempt++) {
    const code = randomNumericCode(CODE_LENGTH);
    try {
      await prisma.telegramLinkToken.create({
        data: { userId, tokenHash: hashCode(code), expiresAt },
      });
      return { code, expiresAt };
    } catch (err) {
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === "P2002"
      ) {
        continue; // colisão rara — tenta outro código
      }
      throw err;
    }
  }
  throw new Error(
    "Não foi possível gerar um código de vínculo único — tente novamente.",
  );
}

export type TelegramLinkFailureReason =
  | "invalid"
  | "expired"
  | "used"
  | "rate_limited"
  | "chat_already_linked";

export type TelegramLinkResult =
  /** `replay`: o MESMO chat reenviou um código que ele próprio já consumiu. */
  | { success: true; replay?: true }
  | { success: false; reason: TelegramLinkFailureReason };

/**
 * Consome o código. Dois locks consultivos, SEMPRE na mesma ordem (Fase 15.1
 * — evita deadlock entre chamadas concorrentes que peguem o chat e o token
 * em ordens diferentes):
 *
 *   1. `telegram-rate-limit:${chatId}` — serializa TODA chamada do mesmo
 *      chat (não só a leitura do contador). Sem isto, duas chamadas
 *      paralelas do mesmo chat com códigos DIFERENTES podiam ambas ler
 *      `failCount` abaixo do limite antes de qualquer uma incrementar,
 *      passando as duas — o rate limit furava sob concorrência real.
 *   2. `telegram-token:${tokenHash}` — fecha a corrida "duas chamadas
 *      concorrentes com o MESMO código" (consumo one-time).
 *
 * Mesmo padrão de `withProposalInvoiceLock`/`acquireTaskStatusLock`
 * (lib/propostas|tarefas/repository.ts — `pg_advisory_xact_lock`, dura só a
 * transação). Depois dos dois locks: consulta/reseta a janela, verifica
 * `failCount`, só então valida hash + expiração + uso do código e garante
 * que o `chatId` não pertence a OUTRO usuário — tudo numa única transação
 * ("Tudo transacional" — nunca marca usado sem vincular, nem o contrário).
 * Nunca lança por regra de negócio — o resultado tipado é que decide o que o
 * caller responde (o webhook nativo, `lib/telegram/webhook.ts`; ou a rota
 * legada do n8n, a remover).
 */
export async function consumeTelegramLinkCode(
  code: string,
  chatId: string,
): Promise<TelegramLinkResult> {
  const tokenHash = hashCode(code);

  return prisma.$transaction(
    async (tx) => {
      // 1. Lock do CHAT primeiro — serializa qualquer outra chamada do MESMO
      // chatId (rate-limit e o resto do fluxo), antes de tocar em nada.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`telegram-rate-limit:${chatId}`})::bigint)`;

      if (await isChatRateLimited(tx, chatId)) {
        return { success: false, reason: "rate_limited" };
      }

      // 2. Lock do TOKEN — fecha a corrida "duas chamadas concorrentes com o
      // MESMO código" (consumo one-time), sempre DEPOIS do lock do chat
      // (ordem fixa evita deadlock entre as duas chamadas concorrentes).
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`telegram-token:${tokenHash}`})::bigint)`;

      const token = await tx.telegramLinkToken.findUnique({
        where: { tokenHash },
      });
      if (!token) {
        await recordChatFailure(tx, chatId);
        return { success: false, reason: "invalid" };
      }
      if (token.usedAt) {
        // Reentrega do MESMO chat que já consumiu este código (o Telegram
        // repete o update quando a resposta do webhook falha; o usuário toca
        // duas vezes): o vínculo já está feito. Sucesso idempotente, sem
        // contar como tentativa errada — senão cada reentrega empurraria o
        // chat para o rate limit. Vindo de OUTRO chat, continua "used".
        const owner = await tx.user.findUnique({
          where: { id: token.userId },
          select: { telegramChatId: true },
        });
        if (owner?.telegramChatId === chatId) {
          return { success: true, replay: true };
        }
        await recordChatFailure(tx, chatId);
        return { success: false, reason: "used" };
      }
      if (token.expiresAt < new Date()) {
        await recordChatFailure(tx, chatId);
        return { success: false, reason: "expired" };
      }

      // Só observabilidade agora (ver docstring do model) — não barra mais
      // nada; quem barra força bruta é o rate limit do chat, checado acima.
      await tx.telegramLinkToken.update({
        where: { id: token.id },
        data: { attempts: { increment: 1 } },
      });

      const existingOwner = await tx.user.findUnique({
        where: { telegramChatId: chatId },
        select: { id: true },
      });
      if (existingOwner && existingOwner.id !== token.userId) {
        await recordChatFailure(tx, chatId);
        return { success: false, reason: "chat_already_linked" };
      }

      // "novo vínculo substitui somente o vínculo do próprio usuário" — este
      // update só toca a linha de `token.userId` (o dono do código), nunca um
      // userId vindo do payload do N8N (que não manda nenhum).
      await tx.user.update({
        where: { id: token.userId },
        data: { telegramChatId: chatId },
      });
      await tx.telegramLinkToken.update({
        where: { id: token.id },
        data: { usedAt: new Date() },
      });
      await resetChatFailures(tx, chatId);

      return { success: true };
    },
    { timeout: 15_000 },
  );
}

/** Desconecta — sempre pelo userId da SESSÃO autenticada (ver rota da API). */
export async function disconnectTelegram(userId: string): Promise<void> {
  await prisma.user.update({
    where: { id: userId },
    data: { telegramChatId: null },
  });
}
