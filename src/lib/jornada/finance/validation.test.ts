/**
 * Escopo SPACE do valor faturável/hora — a "taxa padrão do espaço".
 *
 * É o único escopo sem FK própria, então a validação precisa recusar
 * qualquer FK preenchida: uma linha SPACE com `clientId` gravado seria
 * encontrada por nenhuma das duas buscas (nem como CLIENT, nem como SPACE) e
 * viraria uma taxa fantasma — configurada na tela, invisível na cobrança.
 */

import { describe, expect, it } from "vitest";
import { setBillableRateSchema } from "./validation";

const BASE = {
  billableCentsPerHour: 15000, // R$ 150,00/h
  effectiveFrom: "2026-09-14T00:00:00.000Z",
};

describe("setBillableRateSchema — escopo SPACE", () => {
  it("aceita SPACE sem nenhuma FK", () => {
    const r = setBillableRateSchema.safeParse({ ...BASE, scope: "SPACE" });
    expect(r.success).toBe(true);
  });

  it.each(["taskId", "contractId", "clientId", "userId"])(
    "recusa SPACE com %s preenchido",
    (field) => {
      const r = setBillableRateSchema.safeParse({
        ...BASE,
        scope: "SPACE",
        [field]: "algum-id",
      });

      expect(r.success).toBe(false);
      if (!r.success) {
        expect(r.error.issues[0].path).toEqual([field]);
      }
    },
  );

  it("os escopos antigos continuam exigindo a própria FK", () => {
    expect(
      setBillableRateSchema.safeParse({ ...BASE, scope: "CLIENT" }).success,
    ).toBe(false);
    expect(
      setBillableRateSchema.safeParse({
        ...BASE,
        scope: "CLIENT",
        clientId: "client-1",
      }).success,
    ).toBe(true);
  });

  it("escopo antigo com FK de OUTRO escopo continua recusado", () => {
    const r = setBillableRateSchema.safeParse({
      ...BASE,
      scope: "CLIENT",
      clientId: "client-1",
      userId: "user-1",
    });
    expect(r.success).toBe(false);
  });

  it("escopo desconhecido é recusado", () => {
    expect(
      setBillableRateSchema.safeParse({ ...BASE, scope: "TENANT" }).success,
    ).toBe(false);
  });

  it("valor/hora zero ou negativo é recusado — nunca cobrar R$ 0 por engano", () => {
    expect(
      setBillableRateSchema.safeParse({
        ...BASE,
        scope: "SPACE",
        billableCentsPerHour: 0,
      }).success,
    ).toBe(false);
    expect(
      setBillableRateSchema.safeParse({
        ...BASE,
        scope: "SPACE",
        billableCentsPerHour: -1,
      }).success,
    ).toBe(false);
  });
});
