import pino from "pino";
import { env } from "./env";

const isDev = process.env.NODE_ENV !== "production";

/** Logger da aplicação (eventos de sessão, HTTP, erros). */
export const logger = pino({
  level: env.logLevel,
  ...(isDev
    ? {
        transport: {
          target: "pino-pretty",
          options: { colorize: true, translateTime: "SYS:HH:MM:ss" },
        },
      }
    : {}),
});

/** Logger separado (e silencioso por padrão) para os internos ruidosos do Baileys. */
export const baileysLogger = pino({ level: env.baileysLogLevel });
