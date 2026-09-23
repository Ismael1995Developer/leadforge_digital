/**
 * O e-mail que recebe os novos chamados: um endereço, validado.
 *
 * O campo alimenta o cabeçalho `To` de um e-mail enviado pelo servidor. Por
 * isso a validação recusa o que num campo de texto livre viraria problema:
 * lista de endereços (o resto do sistema trata a caixa como UM destinatário)
 * e quebra de linha (o caminho clássico de injeção de cabeçalho de e-mail).
 */

import { describe, expect, it } from "vitest";
import { validateNewTicketEmail } from "./notification-config";

describe("validateNewTicketEmail", () => {
  it("aceita um endereço válido e o normaliza", () => {
    expect(validateNewTicketEmail("  Atendimento@Empresa.com.br  ")).toBe(
      "atendimento@empresa.com.br",
    );
  });

  it("vazio, nulo ou só espaço LIMPA o campo — volta ao padrão do espaço", () => {
    expect(validateNewTicketEmail("")).toBeNull();
    expect(validateNewTicketEmail("   ")).toBeNull();
    expect(validateNewTicketEmail(null)).toBeNull();
    expect(validateNewTicketEmail(undefined)).toBeNull();
  });

  it("recusa lista de endereços", () => {
    for (const lista of [
      "a@x.com, b@y.com",
      "a@x.com;b@y.com",
      "a@x.com b@y.com",
    ]) {
      expect(() => validateNewTicketEmail(lista)).toThrow(/único e-mail/i);
    }
  });

  it("recusa quebra de linha — injeção de cabeçalho", () => {
    for (const ataque of [
      "a@x.com\nBcc: vitima@y.com",
      "a@x.com\r\nBcc: vitima@y.com",
      "a@x.com%0aBcc:v@y.com",
    ]) {
      expect(() => validateNewTicketEmail(ataque)).toThrow();
    }
  });

  it("recusa o que não tem cara de e-mail", () => {
    for (const ruim of [
      "sem-arroba",
      "@sem-usuario.com",
      "sem-dominio@",
      "sem@ponto",
      "<script>@x.com",
      '"a"@x.com',
    ]) {
      expect(() => validateNewTicketEmail(ruim)).toThrow(/e-mail válido/i);
    }
  });

  it("recusa endereço absurdamente longo", () => {
    const longo = `${"a".repeat(250)}@x.com`;
    expect(() => validateNewTicketEmail(longo)).toThrow();
  });
});
