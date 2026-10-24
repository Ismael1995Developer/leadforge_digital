// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { SlaBadge, slaBadgeLabel } from "./SlaBadge";

afterEach(() => {
  cleanup();
});

describe("slaBadgeLabel — texto puro por estado (seção 3.6)", () => {
  it("BLOCKED usa o motivo do bloqueio, nunca um texto genérico quando há motivo", () => {
    expect(
      slaBadgeLabel({
        clockState: "BLOCKED",
        blockReason: "Aguardando aprovação do solicitante.",
      }),
    ).toBe("Aguardando aprovação do solicitante.");
  });

  it("BLOCKED sem motivo cai no texto padrão", () => {
    expect(slaBadgeLabel({ clockState: "BLOCKED" })).toBe("Bloqueado");
  });

  it("SCHEDULED mostra a data de entrada futura (só a data)", () => {
    const label = slaBadgeLabel({
      clockState: "SCHEDULED",
      queueEnteredAt: "2026-10-05T12:00:00.000Z",
    });
    expect(label).toContain("Entra na fila em");
    expect(label).not.toMatch(/\d{2}:\d{2}/); // sem hora
  });

  it("NO_SLA nunca inventa vencimento, mesmo se slaStartDueAt vier preenchido", () => {
    const label = slaBadgeLabel({
      clockState: "NO_SLA",
      slaStartDueAt: "2026-09-24T18:00:00.000Z",
    });
    expect(label).toBe("Sem SLA (anterior à fila)");
    expect(label).not.toMatch(/\d{2}\/\d{2}/);
  });

  it("ON_TIME mostra data E hora (visão da equipe, seção 3.3)", () => {
    const label = slaBadgeLabel({
      clockState: "ON_TIME",
      slaStartDueAt: "2026-09-24T18:00:00.000Z",
    });
    expect(label).toMatch(/\d{2}\/\d{2}\/\d{4}/);
    expect(label).toMatch(/\d{2}:\d{2}/);
  });

  it("AT_RISK e BREACHED mostram o prazo com rótulo distinto", () => {
    const dueAt = "2026-09-24T18:00:00.000Z";
    expect(
      slaBadgeLabel({ clockState: "AT_RISK", slaStartDueAt: dueAt }),
    ).toContain("Em risco");
    expect(
      slaBadgeLabel({ clockState: "BREACHED", slaStartDueAt: dueAt }),
    ).toContain("Atrasado");
  });

  it("MET e MISSED não dependem de slaStartDueAt para ter texto", () => {
    expect(slaBadgeLabel({ clockState: "MET" })).toBe("Iniciado no prazo");
    expect(slaBadgeLabel({ clockState: "MISSED" })).toBe("Iniciado com atraso");
  });
});

describe("SlaBadge — renderização", () => {
  it("renderiza o texto do estado", () => {
    render(
      <SlaBadge
        clockState="AT_RISK"
        slaStartDueAt="2026-09-24T18:00:00.000Z"
      />,
    );
    expect(screen.getByText(/Em risco/)).toBeVisible();
  });

  it("NO_SLA nunca mostra data na tela, mesmo passando slaStartDueAt", () => {
    render(
      <SlaBadge clockState="NO_SLA" slaStartDueAt="2026-09-24T18:00:00.000Z" />,
    );
    expect(screen.getByText("Sem SLA (anterior à fila)")).toBeVisible();
    expect(screen.queryByText(/24\/09/)).toBeNull();
  });
});
