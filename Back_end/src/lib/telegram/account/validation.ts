import { z } from "zod";

/** Senha de duas etapas do Telegram: repassada uma vez ao gateway, nunca guardada. */
export const telegramPasswordSchema = z.object({
  password: z
    .string({ error: "Informe a senha de duas etapas." })
    .min(1, "Informe a senha de duas etapas.")
    .max(256, "Senha longa demais."),
});

export type TelegramPasswordInput = z.infer<typeof telegramPasswordSchema>;

/** Uma ação de envio. A chave impede o duplo clique de mandar de novo. */
export const telegramSendSchema = z.object({
  text: z
    .string({ error: "Escreva a mensagem." })
    .trim()
    .min(1, "Escreva a mensagem.")
    .max(4096, "Mensagem longa demais."),
  idempotencyKey: z.string().uuid("Identificador de envio inválido."),
});
