/**
 * O teste de envio é a tela onde alguém tira print para pedir ajuda.
 *
 * Por isso o que importa aqui não é a mensagem ficar bonita: é ela nunca
 * carregar credencial. Um erro cru do Nodemailer numa falha de autenticação
 * traz host, usuário e, dependendo do servidor, o diálogo de AUTH inteiro.
 */

import { describe, expect, it } from "vitest";
import {
  TEST_EMAIL_SUBJECT,
  describeEmailFailure,
  renderTestEmail,
} from "./test-message";

/** Coisas que jamais podem aparecer no texto devolvido para a tela. */
const VAZAMENTOS = [
  "senha-super-secreta",
  "smtp.hostinger.com",
  "contato@leadforgedigital.com.br",
  "AUTH PLAIN",
  "QWxhZGRpbjpvcGVuIHNlc2FtZQ==",
];

describe("describeEmailFailure", () => {
  it("credencial recusada vira instrução, não o erro do servidor", () => {
    const erro = new Error(
      "Invalid login: 535 5.7.8 Error: authentication failed: senha-super-secreta",
    );
    const texto = describeEmailFailure(erro);
    expect(texto).toMatch(/credenciais/i);
    expect(texto).toContain("SMTP_USER");
    expect(texto).not.toContain("senha-super-secreta");
  });

  it("host inexistente aponta a variável certa", () => {
    const texto = describeEmailFailure(
      new Error("getaddrinfo ENOTFOUND smtp.hostinger.com"),
    );
    expect(texto).toContain("SMTP_HOST");
    expect(texto).not.toContain("smtp.hostinger.com");
  });

  it("conexão recusada e timeout apontam porta e bloqueio de saída", () => {
    for (const bruto of [
      "connect ECONNREFUSED 127.0.0.1:465",
      "Connection timeout",
      "ESOCKET",
    ]) {
      const texto = describeEmailFailure(new Error(bruto));
      expect(texto).toContain("SMTP_PORT");
    }
  });

  it("destinatário recusado é distinguido de credencial errada", () => {
    // Confundir os dois manda o dono da conta mexer na senha do SMTP por
    // causa de um endereço digitado errado.
    const texto = describeEmailFailure(
      new Error("550 5.1.1 recipient rejected"),
    );
    expect(texto).toMatch(/destinat[áa]rio/i);
    expect(texto).not.toMatch(/credenciais/i);
  });

  it("erro NÃO reconhecido nunca repassa o texto bruto", () => {
    // O caso perigoso: sem mapeamento, a tentação é ecoar o erro. É
    // exatamente por onde uma senha sairia.
    const erro = new Error(
      "wat: AUTH PLAIN QWxhZGRpbjpvcGVuIHNlc2FtZQ== para contato@leadforgedigital.com.br",
    );
    const texto = describeEmailFailure(erro);
    for (const segredo of VAZAMENTOS) {
      expect(texto).not.toContain(segredo);
    }
    expect(texto).toMatch(/logs do servidor/i);
  });

  it("aguenta erro que não é Error sem quebrar", () => {
    for (const valor of [null, undefined, "texto solto", 42, {}]) {
      expect(() => describeEmailFailure(valor)).not.toThrow();
      expect(describeEmailFailure(valor).length).toBeGreaterThan(10);
    }
  });
});

describe("renderTestEmail", () => {
  it("não carrega nada além da própria existência", () => {
    // Um teste de SMTP mal endereçado entrega esta mensagem a um estranho.
    const html = renderTestEmail(new Date("2026-09-17T15:00:00.000Z"));
    for (const segredo of VAZAMENTOS) {
      expect(html).not.toContain(segredo);
    }
    expect(html).not.toMatch(/token|senha|password/i);
  });

  it("diz quando foi enviada, no fuso de quem lê", () => {
    const html = renderTestEmail(new Date("2026-09-17T15:00:00.000Z"));
    // 15:00 UTC = 12:00 em São Paulo.
    expect(html).toContain("12:00");
    expect(html).toContain("17/09/2026");
  });

  it("o assunto identifica o teste sem parecer mensagem de cliente", () => {
    expect(TEST_EMAIL_SUBJECT).toMatch(/teste/i);
  });
});
