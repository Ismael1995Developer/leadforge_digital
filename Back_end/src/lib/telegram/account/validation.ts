import { z } from "zod";

/** Senha de duas etapas do Telegram: repassada uma vez ao gateway, nunca guardada. */
export const telegramPasswordSchema = z.object({
  password: z
    .string({ error: "Informe a senha de duas etapas." })
    .min(1, "Informe a senha de duas etapas.")
    .max(256, "Senha longa demais."),
});

export type TelegramPasswordInput = z.infer<typeof telegramPasswordSchema>;
