import { describe, expect, it } from "vitest";
import {
  LEGACY_ACCOUNT_CUTOFF,
  MAX_MEMBERSHIPS_READ,
  classifyActorTenancy,
  type ActorFacts,
  type ActorPrincipal,
  type MembershipFact,
} from "./actor-tenancy";

const AGENCY = "leadforge";
const SAAS_A = "tenant-saas-a";
const SAAS_B = "tenant-saas-b";
const AFTER_CUTOFF = new Date("2026-11-01T00:00:00Z");
const BEFORE_CUTOFF = new Date("2026-01-10T00:00:00Z");

const member = (
  tenantId: string,
  over: Partial<MembershipFact> = {},
): MembershipFact => ({
  tenantId,
  active: true,
  tenantActive: true,
  organizationLinked: true,
  ...over,
});

function facts(over: Partial<ActorFacts> = {}): ActorFacts {
  return {
    active: true,
    kind: "HUMAN",
    role: "colaborador",
    isMasterAdmin: false,
    createdAt: AFTER_CUTOFF,
    hasSignupDraft: false,
    memberships: [],
    membershipsTruncated: false,
    ...over,
  };
}

const session: ActorPrincipal = { id: "u1", via: "session" };
const key = (tenantId?: string | null): ActorPrincipal => ({
  id: "ai1",
  via: "api-key",
  tenantId,
});

function classify(
  f: ActorFacts | null,
  principal: ActorPrincipal = session,
  legacyCutoff?: Date,
  allowLegacyByCreationDate?: boolean,
) {
  return classifyActorTenancy({
    principal,
    facts: f,
    agencyTenantId: AGENCY,
    legacyCutoff,
    allowLegacyByCreationDate,
  });
}

/** Compatibilidade legada LIGADA: só a I.2 poderá fazer isto, com evidência. */
const classifyLegacyOn = (f: ActorFacts | null) =>
  classify(f, session, undefined, true);

describe("agência", () => {
  it("vínculo ativo único no tenant da agência", () => {
    expect(classify(facts({ memberships: [member(AGENCY)] }))).toEqual({
      kind: "agency",
      tenantId: AGENCY,
      basis: "agency_membership",
    });
  });

  it("admin e colaborador da agência são agência igualmente", () => {
    for (const role of ["admin", "colaborador"]) {
      expect(
        classify(facts({ role, memberships: [member(AGENCY)] })).kind,
      ).toBe("agency");
    }
  });
});

describe("tenant SaaS", () => {
  it("A e B independentes: cada um recebe só o próprio tenant", () => {
    const a = classify(facts({ memberships: [member(SAAS_A)] }));
    const b = classify(facts({ memberships: [member(SAAS_B)] }));
    expect(a).toEqual({
      kind: "tenant",
      tenantId: SAAS_A,
      basis: "single_membership",
    });
    expect(b).toEqual({
      kind: "tenant",
      tenantId: SAAS_B,
      basis: "single_membership",
    });
  });

  it("rascunho de cadastro com vínculo próprio é tenant (provisionada)", () => {
    expect(
      classify(facts({ hasSignupDraft: true, memberships: [member(SAAS_A)] }))
        .kind,
    ).toBe("tenant");
  });

  it("papel 'admin' dentro de tenant SaaS não vira agência", () => {
    expect(
      classify(facts({ role: "admin", memberships: [member(SAAS_A)] })).kind,
    ).toBe("tenant");
  });
});

describe("não provisionada, revogada e sem vínculo", () => {
  it("rascunho sem vínculo: signup_not_provisioned", () => {
    expect(classify(facts({ hasSignupDraft: true }))).toEqual({
      kind: "denied",
      reason: "signup_not_provisioned",
    });
  });

  it("só vínculos inativos (ou de tenant inativo): membership_revoked", () => {
    expect(
      classify(facts({ memberships: [member(AGENCY, { active: false })] }))
        .kind,
    ).toBe("denied");
    expect(
      classify(facts({ memberships: [member(AGENCY, { active: false })] })),
    ).toMatchObject({ reason: "membership_revoked" });
    expect(
      classify(
        facts({ memberships: [member(SAAS_A, { tenantActive: false })] }),
      ),
    ).toMatchObject({ reason: "membership_revoked" });
  });

  it("tenant que não é da agência nem de organização não é reconhecido (017.2)", () => {
    expect(
      classify(
        facts({ memberships: [member(SAAS_A, { organizationLinked: false })] }),
      ),
    ).toEqual({ kind: "denied", reason: "tenant_not_linked" });
    // O da agência não depende de organização.
    expect(
      classify(
        facts({ memberships: [member(AGENCY, { organizationLinked: false })] }),
      ),
    ).toMatchObject({ kind: "agency" });
    // Chave de API: mesma regra.
    expect(
      classify(
        facts({
          kind: "AI",
          role: "colaborador",
          memberships: [member(SAAS_A, { organizationLinked: false })],
        }),
        key(SAAS_A),
      ),
    ).toEqual({ kind: "denied", reason: "tenant_not_linked" });
  });

  it("ex-membro da agência com vínculo inativo não volta pelo caminho legado", () => {
    expect(
      classify(
        facts({
          createdAt: BEFORE_CUTOFF,
          memberships: [member(AGENCY, { active: false })],
        }),
      ),
    ).toMatchObject({ reason: "membership_revoked" });
  });

  it("sem nenhuma linha, criada depois do corte: no_membership", () => {
    expect(classify(facts())).toEqual({
      kind: "denied",
      reason: "no_membership",
    });
  });
});

describe("conta legada (desligada por padrão)", () => {
  it("createdAt anterior ao corte NÃO basta: sem a opção, nega", () => {
    for (const role of ["admin", "colaborador"]) {
      expect(classify(facts({ createdAt: BEFORE_CUTOFF, role }))).toEqual({
        kind: "denied",
        reason: "no_membership",
      });
    }
  });

  it("com a opção ligada (I.2, com evidência): agência legada", () => {
    for (const role of ["admin", "colaborador"]) {
      expect(
        classifyLegacyOn(facts({ createdAt: BEFORE_CUTOFF, role })),
      ).toEqual({
        kind: "agency",
        tenantId: AGENCY,
        basis: "legacy_pre_membership",
      });
    }
  });

  it("o corte é exclusivo e usa o carimbo da migration", () => {
    expect(LEGACY_ACCOUNT_CUTOFF.toISOString()).toBe(
      "2026-07-29T21:00:00.000Z",
    );
    expect(
      classifyLegacyOn(facts({ createdAt: LEGACY_ACCOUNT_CUTOFF })),
    ).toMatchObject({ reason: "no_membership" });
    expect(
      classifyLegacyOn(
        facts({ createdAt: new Date(LEGACY_ACCOUNT_CUTOFF.getTime() - 1) }),
      ).kind,
    ).toBe("agency");
  });

  it("mesmo ligada, rascunho, inativa, não humana ou papel estranho não passam", () => {
    expect(
      classifyLegacyOn(
        facts({ createdAt: BEFORE_CUTOFF, hasSignupDraft: true }),
      ),
    ).toMatchObject({ reason: "signup_not_provisioned" });
    expect(
      classifyLegacyOn(facts({ createdAt: BEFORE_CUTOFF, active: false })),
    ).toMatchObject({ reason: "user_inactive" });
    expect(
      classifyLegacyOn(facts({ createdAt: BEFORE_CUTOFF, kind: "AI" })),
    ).toMatchObject({ reason: "non_human_session" });
    expect(
      classifyLegacyOn(facts({ createdAt: BEFORE_CUTOFF, role: "cliente" })),
    ).toMatchObject({ reason: "no_membership" });
  });

  it("a opção só vale com valor exatamente true", () => {
    const valores = [undefined, false, 1, "true"] as unknown as boolean[];
    for (const v of valores) {
      expect(
        classify(facts({ createdAt: BEFORE_CUTOFF }), session, undefined, v)
          .kind,
      ).toBe("denied");
    }
  });
});

describe("Master", () => {
  const master = (over: Partial<ActorFacts> = {}) =>
    facts({ role: "admin", isMasterAdmin: true, ...over });

  it("é agência, validado pelo banco, mesmo sem vínculo ou com vários", () => {
    expect(classify(master())).toEqual({
      kind: "agency",
      tenantId: AGENCY,
      basis: "master",
    });
    expect(
      classify(master({ memberships: [member(SAAS_A), member(SAAS_B)] })).kind,
    ).toBe("agency");
  });

  it("a flag sozinha não basta: precisa ser admin e estar ativo", () => {
    expect(
      classify(facts({ role: "colaborador", isMasterAdmin: true })),
    ).toMatchObject({ kind: "denied" });
    expect(classify(master({ active: false }))).toMatchObject({
      reason: "user_inactive",
    });
  });

  it("chave de API nunca é Master", () => {
    expect(
      classify(
        master({ kind: "AI", memberships: [member(SAAS_A)] }),
        key(SAAS_A),
      ).kind,
    ).toBe("tenant");
    expect(classify(master({ kind: "HUMAN" }), key(AGENCY))).toMatchObject({
      reason: "api_key_user_invalid",
    });
  });
});

describe("vínculos múltiplos e dados inconsistentes", () => {
  it("dois vínculos ativos: ambíguo, nega (inclusive agência + SaaS)", () => {
    expect(
      classify(facts({ memberships: [member(SAAS_A), member(SAAS_B)] })),
    ).toMatchObject({ reason: "multiple_memberships" });
    expect(
      classify(facts({ memberships: [member(AGENCY), member(SAAS_A)] })),
    ).toMatchObject({ reason: "multiple_memberships" });
  });

  it("um ativo e um inativo: vale o ativo", () => {
    expect(
      classify(
        facts({
          memberships: [member(SAAS_A, { active: false }), member(SAAS_B)],
        }),
      ),
    ).toMatchObject({ kind: "tenant", tenantId: SAAS_B });
  });

  it("vínculos demais para ler: nega", () => {
    expect(MAX_MEMBERSHIPS_READ).toBeGreaterThan(0);
    expect(
      classify(
        facts({ memberships: [member(SAAS_A)], membershipsTruncated: true }),
      ),
    ).toMatchObject({ reason: "too_many_memberships" });
  });

  it("rascunho convivendo com vínculo da agência é ambíguo: nega", () => {
    expect(
      classify(facts({ hasSignupDraft: true, memberships: [member(AGENCY)] })),
    ).toMatchObject({ reason: "draft_with_agency_membership" });
  });

  it("usuário inexistente, inativo ou agente em sessão: nega", () => {
    expect(classify(null)).toMatchObject({ reason: "unknown_user" });
    expect(
      classify(facts({ active: false, memberships: [member(AGENCY)] })),
    ).toMatchObject({
      reason: "user_inactive",
    });
    expect(
      classify(facts({ kind: "AI", memberships: [member(AGENCY)] })),
    ).toMatchObject({ reason: "non_human_session" });
  });
});

describe("principal inválido", () => {
  it.each([
    [{}],
    [{ id: "", via: "session" }],
    [{ id: "u1" }],
    [{ id: "u1", via: "cookie" }],
    [{ id: 42 as unknown as string, via: "session" }],
  ])("%j → invalid_principal", (principal) => {
    expect(
      classify(
        facts({ memberships: [member(AGENCY)] }),
        principal as ActorPrincipal,
      ),
    ).toEqual({ kind: "denied", reason: "invalid_principal" });
  });

  it("agência sem id configurado nega (config_error)", () => {
    expect(
      classifyActorTenancy({
        principal: session,
        facts: facts({ memberships: [member(AGENCY)] }),
        agencyTenantId: "",
      }),
    ).toEqual({ kind: "denied", reason: "config_error" });
  });
});

describe("claims do navegador não são autoridade", () => {
  it("tenantId e role do principal de sessão são ignorados", () => {
    const forjado = {
      id: "u1",
      via: "session",
      tenantId: AGENCY,
      role: "admin",
      spaces: ["marketing"],
    } as ActorPrincipal;
    // Banco diz: vínculo só no tenant SaaS A.
    expect(
      classify(facts({ memberships: [member(SAAS_A)] }), forjado),
    ).toMatchObject({ kind: "tenant", tenantId: SAAS_A });
    // Banco diz: sem vínculo nenhum e conta recente.
    expect(classify(facts(), forjado)).toMatchObject({ kind: "denied" });
  });
});

describe("chave de API", () => {
  const ai = (over: Partial<ActorFacts> = {}) =>
    facts({ kind: "AI", role: "colaborador", ...over });

  it("agente com vínculo na agência: agência (pelo vínculo da chave)", () => {
    expect(
      classify(ai({ memberships: [member(AGENCY)] }), key(AGENCY)),
    ).toEqual({
      kind: "agency",
      tenantId: AGENCY,
      basis: "api_key_agency",
    });
  });

  it("agente de tenant SaaS: tenant", () => {
    expect(
      classify(ai({ memberships: [member(SAAS_A)] }), key(SAAS_A)),
    ).toEqual({
      kind: "tenant",
      tenantId: SAAS_A,
      basis: "api_key",
    });
  });

  it("o tenant vem da chave, não de outro vínculo do agente", () => {
    // Agente com vínculo nos dois: a chave diz qual. Nunca o outro.
    const f = ai({ memberships: [member(AGENCY), member(SAAS_A)] });
    expect(classify(f, key(SAAS_A))).toMatchObject({
      kind: "tenant",
      tenantId: SAAS_A,
    });
    expect(classify(f, key(AGENCY))).toMatchObject({ kind: "agency" });
  });

  it("chave apontando para tenant sem vínculo ativo do agente: nega", () => {
    expect(
      classify(ai({ memberships: [member(SAAS_A)] }), key(AGENCY)),
    ).toMatchObject({ reason: "api_key_membership_invalid" });
    expect(
      classify(
        ai({ memberships: [member(AGENCY, { active: false })] }),
        key(AGENCY),
      ),
    ).toMatchObject({ reason: "api_key_membership_invalid" });
    expect(
      classify(
        ai({ memberships: [member(AGENCY, { tenantActive: false })] }),
        key(AGENCY),
      ),
    ).toMatchObject({ reason: "api_key_membership_invalid" });
  });

  it("sem tenantId na chave, usuário inativo ou humano: nega", () => {
    expect(
      classify(ai({ memberships: [member(AGENCY)] }), key(undefined)),
    ).toMatchObject({
      reason: "api_key_membership_invalid",
    });
    expect(
      classify(ai({ memberships: [member(AGENCY)] }), key("")),
    ).toMatchObject({
      reason: "api_key_membership_invalid",
    });
    expect(
      classify(
        ai({ active: false, memberships: [member(AGENCY)] }),
        key(AGENCY),
      ),
    ).toMatchObject({ reason: "user_inactive" });
    expect(
      classify(facts({ memberships: [member(AGENCY)] }), key(AGENCY)),
    ).toMatchObject({ reason: "api_key_user_invalid" });
  });
});

describe("o resultado não concede capacidade", () => {
  it("só descreve: tipo, tenant e base; nada de papel, espaço ou permissão", () => {
    const r = classify(facts({ memberships: [member(AGENCY)] }));
    expect(Object.keys(r).sort()).toEqual(["basis", "kind", "tenantId"]);
  });
});
