import { describe, expect, it } from "vitest";
import { saasNotificationHref, severityDotClass } from "./saasNotification";

describe("avisos do SaaS no sino (Feature-035)", () => {
  it("abre o link interno gravado para a pessoa", () => {
    expect(
      saasNotificationHref({
        entityType: "saas_organization",
        metadata: {
          href: "/dashboard/saas/organizacoes/org-1",
          severity: "info",
        },
      }),
    ).toBe("/dashboard/saas/organizacoes/org-1");
    expect(
      saasNotificationHref({
        entityType: "saas_organization",
        metadata: { href: "/dashboard" },
      }),
    ).toBe("/dashboard");
  });

  it("nunca segue link de fora do painel nem de outro tipo de aviso", () => {
    for (const href of [
      "https://evil.test/dashboard",
      "//evil.test",
      "/dashboardx",
      "javascript:alert(1)",
      42,
    ]) {
      expect(
        saasNotificationHref({
          entityType: "saas_organization",
          metadata: { href },
        }),
      ).toBeNull();
    }
    expect(
      saasNotificationHref({
        entityType: "task",
        metadata: { href: "/dashboard" },
      }),
    ).toBeNull();
    expect(
      saasNotificationHref({ entityType: "saas_organization" }),
    ).toBeNull();
  });

  it("cor do ponto pela severidade", () => {
    const n = (severity?: string) => ({
      entityType: "saas_organization",
      metadata: { severity },
    });
    expect(severityDotClass(n("alto"))).toBe("bg-red-400");
    expect(severityDotClass(n("aviso"))).toBe("bg-amber-400");
    expect(severityDotClass(n("info"))).toBe("bg-cyan-400");
    expect(severityDotClass({ entityType: "ticket" })).toBe("bg-cyan-400");
  });
});
