/**
 * PR 5 — Qualificação comercial: o Client tem os dados jurídicos/comerciais
 * mínimos pra receber uma proposta? Função PURA (só leitura de campos já em
 * memória, sem acessar banco) — nunca confundir com `isClientBillingReady`
 * (`./blocking.ts`), que é uma regra DIFERENTE (inclui endereço, é sobre
 * cobrança/Mercado Pago) e continua intocada.
 *
 * Endereço fica de fora de propósito: hoje nada bloqueia proposta nem
 * contrato por endereço faltando (só vira placeholder no template) — ver
 * auditoria do PR 5.
 */

import type { ClientPersonType } from "@prisma/client";
import { isValidCpfCnpj } from "@backend/lib/shared/documento";
import { isValidBrPhone } from "./validation";

export type QualificationField =
  | "client"
  | "personType"
  | "cpfCnpj"
  | "companyName"
  | "email"
  | "whatsapp"
  | "contactName";

/** Rótulos PT-BR — usados tanto no checklist da UI quanto nas mensagens de
 *  erro do gate (§13: nunca o valor do campo, só o nome). */
export const QUALIFICATION_FIELD_LABELS: Record<QualificationField, string> = {
  client: "Cliente vinculado",
  personType: "Tipo de pessoa",
  cpfCnpj: "CPF/CNPJ",
  companyName: "Nome/Razão social",
  email: "E-mail",
  whatsapp: "WhatsApp",
  contactName: "Responsável",
};

export interface ClientQualificationInput {
  personType: ClientPersonType | null;
  cpfCnpj: string | null;
  companyName: string | null;
  email: string | null;
  whatsapp: string | null;
  contactName: string | null;
}

export interface ClientQualificationResult {
  qualified: boolean;
  missing: QualificationField[];
}

function isValidEmailFormat(value: string): boolean {
  // Mesma regra de formato que Client.email já usa no form do painel
  // (clientes/validation.ts `optEmail`) — não reinventa outro regex.
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());
}

/**
 * Calcula se um Client está qualificado pra receber proposta. `client: null`
 * (negócio sem cliente vinculado) sempre retorna não-qualificado, com
 * `missing: ["client"]` — quem chama decide se isso vira um erro diferente
 * ("sem cliente") ou aparece igual no checklist.
 */
export function computeClientQualification(
  client: ClientQualificationInput | null,
): ClientQualificationResult {
  if (!client) return { qualified: false, missing: ["client"] };

  const missing: QualificationField[] = [];

  if (!client.personType) missing.push("personType");
  if (
    !client.cpfCnpj ||
    !isValidCpfCnpj(client.cpfCnpj, client.personType ?? undefined)
  ) {
    missing.push("cpfCnpj");
  }
  if (!client.companyName?.trim()) missing.push("companyName");
  if (!client.email || !isValidEmailFormat(client.email)) {
    missing.push("email");
  }
  if (!client.whatsapp || !isValidBrPhone(client.whatsapp)) {
    missing.push("whatsapp");
  }
  // Responsável só é exigido pra PJ — o próprio template de contrato nunca
  // lê contactName pra PF (ver auditoria do PR 5, contratos/template.ts).
  if (client.personType === "PJ" && !client.contactName?.trim()) {
    missing.push("contactName");
  }

  return { qualified: missing.length === 0, missing };
}
