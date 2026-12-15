/**
 * Os e-mails das intakes da Ultratech interpolam o que veio do formulário do
 * site. Valor externo precisa sair escapado: ninguém injeta link, imagem ou
 * HTML na caixa da Ultratech nem na confirmação mandada ao cliente.
 */

import { describe, expect, it } from "vitest";
import {
  servicoClientConfirmationEmail,
  servicoUltratechNotificationEmail,
} from "./servico-emails";
import {
  clientConfirmationEmail,
  ultratechNotificationEmail,
} from "./solar-emails";
import {
  planoPaymentConfirmationEmail,
  planoUltratechNotificationEmail,
} from "./solar-plano-emails";

const XSS =
  '<img src=x onerror=alert(1)><a href="https://phishing.exemplo.test">x</a>';

function semHtmlInjetado(html: string) {
  expect(html).not.toContain("<img src=x");
  expect(html).not.toContain('<a href="https://phishing');
  expect(html).toContain("&lt;img src=x");
}

describe("escape nos e-mails das intakes da Ultratech", () => {
  it("serviço (cliente e aviso interno)", () => {
    const input = {
      nome: XSS,
      whatsapp: XSS,
      email: "cliente@exemplo.test",
      servicoId: "desconhecido",
      servico: XSS,
      mensagem: XSS,
    };
    const result = {
      clientId: "c",
      projectId: "p",
      projectTitle: XSS,
      servicoLabel: XSS,
    };
    semHtmlInjetado(servicoClientConfirmationEmail(input, result));
    semHtmlInjetado(servicoUltratechNotificationEmail(input, result));
  });

  it("projeto de microgeração (cliente e aviso interno)", () => {
    const input = {
      nome: XSS,
      whatsapp: XSS,
      email: "cliente@exemplo.test",
      uc: XSS,
      observacoes: XSS,
      modeloModulo: XSS,
    };
    const result = {
      clientId: "c",
      projectId: "p",
      projectTitle: XSS,
      concessionariaNome: null,
      documentsSaved: 0,
      valorDevido: 0,
    };
    semHtmlInjetado(clientConfirmationEmail(input, result));
    semHtmlInjetado(ultratechNotificationEmail(input, result));
  });

  it("pagamento de plano (cliente e aviso interno)", () => {
    const d = {
      nome: XSS,
      whatsapp: XSS,
      plano: XSS,
      ciclo: "mensal",
      valor: 690,
    };
    semHtmlInjetado(planoPaymentConfirmationEmail(d));
    semHtmlInjetado(
      planoUltratechNotificationEmail({
        ...d,
        email: "cliente@exemplo.test",
        clientId: "c",
      }),
    );
  });

  it("texto comum sai igual", () => {
    const html = servicoClientConfirmationEmail(
      {
        nome: "Maria Souza",
        whatsapp: "54999990000",
        email: "m@exemplo.test",
        servicoId: "termografia",
        servico: "Termografia",
      },
      {
        clientId: "c",
        projectId: "p",
        projectTitle: "t",
        servicoLabel: "Laudo de Termografia",
      },
    );
    expect(html).toContain("<strong>Maria Souza</strong>");
    expect(html).toContain("<strong>Laudo de Termografia</strong>");
  });
});
