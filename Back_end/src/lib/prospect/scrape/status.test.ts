import { describe, it, expect } from "vitest";
import { canTransitionScrapeJobStatus } from "./status";

describe("canTransitionScrapeJobStatus", () => {
  it("claim só é aceito a partir de AGENDADO", () => {
    expect(canTransitionScrapeJobStatus("AGENDADO", "claim")).toBe(true);
    expect(canTransitionScrapeJobStatus("PROCESSANDO", "claim")).toBe(false);
    expect(canTransitionScrapeJobStatus("CONCLUIDO", "claim")).toBe(false);
    expect(canTransitionScrapeJobStatus("FALHA", "claim")).toBe(false);
    expect(canTransitionScrapeJobStatus("CANCELADO", "claim")).toBe(false);
  });

  it("complete só é aceito a partir de PROCESSANDO", () => {
    expect(canTransitionScrapeJobStatus("PROCESSANDO", "complete")).toBe(true);
    expect(canTransitionScrapeJobStatus("AGENDADO", "complete")).toBe(false);
  });

  it("job já CONCLUIDO não aceita novo complete (callback duplicado/atrasado)", () => {
    expect(canTransitionScrapeJobStatus("CONCLUIDO", "complete")).toBe(false);
  });

  it("fail só é aceito a partir de PROCESSANDO", () => {
    expect(canTransitionScrapeJobStatus("PROCESSANDO", "fail")).toBe(true);
    expect(canTransitionScrapeJobStatus("AGENDADO", "fail")).toBe(false);
  });

  it("job já FALHA não aceita novo fail (evita duplo registro do mesmo erro)", () => {
    expect(canTransitionScrapeJobStatus("FALHA", "fail")).toBe(false);
  });

  it("cancel é aceito a partir de AGENDADO (nunca reivindicado) ou PROCESSANDO (em execução)", () => {
    expect(canTransitionScrapeJobStatus("AGENDADO", "cancel")).toBe(true);
    expect(canTransitionScrapeJobStatus("PROCESSANDO", "cancel")).toBe(true);
  });

  it("job terminal (CONCLUIDO/FALHA/CANCELADO) não aceita mais cancel", () => {
    expect(canTransitionScrapeJobStatus("CONCLUIDO", "cancel")).toBe(false);
    expect(canTransitionScrapeJobStatus("FALHA", "cancel")).toBe(false);
    expect(canTransitionScrapeJobStatus("CANCELADO", "cancel")).toBe(false);
  });
});
