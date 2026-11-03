/**
 * Adaptador GramJS (`telegram`, MTProto) do contrato `TgClientPort`. Único
 * arquivo que importa a biblioteca — e só por import dinâmico, chamado
 * quando o módulo está ligado, para o gateway do WhatsApp não carregar o
 * GramJS (nem a memória dele) sem necessidade.
 *
 * GramJS 2.26.22 está arquivado pelos mantenedores (o fork ativo é
 * `teleproto`); a escolha e o motivo estão na Feature-010.
 */

import {
  classifyTelegramError,
  TgClientError,
  type QrLoginHandlers,
  type TgClientFactory,
  type TgClientPort,
  type TgUser,
} from "./client-port";

interface ApiCredentials {
  apiId: number;
  apiHash: string;
}

export function createGramJsFactory(creds: ApiCredentials): TgClientFactory {
  return async (session: string): Promise<TgClientPort> => {
    const { TelegramClient, Api } = await import("telegram");
    const { StringSession } = await import("telegram/sessions");
    const { Logger, LogLevel } = await import("telegram/extensions/Logger");

    const client = new TelegramClient(
      new StringSession(session),
      creds.apiId,
      creds.apiHash,
      {
        connectionRetries: 3,
        // FLOOD_WAIT volta como erro em vez de o GramJS dormir calado: a
        // tela mostra quanto tempo esperar.
        floodSleepThreshold: 0,
        deviceModel: "LeadForge",
        appVersion: "1.0",
        // Sem log do GramJS: as mensagens dele podem carregar dados do pedido.
        baseLogger: new Logger(LogLevel.NONE),
      },
    );

    const toUser = (u: unknown): TgUser => {
      const user = u as {
        id?: { toString(): string };
        firstName?: string;
        lastName?: string;
        username?: string;
      };
      const name = [user.firstName, user.lastName].filter(Boolean).join(" ");
      return {
        id: user.id?.toString() ?? "",
        name: name || user.username || "Conta do Telegram",
        ...(user.username ? { username: user.username } : {}),
      };
    };

    const call = async <T>(fn: () => Promise<T>): Promise<T> => {
      try {
        return await fn();
      } catch (err) {
        throw classifyTelegramError(err);
      }
    };

    return {
      connect: () => call(() => client.connect().then(() => undefined)),

      loginWithQr: (handlers: QrLoginHandlers) =>
        call(async () => {
          // O GramJS troca o erro original por "AUTH_USER_CANCEL" quando o
          // `onError` manda parar; guardamos o real para devolver o motivo.
          let lastError: unknown;
          try {
            const user = await client.signInUserWithQrCode(
              { apiId: creds.apiId, apiHash: creds.apiHash },
              {
                qrCode: async ({ token, expires }) => {
                  handlers.onQr(token, expires * 1000);
                },
                password: () => handlers.password(),
                onError: async (err) => {
                  lastError = err;
                  if (classifyTelegramError(err).code === "PASSWORD_INVALID") {
                    handlers.onPasswordInvalid();
                    return false; // pede a senha de novo
                  }
                  return true;
                },
              },
            );
            return toUser(user);
          } catch (err) {
            throw lastError ?? err;
          }
        }),

      getMe: () => call(async () => toUser(await client.getMe())),

      logOut: () =>
        call(async () => {
          await client.invoke(new Api.auth.LogOut());
        }),

      saveSession: () => {
        const saved = (client.session as { save(): unknown }).save();
        if (typeof saved !== "string" || !saved) {
          throw new TgClientError("UNKNOWN");
        }
        return saved;
      },

      destroy: async () => {
        try {
          await client.destroy();
        } catch {
          /* já desconectado */
        }
      },
    };
  };
}
