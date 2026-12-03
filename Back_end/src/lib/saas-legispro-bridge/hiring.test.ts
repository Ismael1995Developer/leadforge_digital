import { describe, expect, it, vi } from "vitest";
import {
  hiringFromSubscription,
  loadConfirmedHiring,
  type HiringSubscriptionRow,
} from "./hiring";

const d = (iso: string) => new Date(iso);
const sub = (
  over: Partial<HiringSubscriptionRow> = {},
): HiringSubscriptionRow => ({
  id: "sub_0001",
  packageCode: "plus",
  charges: [{ paidAt: d("2026-03-01T12:00:00Z") }],
  ...over,
});

describe("hiringFromSubscription", () => {
  it("usa o id da assinatura e o PRIMEIRO pagamento confirmado", () => {
    const hiring = hiringFromSubscription(
      sub({
        charges: [
          { paidAt: d("2026-05-01T12:00:00Z") }, // renovação
          { paidAt: d("2026-03-01T12:00:00Z") }, // primeira cobrança
          { paidAt: null }, // cobrança em aberto
        ],
      }),
    );
    expect(hiring).toEqual({
      id: "sub_0001",
      confirmedAt: "2026-03-01T12:00:00.000Z",
      packageCode: "plus",
    });
  });

  it("sem pagamento confirmado ou sem assinatura: nenhuma contratação", () => {
    expect(hiringFromSubscription(null)).toBeNull();
    expect(hiringFromSubscription(sub({ charges: [] }))).toBeNull();
    expect(
      hiringFromSubscription(sub({ charges: [{ paidAt: null }] })),
    ).toBeNull();
  });

  it("renovação, regularização e upgrade não mudam id nem confirmação", () => {
    const base = hiringFromSubscription(sub())!;
    const renewed = hiringFromSubscription(
      sub({
        charges: [
          { paidAt: d("2026-03-01T12:00:00Z") },
          { paidAt: d("2026-04-01T12:00:00Z") },
          { paidAt: d("2026-05-02T09:00:00Z") }, // paga com atraso
        ],
      }),
    )!;
    const upgraded = hiringFromSubscription(sub({ packageCode: "premium" }))!;
    expect(renewed.id).toBe(base.id);
    expect(renewed.confirmedAt).toBe(base.confirmedAt);
    expect(upgraded.id).toBe(base.id);
    expect(upgraded.confirmedAt).toBe(base.confirmedAt);
  });

  it("não carrega valores, ciclo, cupom nem dados do pagador", () => {
    const hiring = hiringFromSubscription(sub())!;
    expect(Object.keys(hiring).sort()).toEqual([
      "confirmedAt",
      "id",
      "packageCode",
    ]);
  });
});

describe("loadConfirmedHiring", () => {
  it("consulta só assinaturas pagas e confirmadas, a mais recente primeiro", async () => {
    const findFirst = vi.fn<
      (...args: unknown[]) => Promise<HiringSubscriptionRow>
    >(async () => sub({ id: "sub_0002" }));
    const hiring = await loadConfirmedHiring(
      { saasSubscription: { findFirst } } as never,
      "org-1",
    );
    expect(hiring?.id).toBe("sub_0002");
    const args = findFirst.mock.calls[0][0] as {
      where: Record<string, unknown>;
      orderBy: unknown;
    };
    expect(args.where).toMatchObject({
      organizationId: "org-1",
      product: { key: "erp_juridico" },
      charges: { some: { paidAt: { not: null } } },
    });
    // Pendente, abandonada, encerrada e reembolsada nunca entram.
    const statuses = (args.where.status as { in: string[] }).in;
    expect(statuses).toEqual(
      expect.arrayContaining(["active", "past_due", "cancel_at_period_end"]),
    );
    for (const out of ["pending_payment", "abandoned", "ended", "refunded"]) {
      expect(statuses).not.toContain(out);
    }
    expect(args.orderBy).toEqual({ createdAt: "desc" });
  });

  it("nova contratação depois de encerrada: outro id e confirmação mais nova", async () => {
    const findFirst = vi
      .fn()
      .mockResolvedValueOnce(sub({ id: "sub_0001" }))
      .mockResolvedValueOnce(
        sub({
          id: "sub_0002",
          charges: [{ paidAt: d("2026-09-10T12:00:00Z") }],
        }),
      );
    const db = { saasSubscription: { findFirst } } as never;
    const first = (await loadConfirmedHiring(db, "org-1"))!;
    const second = (await loadConfirmedHiring(db, "org-1"))!;
    expect(second.id).not.toBe(first.id);
    expect(second.confirmedAt > first.confirmedAt).toBe(true);
  });
});
