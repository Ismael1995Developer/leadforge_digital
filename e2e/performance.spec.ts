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

/**
 * Feature-045.14 — roteiro de celular com rede lenta: CPU 4× mais lenta e
 * "Slow 4G" (≈ 1,6 Mbps, 150 ms) via CDP, como o Lighthouse móvel. Mede FCP e
 * LCP das páginas principais e LISTA o que passar de 3 s (anotação e console);
 * não reprova, porque o número depende da máquina. Só Chromium (CDP).
 */
const PAGINAS_LENTAS = ["/", "/crm-whatsapp-ia", "/servicos", "/login"];
const LIMITE_MS = 3_000;

for (const caminho of PAGINAS_LENTAS) {
  test(`celular + Slow 4G: ${caminho}`, async ({ page, browserName }) => {
    test.skip(browserName !== "chromium", "throttling só via CDP");
    test.setTimeout(120_000);
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Network.enable");
    await cdp.send("Network.emulateNetworkConditions", {
      offline: false,
      latency: 150,
      downloadThroughput: (1.6 * 1024 * 1024) / 8,
      uploadThroughput: (750 * 1024) / 8,
    });
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });

    const resposta = await page.goto(caminho, {
      waitUntil: "load",
      timeout: 90_000,
    });
    expect(resposta?.ok()).toBe(true);

    const medidas = await page.evaluate(
      () =>
        new Promise<{ fcp: number; lcp: number }>((resolve) => {
          const fcp =
            performance
              .getEntriesByType("paint")
              .find((e) => e.name === "first-contentful-paint")?.startTime ?? 0;
          let lcp = 0;
          new PerformanceObserver((lista) => {
            for (const e of lista.getEntries()) lcp = e.startTime;
          }).observe({ type: "largest-contentful-paint", buffered: true });
          setTimeout(() => resolve({ fcp, lcp }), 1_000);
        }),
    );

    const linha = `${caminho}: FCP ${Math.round(medidas.fcp)} ms, LCP ${Math.round(medidas.lcp)} ms`;
    console.log(`[045.14] ${linha}`);
    if (medidas.lcp > LIMITE_MS || medidas.fcp > LIMITE_MS) {
      test.info().annotations.push({ type: "acima-de-3s", description: linha });
    }
  });
}
