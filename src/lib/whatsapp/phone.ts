/**
 * Normalização de telefone BR → número pronto pro `checkNumber`/`sendMessage`
 * do gateway (que espera DDI+DDD+número, sem símbolos). Usado pelo botão
 * "Enviar WhatsApp" do CRM (CRM Fase 3, §4) — contatos/clientes guardam o
 * número em formatos diferentes (dígitos puros ou mascarado), então a
 * normalização sempre limpa antes de decidir o DDI.
 */

/** Remove máscara e garante o DDI 55 (Brasil) quando ausente. */
export function toWhatsAppNumber(raw: string): string | null {
  const digits = raw.replace(/\D/g, "");
  if (!digits) return null;
  // 10-11 dígitos = DDD + número, sem DDI (padrão de CrmContact.whatsapp/Client.whatsapp).
  if (digits.length === 10 || digits.length === 11) return `55${digits}`;
  // 12-13 dígitos já com "55" na frente.
  if (
    (digits.length === 12 || digits.length === 13) &&
    digits.startsWith("55")
  ) {
    return digits;
  }
  return digits.length >= 10 ? digits : null;
}
