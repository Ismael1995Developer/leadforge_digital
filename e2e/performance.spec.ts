import { expect, test } from "@playwright/test";

test("home respeita orçamento de carregamento", async ({ page }) => {
  await page.goto("/", { waitUntil: "networkidle" });

  const metrics = await page.evaluate(() => {
    const navigation = performance.getEntriesByType(
      "navigation",
    )[0] as PerformanceNavigationTiming;
    const resources = performance.getEntriesByType(
      "resource",
    ) as PerformanceResourceTiming[];
    return {
      domContentLoaded: navigation.domContentLoadedEventEnd,
      scriptBytes: resources
        .filter((resource) => resource.initiatorType === "script")
        .reduce((total, resource) => total + resource.transferSize, 0),
      styleBytes: resources
        .filter((resource) => resource.initiatorType === "css")
        .reduce((total, resource) => total + resource.transferSize, 0),
    };
  });

  const production = Boolean(process.env.CI);
  expect(metrics.domContentLoaded).toBeLessThan(production ? 5_000 : 15_000);
  expect(metrics.scriptBytes).toBeLessThan(production ? 650_000 : 20_000_000);
  expect(metrics.styleBytes).toBeLessThan(production ? 250_000 : 2_000_000);
});
