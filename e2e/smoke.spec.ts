import { expect, test } from "@playwright/test";

for (const route of ["/", "/login"] as const) {
  test(`${route} renderiza sem erros de console`, async ({ page }) => {
    const errors: string[] = [];
    page.on("console", (message) => {
      if (message.type() === "error") errors.push(message.text());
    });

    const response = await page.goto(route, { waitUntil: "domcontentloaded" });

    expect(response?.ok()).toBeTruthy();
    await expect(page.locator("body")).toBeVisible();
    await expect(page).toHaveTitle(/LeadForge/i);
    expect(errors).toEqual([]);
  });
}

test("dashboard sem sessão redireciona para autenticação", async ({ page }) => {
  await page.goto("/dashboard", { waitUntil: "domcontentloaded" });
  await expect(page).toHaveURL(/\/login/);
});
