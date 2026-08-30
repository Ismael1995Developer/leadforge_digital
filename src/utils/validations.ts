import { z } from "zod";

// Usado também no servidor (POST /api/email/send, tipo "contact") — nome/
// telefone/serviço nunca viram cabeçalho SMTP, mas ainda assim não podem
// carregar CR/LF (evita quebrar a tabela do template de e-mail). `mensagem`
// fica de fora de propósito: é o único campo onde quebra de linha é
// conteúdo legítimo (mensagem de várias linhas).
const noHeaderInjection = (v: string) => !/[\r\n]/.test(v);

export const contactFormSchema = z.object({
  nome: z
    .string()
    .trim()
    .min(2, "Nome deve ter pelo menos 2 caracteres")
    .max(200, "Nome excede o tamanho máximo permitido")
    .refine(noHeaderInjection, "Nome não pode conter quebra de linha"),
  email: z.string().trim().toLowerCase().email("Email inválido").max(254),
  telefone: z
    .string()
    .trim()
    .max(40, "Telefone excede o tamanho máximo permitido")
    .refine(noHeaderInjection, "Telefone não pode conter quebra de linha")
    .optional(),
  servico: z
    .string()
    .trim()
    .min(1, "Selecione um tipo de serviço")
    .max(120, "Serviço excede o tamanho máximo permitido")
    .refine(noHeaderInjection, "Serviço não pode conter quebra de linha"),
  mensagem: z
    .string()
    .trim()
    .min(10, "Mensagem deve ter pelo menos 10 caracteres")
    .max(5000, "Mensagem excede o tamanho máximo permitido"),
});

export type ContactFormData = z.infer<typeof contactFormSchema>;
