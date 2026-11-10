import { describe, expect, it } from "vitest";
import type { ActorTenancy } from "./actor-tenancy";
import { panelAccessFor } from "./panel-access";

describe("panelAccessFor", () => {
  it("agência segue", () => {
    const t: ActorTenancy = {
      kind: "agency",
      tenantId: "leadforge",
      basis: "agency_membership",
    };
    expect(panelAccessFor(t)).toEqual({ action: "allow" });
  });

  it("tenant SaaS e rascunho sem tenant vão para a casa da conta", () => {
    expect(
      panelAccessFor({
        kind: "tenant",
        tenantId: "t1",
        basis: "single_membership",
      }),
    ).toEqual({ action: "redirect", to: "/cadastro/painel" });
    expect(
      panelAccessFor({ kind: "denied", reason: "signup_not_provisioned" }),
    ).toEqual({ action: "redirect", to: "/cadastro/painel" });
  });

  it("os demais negados não redirecionam (evita laço com /login)", () => {
    for (const reason of [
      "no_membership",
      "multiple_memberships",
      "membership_revoked",
      "draft_with_agency_membership",
      "tenant_not_linked",
      "user_inactive",
      "unknown_user",
      "lookup_failed",
    ] as const) {
      expect(panelAccessFor({ kind: "denied", reason })).toEqual({
        action: "deny",
      });
    }
  });
});
