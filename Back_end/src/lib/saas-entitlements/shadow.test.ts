import { describe, expect, it, vi } from "vitest";
import { internalFlowOfferSnapshot } from "../saas-signup/internal-offer";
import { resolveEffectiveRights } from "../saas-catalog/resolve";
import type { CommercialOfferVersion } from "../saas-catalog/types";
import { OPERATIONS, requestFor } from "./operations";
import { trustedUsage } from "./quota";
import { runShadow, toShadowRecord, type ShadowRecord } from "./shadow";
import type { EntitlementSubject } from "./types";

const snapshot = internalFlowOfferSnapshot();
const OFFER: CommercialOfferVersion = {
  id: "offer-internal-test",
  productKey: "leadforge_flow",
  limitsApproved: false,
  packages: snapshot.packages,
  promotion: snapshot.promotion,
};
const NOW = new Date("2026-11-08T12:00:00Z");
const ORG = "org-aaaaaaaa";

const rights = resolveEffectiveRights({
  organizationId: ORG,
  productKey: "leadforge_flow",
  offer: OFFER,
  promotion: null,
  paidPackage: null,
  addons: [],
  usage: {},
  now: NOW,
});
const subject: EntitlementSubject = {
  kind: "saas",
  organizationId: ORG,
  rights,
  rightsAsOf: NOW,
};
const atCap = requestFor("crm.deal.create", {
  usage: trustedUsage("openDeals", 10, "db_count"),
});

describe("runShadow", () => {
  it("devolve a decisão sem aplicá-la e diz que teria bloqueado", () => {
    const r = runShadow(subject, atCap, { now: NOW });
    expect(r.enforced).toBe(false);
    expect(r.failed).toBe(false);
    expect(r.wouldBlock).toBe(true);
    expect(r.decision).toMatchObject({
      outcome: "deny",
      reason: "quota_exceeded",
    });
  });

  it("operação permitida não teria bloqueado", () => {
    const r = runShadow(subject, requestFor("crm.deal.read"), { now: NOW });
    expect(r.wouldBlock).toBe(false);
  });

  it("nada é emitido sem sink (nem console)", () => {
    const spies = (["log", "info", "warn", "error", "debug"] as const).map(
      (m) => vi.spyOn(console, m).mockImplementation(() => undefined),
    );
    runShadow(subject, atCap, { now: NOW });
    spies.forEach((s) => {
      expect(s).not.toHaveBeenCalled();
      s.mockRestore();
    });
  });

  it("o sink recebe só campos permitidos, sem dado de cliente", () => {
    const seen: ShadowRecord[] = [];
    runShadow(subject, atCap, { now: NOW }, (rec) => void seen.push(rec));
    expect(seen).toHaveLength(1);
    expect(Object.keys(seen[0]).sort()).toEqual(
      [
        "access",
        "delta",
        "kind",
        "limit",
        "metric",
        "module",
        "organizationId",
        "outcome",
        "reason",
        "used",
      ].sort(),
    );
    expect(seen[0]).toMatchObject({
      organizationId: ORG,
      module: "flow.crm",
      metric: "openDeals",
      outcome: "deny",
      reason: "quota_exceeded",
      limit: 10,
      used: 10,
      delta: 1,
    });
  });

  it("texto livre no módulo ou na métrica não vaza para o registro", () => {
    const seen: ShadowRecord[] = [];
    runShadow(
      subject,
      { module: "joao@empresa.com / +55 11 99999-0000", kind: "read" },
      { now: NOW },
      (rec) => void seen.push(rec),
    );
    expect(seen[0].module).toBe("[invalid]");
    expect(JSON.stringify(seen[0])).not.toMatch(/joao|empresa|99999/);
  });

  it("falha do sink (síncrona ou assíncrona) não derruba a operação", async () => {
    const sync = runShadow(subject, atCap, { now: NOW }, () => {
      throw new Error("sink quebrou");
    });
    expect(sync.failed).toBe(false);
    const asyncResult = runShadow(subject, atCap, { now: NOW }, () =>
      Promise.reject(new Error("sink assíncrono quebrou")),
    );
    expect(asyncResult.failed).toBe(false);
    await new Promise((r) => setTimeout(r, 0));
  });

  it("erro inesperado no cálculo não lança e não diz que bloquearia", () => {
    const hostil = {
      get module(): string {
        throw new Error("boom");
      },
      kind: "read",
    } as never;
    const r = runShadow(subject, hostil, { now: NOW });
    expect(r).toMatchObject({
      enforced: false,
      failed: true,
      wouldBlock: false,
    });
    expect(r.decision).toBeNull();
  });

  it("agência passa pela sombra como isenta", () => {
    const r = runShadow({ kind: "agency" }, atCap, { now: NOW });
    expect(r.decision).toMatchObject({
      outcome: "allow",
      reason: "agency_exempt",
    });
    expect(r.wouldBlock).toBe(false);
  });
});

describe("toShadowRecord", () => {
  it("é determinístico e não carrega a lista de fontes", () => {
    const r = runShadow(subject, atCap, { now: NOW });
    const rec = toShadowRecord(r.decision!);
    expect(rec).not.toHaveProperty("sources");
  });
});

describe("registro de operações", () => {
  const modulesByKey = new Map<string, Set<string>>();
  for (const pkg of Object.values(snapshot.packages)) {
    for (const m of pkg) {
      const set = modulesByKey.get(m.key) ?? new Set<string>();
      Object.keys(m.limits).forEach((k) => set.add(k));
      modulesByKey.set(m.key, set);
    }
  }

  it("todo módulo e toda métrica registrados existem na matriz INTERNAL_TEST", () => {
    for (const [key, spec] of Object.entries(OPERATIONS)) {
      const metrics = modulesByKey.get(spec.module);
      expect(metrics, `${key}: módulo ${spec.module}`).toBeDefined();
      if ("metric" in spec) {
        expect(metrics!.has(spec.metric), `${key}: ${spec.metric}`).toBe(true);
        expect(spec.kind).toBe("create");
      }
    }
  });

  it("requestFor só inclui o que foi informado", () => {
    expect(requestFor("crm.contact.create")).toEqual({
      module: "flow.crm",
      kind: "create",
    });
  });
});
