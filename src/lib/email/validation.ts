/**
 * Validação do envio de e-mail "livre" do painel (`notification`/`custom`
 * em POST /api/email/send). A rota exige sessão para chegar aqui (ver
 * route.ts) — este schema só garante formato/tamanho, e que nenhum campo
 * usado como cabeçalho SMTP (`subject`, `replyTo`, cada endereço de `to`)
 * carregue CR/LF. `to`/`replyTo` já ficam protegidos contra CR/LF pelo
 * próprio `.email()` (formato de e-mail não admite quebra de linha) —
 * `subject` é texto livre, por isso ganha a checagem explícita.
 */
import { z } from "zod";

const MAX_RECIPIENTS = 25;
const MAX_BODY_LENGTH = 200_000; // ~200KB — generoso pra qualquer e-mail real

const noHeaderInjection = (v: string) => !/[\r\n]/.test(v);

const emailField = z
  .string()
  .trim()
  .toLowerCase()
  .email("E-mail inválido")
  .max(254);

export const panelEmailSchema = z
  .object({
    to: z.union([
      emailField,
      z
        .array(emailField)
        .min(1, "Informe ao menos um destinatário")
        .max(
          MAX_RECIPIENTS,
          `Máximo de ${MAX_RECIPIENTS} destinatários por envio`,
        ),
    ]),
    subject: z
      .string()
      .trim()
      .min(1, "Assunto não informado")
      .max(200, "Assunto excede o tamanho máximo permitido")
      .refine(noHeaderInjection, "Assunto não pode conter quebra de linha"),
    html: z
      .string()
      .trim()
      .min(1, "HTML do e-mail não informado")
      .max(MAX_BODY_LENGTH, "Conteúdo excede o tamanho máximo permitido")
      .optional(),
    data: z.unknown().optional(),
    replyTo: emailField.optional(),
  })
  .refine(
    (v) =>
      v.data === undefined || JSON.stringify(v.data).length <= MAX_BODY_LENGTH,
    {
      message: "Payload de dados excede o tamanho máximo permitido",
      path: ["data"],
    },
  );

export type PanelEmailInput = z.infer<typeof panelEmailSchema>;
