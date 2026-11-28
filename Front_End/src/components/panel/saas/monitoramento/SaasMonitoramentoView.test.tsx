/**
 * Feature-063 — ações oferecidas na fila do monitoramento: a tela nunca oferece
 * "Confirmar ativação" antes do cadastro no SIJ (o servidor também recusa).
 */
import { describe, expect, it } from "vitest";
import { actionsFor } from "./SaasMonitoramentoView";

const item = (over: object) =>
  ({
    id: "x",
    organizationName: "Escritório",
    operation: "ACTIVATE",
    reason: null,
    status: "NEW",
    statusLabel: "Nova",
    professionalName: null,
    oab: "RS 1",
    packageCode: "plus",
    paymentStatus: "active",
    requester: null,
    retro: null,
    slaDueAt: "2026-11-28T00:00:00Z",
    slaStage: "OK",
    overdue: false,
    pendingSync: false,
    lastError: null,
    ticketId: null,
    history: [],
    createdAt: "2026-11-27T00:00:00Z",
    ...over,
  }) as never;

describe("ações da fila do monitoramento", () => {
  it("pedido novo: iniciar, pedir informações, cadastro, falha, cancelar; sem ativar", () => {
    const actions = actionsFor(item({}));
    expect(actions).toEqual([
      "iniciar",
      "pedir-informacoes",
      "cadastrado",
      "falha",
      "cancelar",
    ]);
  });

  it("cadastrado no SIJ: aí sim aparece confirmar ativação", () => {
    expect(actionsFor(item({ status: "REGISTERED_AT_VENDOR" }))).toContain(
      "ativar",
    );
  });

  it("desativação: confirmar remoção; ativa: suspender; retroativo pago: liberar", () => {
    expect(actionsFor(item({ operation: "DEACTIVATE" }))).toContain(
      "desativado",
    );
    expect(actionsFor(item({ operation: "DEACTIVATE" }))).not.toContain(
      "ativar",
    );
    expect(actionsFor(item({ status: "ACTIVATED" }))).toEqual([
      "suspender",
      "cancelar",
    ]);
    expect(
      actionsFor(
        item({
          retro: { kind: "PAID", months: 3, status: "AWAITING_PAYMENT" },
        }),
      ),
    ).toContain("liberar-retro");
  });
});
