import { expect, test } from "@playwright/test";

const CONSENT_COOKIE = "lfd_cookie_consent";

function decodeConsent(value: string) {
  return JSON.parse(decodeURIComponent(value)) as {
    necessary: boolean;
    analytics: boolean;
    marketing: boolean;
    functional: boolean;
    version: number;
    timestamp: string;
  };
}

test.beforeEach(async ({ context }) => {
  await context.clearCookies();
});

test("consentimento personalizado persiste e pode ser alterado no rodapé", async ({
  page,
  context,
}) => {
  await page.goto("/", { waitUntil: "domcontentloaded" });

  const bannerHeading = page.getByRole("heading", {
    name: "Sua privacidade é importante para nós",
  });
  await expect(bannerHeading).toBeVisible();
  await expect(
    bannerHeading
      .locator("..")
      .getByRole("link", { name: "Política de Privacidade" }),
  ).toHaveAttribute("href", "/politicas/privacidade");
  await expect(page.locator("#meta-pixel")).toHaveCount(0);
  await expect(page.locator("#google-analytics")).toHaveCount(0);

  await page.getByRole("button", { name: "Configurar preferências" }).click();
  const preferencesHeading = page.getByRole("heading", {
    name: "Configurações de Cookies",
  });
  await expect(preferencesHeading).toBeInViewport();
  await expect(page.getByText("Cookies Necessários")).toBeVisible();
  await expect(page.getByText("Análise", { exact: true })).toBeVisible();
  await expect(page.getByText("Marketing", { exact: true })).toBeVisible();
  const bannerBox = await preferencesHeading
    .locator("xpath=ancestor::div[contains(@class, 'overflow-y-auto')][1]")
    .boundingBox();
  const viewport = page.viewportSize();
  expect(bannerBox).not.toBeNull();
  expect(viewport).not.toBeNull();
  expect(bannerBox!.x).toBeGreaterThanOrEqual(0);
  // Chromium mobile pode arredondar dimensões fracionárias em 1 CSS pixel.
  expect(bannerBox!.x + bannerBox!.width).toBeLessThanOrEqual(
    viewport!.width + 1,
  );
  expect(bannerBox!.y).toBeGreaterThanOrEqual(0);
  expect(bannerBox!.y + bannerBox!.height).toBeLessThanOrEqual(
    viewport!.height + 1,
  );

  await page.getByRole("button", { name: "Marketing" }).click();
  await page.getByRole("button", { name: "Salvar preferências" }).click();

  const saved = (await context.cookies()).find(
    (cookie) => cookie.name === CONSENT_COOKIE,
  );
  expect(saved).toBeDefined();
  expect(decodeConsent(saved!.value)).toMatchObject({
    necessary: true,
    analytics: false,
    marketing: true,
    functional: false,
    version: 1,
  });
  await expect(page.locator("#meta-pixel")).toBeAttached();

  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(
    page.getByRole("heading", {
      name: "Sua privacidade é importante para nós",
    }),
  ).toHaveCount(0);

  const footerPreferences = page.getByRole("button", {
    name: "Preferências de Cookies",
  });
  await footerPreferences.scrollIntoViewIfNeeded();
  await footerPreferences.click();
  await page.getByRole("button", { name: "Cookies de Marketing" }).click();

  const updated = (await context.cookies()).find(
    (cookie) => cookie.name === CONSENT_COOKIE,
  );
  expect(updated).toBeDefined();
  expect(decodeConsent(updated!.value).marketing).toBe(false);
});

test("rejeitar opcionais persiste sem carregar scripts de medição", async ({
  page,
  context,
}) => {
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: "Rejeitar opcionais" }).click();

  const saved = (await context.cookies()).find(
    (cookie) => cookie.name === CONSENT_COOKIE,
  );
  expect(saved).toBeDefined();
  expect(decodeConsent(saved!.value)).toMatchObject({
    analytics: false,
    marketing: false,
    functional: false,
    version: 1,
  });
  await expect(page.locator("#meta-pixel")).toHaveCount(0);
  await expect(page.locator("#google-analytics")).toHaveCount(0);

  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(
    page.getByRole("heading", {
      name: "Sua privacidade é importante para nós",
    }),
  ).toHaveCount(0);
});
