import { describe, expect, it } from "vitest";
import { buildChecklist } from "./checklist";
import { activeSnooze } from "./configured";
import {
  FLOW_FACT_KEYS,
  LEGISPRO_FACT_KEYS,
  isFactDone,
  isKnownFact,
  isLegisproFactDone,
} from "./facts";

const zero = { contacts: 0, deals: 0, tasks: 0, files: 0, members: 1 };

describe("catálogo de fatos", () => {
  it("cada fato do Flow conclui o mesmo passo que o checklist fixo", () => {
    const facts = { contacts: 1, deals: 0, tasks: 2, files: 0, members: 2 };
    const fixo = buildChecklist(facts).steps.map((s) => s.done);
    const porFato = FLOW_FACT_KEYS.map((k) => isFactDone(k, facts));
    expect(porFato).toEqual(fixo);
  });
  it("fato desconhecido nunca conclui; só o titular não é equipe", () => {
    expect(isFactDone("flow.inventado", { ...zero, contacts: 9 })).toBe(false);
    expect(isFactDone("flow.team", zero)).toBe(false);
  });
  it("reconhece só fatos do produto", () => {
    expect(isKnownFact("leadforge_flow", "flow.deal")).toBe(true);
    expect(isKnownFact("leadforge_flow", "lp.client")).toBe(false);
    expect(isKnownFact("outro", "flow.deal")).toBe(false);
  });
});

describe("continuar depois", () => {
  const now = new Date("2026-11-24T12:00:00Z");
  const futuro = new Date("2026-11-27T12:00:00Z");
  it("vale o maior adiamento futuro entre pendentes", () => {
    expect(
      activeSnooze(
        [
          { snoozedUntil: futuro, done: false },
          { snoozedUntil: new Date("2026-11-25T00:00:00Z"), done: false },
        ],
        now,
      ),
    ).toBe(futuro.toISOString());
  });
  it("ignora vencido, concluído e ausente", () => {
    expect(
      activeSnooze(
        [
          { snoozedUntil: new Date("2026-11-20T00:00:00Z"), done: false },
          { snoozedUntil: futuro, done: true },
          { snoozedUntil: null, done: false },
        ],
        now,
      ),
    ).toBeNull();
  });
});

describe("fatos do LegisPro (052.4)", () => {
  const vazio = {
    members: 1,
    lastLoginAt: null,
    clients: 0,
    processes: 0,
    importsCompleted: 0,
    oabConfigured: false,
    officeContactFilled: false,
    ageDays: 1,
  };
  it("escritório novo: nada concluído", () => {
    // Feature-063: + `lp.sij` (SIJ ativo), também falso no escritório novo.
    expect(LEGISPRO_FACT_KEYS.map((k) => isLegisproFactDone(k, vazio))).toEqual(
      [false, false, false, false, false, false],
    );
  });
  it("cada fato depende só do seu dado", () => {
    expect(isLegisproFactDone("lp.client", { ...vazio, clients: 1 })).toBe(
      true,
    );
    expect(isLegisproFactDone("lp.office", { ...vazio, clients: 1 })).toBe(
      false,
    );
    expect(
      isLegisproFactDone("lp.monitoring", { ...vazio, oabConfigured: true }),
    ).toBe(true);
  });
  it("perfil ideal exige contato do escritório E OAB", () => {
    const so = (over: object) =>
      isLegisproFactDone("lp.profile", { ...vazio, ...over });
    expect(so({ officeContactFilled: true })).toBe(false);
    expect(so({ oabConfigured: true })).toBe(false);
    expect(so({ officeContactFilled: true, oabConfigured: true })).toBe(true);
  });
  it("processo vale cadastrado ou importado", () => {
    expect(isLegisproFactDone("lp.process", { ...vazio, processes: 2 })).toBe(
      true,
    );
    expect(
      isLegisproFactDone("lp.process", { ...vazio, importsCompleted: 1 }),
    ).toBe(true);
  });
  it("fato do Flow nunca conclui passo do LegisPro, e vice-versa", () => {
    expect(isLegisproFactDone("flow.contact", { ...vazio, clients: 9 })).toBe(
      false,
    );
    expect(isKnownFact("erp_juridico", "flow.contact")).toBe(false);
    expect(isKnownFact("erp_juridico", "lp.client")).toBe(true);
  });
});
