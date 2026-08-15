import { expect, test } from "@playwright/test";

const viewports = [
  { name: "desktop", width: 1280, height: 800 },
  { name: "tablet", width: 768, height: 1024 },
  { name: "mobile", width: 393, height: 727 },
] as const;

test("formulário exige PF/PJ e mantém máscaras em todos os tamanhos", async ({
  page,
  context,
}, testInfo) => {
  test.skip(testInfo.project.name !== "chromium-desktop");

  for (const viewport of viewports) {
    await context.clearCookies();
    await page.setViewportSize(viewport);
    await page.goto("/crm-whatsapp-ia", { waitUntil: "domcontentloaded" });
    await page.getByRole("button", { name: "Rejeitar opcionais" }).click();

    const firstPlanCta = page.locator("#planos").getByRole("button").first();
    await firstPlanCta.scrollIntoViewIfNeeded();
    await firstPlanCta.click();

    const dialog = page.getByRole("dialog");
    await expect(dialog, `${viewport.name}: modal visível`).toBeVisible();
    await expect(
      dialog.getByRole("button", { name: "Pessoa Física" }),
    ).toBeVisible();
    await expect(
      dialog.getByRole("button", { name: "Pessoa Jurídica" }),
    ).toBeVisible();
    await expect(dialog.getByLabel("CPF (opcional)")).toHaveCount(0);
    await expect(dialog.getByLabel("CNPJ (opcional)")).toHaveCount(0);

    await dialog.getByRole("button", { name: "Pessoa Física" }).click();
    const cpf = dialog.getByLabel("CPF (opcional)");
    await cpf.fill("52998224725");
    await expect(cpf).toHaveValue("529.982.247-25");

    await dialog.getByRole("button", { name: "Pessoa Jurídica" }).click();
    const cnpj = dialog.getByLabel("CNPJ (opcional)");
    await cnpj.fill("11222333000181");
    await expect(cnpj).toHaveValue("11.222.333/0001-81");

    const box = await dialog.locator(":scope > div").boundingBox();
    expect(box, `${viewport.name}: caixa do modal`).not.toBeNull();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(viewport.width + 1);
    expect(box!.y).toBeGreaterThanOrEqual(0);
    expect(box!.y + box!.height).toBeLessThanOrEqual(viewport.height + 1);
  }
});
