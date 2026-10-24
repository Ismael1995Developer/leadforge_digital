/**
 * Gate de MÓDULO do Financeiro: `permitido()` recusa quando o Space não
 * oferece Financeiro (`showFinance: false`), antes de qualquer pergunta sobre
 * papel.
 *
 * Por que este teste existe separado do `route.authz.integration.test.ts`:
 * aquele provava o gate apontando o cookie para um Space real que tinha
 * `showFinance: false` (era `myfamily`). Desde que todo Space operacional
 * passou a dispor dos módulos existentes, NENHUM Space real tem Financeiro
 * desligado — o gate ficaria sem fixture e, na prática, sem prova.
 *
 * A regra não deixou de valer por isso: ela é o que impede que um módulo
 * desligado continue acessível pela API (a aba escondida nunca foi o
 * controle), e volta a ter Space concreto no dia em que a configuração de
 * ativar/desativar módulos existir. Então o teste passa a exercer a REGRA com
 * um SpaceConfig stubado, em vez de depender de qual Space está configurado
 * como — que é justamente o que muda.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import { ForbiddenError } from "@backend/lib/api";
import { SPACES } from "@backend/lib/spaces/config";
import type { SpaceConfig } from "@backend/lib/spaces/config";

vi.mock("@backend/lib/auth-guard", () => ({
  requireAuth: vi.fn(async () => ({ id: "u1", role: "admin", name: "Admin" })),
}));
vi.mock("@backend/lib/spaces/server", () => ({ getActiveSpace: vi.fn() }));
vi.mock("@backend/lib/tenant/ownership", () => ({ getAdminAccess: vi.fn() }));
vi.mock("./tenant", () => ({ assertFinanceTenantId: vi.fn(async () => "t1") }));
vi.mock("@backend/lib/auditoria/repository", () => ({
  recordActivity: vi.fn(),
}));

import { getActiveSpace } from "@backend/lib/spaces/server";
import { getAdminAccess } from "@backend/lib/tenant/ownership";
import { recordActivity } from "@backend/lib/auditoria/repository";
import { requireFinance } from "./authz";

/** Dono da conta — o perfil mais amplo, pra provar que nem ele passa. */
function donoDaConta() {
  return {
    user: { id: "u1", role: "admin", name: "Admin" },
    tenantId: "t1",
    master: true,
    owner: true,
    crossTenant: false,
  };
}

/** Space real, com o Financeiro desligado só neste objeto (nunca na config
 *  global — mutá-la vazaria para os outros testes do mesmo worker). */
function spaceSemFinanceiro(): SpaceConfig {
  return { ...SPACES.marketing, showFinance: false };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getAdminAccess).mockResolvedValue(donoDaConta());
});

describe("requireFinance — Space sem o módulo Financeiro", () => {
  for (const cap of ["read", "write", "sensitive"] as const) {
    it(`recusa '${cap}' mesmo para o dono da conta`, async () => {
      vi.mocked(getActiveSpace).mockResolvedValue(spaceSemFinanceiro());
      await expect(requireFinance(cap)).rejects.toBeInstanceOf(ForbiddenError);
    });
  }

  it("a recusa entra na trilha, sem valor nem dado bancário", async () => {
    vi.mocked(getActiveSpace).mockResolvedValue(spaceSemFinanceiro());
    await expect(requireFinance("read")).rejects.toBeInstanceOf(ForbiddenError);

    expect(recordActivity).toHaveBeenCalledTimes(1);
    const evento = vi.mocked(recordActivity).mock.calls[0][0];
    expect(evento.result).toBe("DENIED");
    expect(evento.entity).toBe("Financeiro");
    const trilha = JSON.stringify(evento).toLowerCase();
    for (const proibido of ["amount", "iban", "agencia", "pix"]) {
      expect(trilha).not.toContain(proibido);
    }
  });

  it("com o módulo disponível, o mesmo dono passa — o gate é do módulo, não do papel", async () => {
    vi.mocked(getActiveSpace).mockResolvedValue({
      ...SPACES.marketing,
      showFinance: true,
    });
    await expect(requireFinance("read")).resolves.toMatchObject({
      tenantId: "t1",
    });
    expect(recordActivity).not.toHaveBeenCalled();
  });
});
