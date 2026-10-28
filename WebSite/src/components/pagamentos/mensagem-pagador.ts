/**
 * Mensagem para o pagador a partir do `detail` que `/api/pagamentos/criar`
 * devolve quando o Mercado Pago recusa (ex.: "PAY01…: rejected_by_issuer").
 * O código técnico ia direto para a tela do cliente; aqui vira uma frase que
 * diz o que fazer. O `detail` cru continua no console para diagnóstico.
 *
 * Requisito "response_messages" da Qualidade da integração do MP.
 */

const MENSAGENS: { codigos: RegExp; mensagem: string }[] = [
  {
    codigos: /insufficient_amount/,
    mensagem:
      "Saldo ou limite insuficiente. Tente outro cartão ou pague com Pix ou boleto.",
  },
  {
    codigos: /bad_filled|invalid_card|invalid_security_code|invalid_expiration/,
    mensagem:
      "Confira os dados do cartão: número, validade e código de segurança.",
  },
  {
    codigos: /invalid_installments/,
    mensagem:
      "Esse número de parcelas não está disponível para este cartão. Escolha outro.",
  },
  {
    codigos: /card_disabled/,
    mensagem:
      "O cartão está bloqueado ou inativo. Ative com o seu banco ou use outro cartão.",
  },
  {
    codigos: /max_attempts/,
    mensagem:
      "Limite de tentativas com este cartão atingido. Use outro cartão ou outro meio de pagamento.",
  },
  {
    codigos: /duplicated_payment/,
    mensagem:
      "Já existe um pagamento igual em processamento. Aguarde alguns minutos antes de tentar de novo.",
  },
  {
    codigos: /high_risk|fraud|blacklist/,
    mensagem:
      "Não conseguimos aprovar este pagamento por segurança. Tente outro meio de pagamento.",
  },
  {
    codigos:
      /rejected_by_issuer|call_for_authorize|rejected_by_bank|other_reason/,
    mensagem:
      "O banco emissor recusou o pagamento. Use outro cartão ou fale com o seu banco.",
  },
  {
    codigos: /expired/,
    mensagem: "O prazo deste pagamento expirou. Gere um novo pagamento.",
  },
];

const PADRAO =
  "Não foi possível processar o pagamento. Tente novamente ou use outro meio de pagamento.";

export function mensagemParaPagador(resposta: {
  error?: string;
  detail?: string;
}): string {
  const detail = resposta.detail?.toLowerCase();
  if (detail) {
    return MENSAGENS.find((m) => m.codigos.test(detail))?.mensagem ?? PADRAO;
  }
  // Sem `detail`, o `error` vem do nosso backend e já é texto para o cliente
  // (ex.: "Muitas tentativas…", "Cobrança indisponível").
  return resposta.error || PADRAO;
}
