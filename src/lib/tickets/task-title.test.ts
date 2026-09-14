/**
 * Convenção do título da Task de chamado — a função que MONTA e a que LIMPA
 * moram juntas justamente pra não divergirem; estes testes travam o par.
 */

import { describe, expect, it } from "vitest";
import { stripTicketTaskPrefix, ticketTaskTitle } from "./task-title";

describe("ticketTaskTitle", () => {
  it("monta '[TICKET {code}] {assunto}'", () => {
    expect(
      ticketTaskTitle({ code: "MF-0001", subject: "Impressora parou" }),
    ).toBe("[TICKET MF-0001] Impressora parou");
  });

  it("chamado sem assunto cai num rótulo genérico, nunca em título vazio", () => {
    expect(ticketTaskTitle({ code: "MF-0002", subject: null })).toBe(
      "[TICKET MF-0002] Chamado",
    );
  });
});

describe("stripTicketTaskPrefix — o que o Kanban exibe ao lado do badge", () => {
  it("remove o prefixo quando o código bate", () => {
    expect(
      stripTicketTaskPrefix("[TICKET MF-0001] Impressora parou", "MF-0001"),
    ).toBe("Impressora parou");
  });

  it("fecha o ciclo com ticketTaskTitle", () => {
    const title = ticketTaskTitle({ code: "MF-0007", subject: "Rede caiu" });
    expect(stripTicketTaskPrefix(title, "MF-0007")).toBe("Rede caiu");
  });

  it("NÃO remove quando o código é de outro chamado — prefixo alheio fica visível", () => {
    expect(stripTicketTaskPrefix("[TICKET MF-0002] Outro", "MF-0001")).toBe(
      "[TICKET MF-0002] Outro",
    );
  });

  it("task sem chamado (code null/undefined) devolve o título intacto", () => {
    expect(stripTicketTaskPrefix("Tarefa comum", null)).toBe("Tarefa comum");
    expect(stripTicketTaskPrefix("[TICKET MF-0001] X", undefined)).toBe(
      "[TICKET MF-0001] X",
    );
  });

  it("título já sem prefixo passa direto", () => {
    expect(stripTicketTaskPrefix("Impressora parou", "MF-0001")).toBe(
      "Impressora parou",
    );
  });

  it("título que é SÓ o prefixo não vira string vazia — o card precisa exibir algo", () => {
    expect(stripTicketTaskPrefix("[TICKET MF-0001]", "MF-0001")).toBe(
      "[TICKET MF-0001]",
    );
  });

  it("título digitado à mão que por acaso comece com colchetes fica intacto", () => {
    expect(stripTicketTaskPrefix("[URGENTE] Revisar contrato", "MF-0001")).toBe(
      "[URGENTE] Revisar contrato",
    );
  });
});
