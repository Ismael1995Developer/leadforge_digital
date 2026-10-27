import { expect, test } from "@playwright/test";

/**
 * GOALS.12 — E2E mínimo sem sessão: a feature é opt-in; sem meta o painel
 * não quebra, e as rotas de metas exigem autenticação.
 */
test("dashboard sem sessão continua redirecionando (metas opt-in)", async ({
  page,
}) => {
  await page.goto("/dashboard", { waitUntil: "domcontentloaded" });
  await expect(page).toHaveURL(/\/login/);
});

test("API de progresso de metas sem sessão responde 401", async ({
  request,
}) => {
  const res = await request.get("/api/painel/metas/progresso");
  expect(res.status()).toBe(401);
});

test("cron de fechamento de metas sem segredo responde 401 ou 503", async ({
  request,
}) => {
  const res = await request.post("/api/cron/metas-fechamento");
  expect([401, 503]).toContain(res.status());
});
