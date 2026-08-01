import { describe, it, expect } from "vitest";
import { canTransitionJobStatus } from "./job-transitions";

describe("canTransitionJobStatus", () => {
  it("claim só é aceito a partir de AGENDADO", () => {
    expect(canTransitionJobStatus("AGENDADO", "claim")).toBe(true);
    expect(canTransitionJobStatus("PROCESSANDO", "claim")).toBe(false);
    expect(canTransitionJobStatus("PUBLICADO", "claim")).toBe(false);
    expect(canTransitionJobStatus("FALHA", "claim")).toBe(false);
  });

  it("published só é aceito a partir de PROCESSANDO", () => {
    expect(canTransitionJobStatus("PROCESSANDO", "published")).toBe(true);
    expect(canTransitionJobStatus("AGENDADO", "published")).toBe(false);
  });

  it("job já PUBLICADO não aceita novo published (cenário 11 — job já publicado)", () => {
    expect(canTransitionJobStatus("PUBLICADO", "published")).toBe(false);
  });

  it("failed só é aceito a partir de PROCESSANDO", () => {
    expect(canTransitionJobStatus("PROCESSANDO", "failed")).toBe(true);
    expect(canTransitionJobStatus("AGENDADO", "failed")).toBe(false);
  });

  it("job já FALHA não aceita novo failed (evita duplo registro do mesmo erro)", () => {
    expect(canTransitionJobStatus("FALHA", "failed")).toBe(false);
  });

  it("job já PUBLICADO não aceita failed (callback atrasado não pode reabrir)", () => {
    expect(canTransitionJobStatus("PUBLICADO", "failed")).toBe(false);
  });
});
