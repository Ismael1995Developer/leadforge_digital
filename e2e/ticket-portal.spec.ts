/**
 * Portal público de abertura de Ticket — navegador de verdade.
 *
 * **O envio é INTERCEPTADO de propósito.** O `webServer` do Playwright roda
 * `npm run dev`, que lê o `.env` e aponta para `leadforge_dev` — banco com
 * dado real. Uma submissão de verdade criaria tickets lá a cada execução da
 * suíte, exatamente o tipo de lixo que já custou caro neste projeto. A
 * geração real da OS e a persistência dos anexos são cobertas pelos testes de
 * integração, contra `leadforge_test`.
 *
 * O que só o navegador prova, e por isso está aqui: o formulário renderiza,
 * os seletores respondem, a validação de arquivo acontece antes do envio, o
 * rascunho sobrevive ao recarregar, e o layout cabe no celular.
 *
 * Como rodar:
 *   npm run test:e2e -- e2e/ticket-portal.spec.ts
 */

import { expect, test, type Page } from "@playwright/test";

const PORTAL = "/abrir-chamado/myfamily";
const DRAFT_KEY = "lf:ticket-draft:myfamily";

/** Responde o POST sem tocar o banco. Devolve a OS como o servidor devolveria. */
async function interceptarEnvio(page: Page, protocol = "OS-2026-000123") {
  await page.route("**/api/chamados", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        ok: true,
        ticket: { id: "tst", code: "MF-0001", number: 1, protocol },
      }),
    });
  });
}

/** Preenche o mínimo que o formulário exige para enviar. */
async function preencherMinimo(page: Page) {
  await page.getByRole("button", { name: /Suporte \/ Ajuda/ }).click();
  await page.getByPlaceholder("Seu nome").fill("Fulano de Tal");
  await page.getByPlaceholder("voce@empresa.com").fill("fulano@exemplo.test");
  await page.getByRole("checkbox").check();
}

// Sem `addInitScript` de limpeza: ele roda a CADA navegação, inclusive no
// reload, e apagaria o rascunho exatamente no teste que verifica se ele
// sobrevive. Cada teste do Playwright já nasce num contexto novo, com
// `localStorage` vazio.

/**
 * O banner de cookies é `fixed bottom-0 z-[100]` e cobre o botão de envio —
 * o clique vai nele, não no formulário. Aqui o consentimento entra pronto no
 * cookie, como se a pessoa já tivesse respondido numa visita anterior. O
 * banner em si tem suíte própria (`cookie-consent.spec.ts`); repetir a
 * interação dele em cada teste de ticket só tornaria estes mais frágeis.
 */
test.beforeEach(async ({ context, baseURL }) => {
  await context.addCookies([
    {
      name: "lfd_cookie_consent",
      value: encodeURIComponent(
        JSON.stringify({
          necessary: true,
          analytics: false,
          marketing: false,
          functional: false,
          version: 1,
          timestamp: new Date().toISOString(),
        }),
      ),
      url: baseURL ?? "http://127.0.0.1:3000",
    },
  ]);
});

test.describe("nomenclatura e estrutura", () => {
  test("fala em ticket, não em chamado", async ({ page }) => {
    await page.goto(PORTAL);
    await expect(
      page.getByRole("button", { name: /Abrir ticket/ }),
    ).toBeVisible();
    await expect(page.getByText(/tipo do ticket/i)).toBeVisible();
  });

  test("não pede endereço — foi removido do portal público", async ({
    page,
  }) => {
    await page.goto(PORTAL);
    await expect(page.getByLabel(/CEP/i)).toHaveCount(0);
  });
});

test.describe("categorias e impacto operacional", () => {
  test("oferece as áreas novas e mantém 'Outro'", async ({ page }) => {
    await page.goto(PORTAL);
    for (const area of [
      "Acessos",
      "Telefonia",
      "Infraestrutura",
      "Impressoras",
      "Outro",
    ]) {
      await expect(page.getByRole("button", { name: area })).toBeVisible();
    }
  });

  test("'consegue continuar trabalhando?' tem as três respostas e alterna", async ({
    page,
  }) => {
    await page.goto(PORTAL);
    const parado = page.getByRole("button", { name: /Não, estou parado/ });
    await expect(parado).toBeVisible();
    await expect(
      page.getByRole("button", { name: /Sim, com limitações/ }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: /Sim, posso aguardar/ }),
    ).toBeVisible();

    await parado.click();
    await expect(parado).toHaveAttribute("aria-pressed", "true");
    // Clicar de novo desmarca — a pergunta é opcional.
    await parado.click();
    await expect(parado).toHaveAttribute("aria-pressed", "false");
  });
});

test.describe("anexos", () => {
  test("aceita imagem e mostra nome e tamanho", async ({ page }) => {
    await page.goto(PORTAL);
    await page.setInputFiles('input[type="file"]', {
      name: "print.png",
      mimeType: "image/png",
      buffer: Buffer.from("conteudo-de-imagem"),
    });
    const item = page.locator("li", { hasText: "print.png" });
    await expect(item).toBeVisible();
    // O tamanho sai ao lado do nome, na própria linha do anexo — o texto
    // de ajuda ("10 MB cada") também casaria num seletor solto.
    await expect(item).toContainText(/\d+\s?(B|KB|MB)/);
  });

  test("recusa executável ANTES de enviar, dizendo o nome do arquivo", async ({
    page,
  }) => {
    await page.goto(PORTAL);
    await page.setInputFiles('input[type="file"]', {
      name: "malware.exe",
      mimeType: "application/x-msdownload",
      buffer: Buffer.from("MZ"),
    });
    await expect(page.getByText(/malware\.exe/)).toBeVisible();
    await expect(page.getByText(/não é um tipo aceito/i)).toBeVisible();
  });

  test("recusa arquivo grande demais e diz o limite", async ({ page }) => {
    await page.goto(PORTAL);
    await page.setInputFiles('input[type="file"]', {
      name: "gigante.png",
      mimeType: "image/png",
      buffer: Buffer.alloc(11 * 1024 * 1024),
    });
    await expect(page.getByText(/passa de 10 MB/i)).toBeVisible();
  });

  test("o arquivo NUNCA vai para o armazenamento do navegador", async ({
    page,
  }) => {
    await page.goto(PORTAL);
    await page.locator("#ticket-subject").fill("Impressora parou");
    await page.setInputFiles('input[type="file"]', {
      name: "print.png",
      mimeType: "image/png",
      buffer: Buffer.from("BYTES-SECRETOS-DO-ANEXO"),
    });
    await expect(page.getByText("print.png")).toBeVisible();

    const guardado = await page.evaluate(() =>
      JSON.stringify(window.localStorage),
    );
    // O rascunho guarda texto; bytes de arquivo, nunca.
    expect(guardado).not.toContain("BYTES-SECRETOS-DO-ANEXO");
    expect(guardado).not.toContain("print.png");
  });
});

test.describe("rascunho automático", () => {
  test("recupera o texto depois de recarregar, e avisa", async ({ page }) => {
    await page.goto(PORTAL);
    await page.locator("#ticket-subject").fill("Impressora do 2º andar");
    await page.getByRole("button", { name: /Incidente \/ Erro/ }).click();
    // Dá tempo do efeito de autosave rodar.
    await expect
      .poll(() =>
        page.evaluate((k) => window.localStorage.getItem(k), DRAFT_KEY),
      )
      .not.toBeNull();

    await page.reload();
    await expect(
      page.getByText(/Recuperamos o que você tinha começado/i),
    ).toBeVisible();
    await expect(page.locator("#ticket-subject")).toHaveValue(
      "Impressora do 2º andar",
    );
  });

  test("descartar limpa o formulário e o armazenamento", async ({ page }) => {
    await page.goto(PORTAL);
    await page.locator("#ticket-subject").fill("Some daqui");
    await expect
      .poll(() =>
        page.evaluate((k) => window.localStorage.getItem(k), DRAFT_KEY),
      )
      .not.toBeNull();

    await page.reload();
    await page.getByRole("button", { name: /Descartar/ }).click();
    await expect(page.locator("#ticket-subject")).toHaveValue("");
    expect(
      await page.evaluate((k) => window.localStorage.getItem(k), DRAFT_KEY),
    ).toBeNull();
  });

  test("rascunho vencido não volta — e sai do navegador", async ({ page }) => {
    // 25h atrás: passou do TTL de 24h.
    await page.addInitScript(
      ({ k, antigo }) => {
        window.localStorage.setItem(
          k,
          JSON.stringify({ savedAt: antigo, data: { subject: "texto velho" } }),
        );
      },
      { k: DRAFT_KEY, antigo: Date.now() - 25 * 60 * 60 * 1000 },
    );

    await page.goto(PORTAL);
    await expect(page.locator("#ticket-subject")).toHaveValue("");
    await expect(
      page.getByText(/Recuperamos o que você tinha começado/i),
    ).toHaveCount(0);
    expect(
      await page.evaluate((k) => window.localStorage.getItem(k), DRAFT_KEY),
    ).toBeNull();
  });
});

test.describe("abertura e mensagens", () => {
  test("sem os campos obrigatórios, o envio fica bloqueado", async ({
    page,
  }) => {
    await page.goto(PORTAL);
    const enviar = page.getByRole("button", { name: /Abrir ticket/ });
    // Sem nada preenchido, o botão nasce desabilitado — a tela impede o
    // envio ANTES de qualquer requisição, em vez de deixar tentar e recusar.
    await expect(enviar).toBeDisabled();

    // Falta só o tipo: continua bloqueado.
    await page.getByPlaceholder("Seu nome").fill("Fulano de Tal");
    await page.getByPlaceholder("voce@empresa.com").fill("fulano@exemplo.test");
    await page.getByRole("checkbox").check();
    await expect(enviar).toBeDisabled();

    // Com o tipo, libera.
    await page.getByRole("button", { name: /Suporte \/ Ajuda/ }).click();
    await expect(enviar).toBeEnabled();
  });

  test("abertura completa mostra o número da OS", async ({ page }) => {
    await interceptarEnvio(page, "OS-2026-000123");
    await page.goto(PORTAL);
    await preencherMinimo(page);
    await page.getByRole("button", { name: /Abrir ticket/ }).click();

    await expect(page.getByText(/Ticket aberto!/)).toBeVisible();
    await expect(page.getByText("OS-2026-000123")).toBeVisible();
    await expect(page.getByText(/Guarde o número de OS/i)).toBeVisible();
  });

  test("ao abrir o ticket, o rascunho é apagado", async ({ page }) => {
    await interceptarEnvio(page);
    await page.goto(PORTAL);
    await preencherMinimo(page);
    await page.locator("#ticket-subject").fill("Algo");
    await page.getByRole("button", { name: /Abrir ticket/ }).click();

    await expect(page.getByText(/Ticket aberto!/)).toBeVisible();
    // Nunca fica uma cópia do que já foi enviado.
    expect(
      await page.evaluate((k) => window.localStorage.getItem(k), DRAFT_KEY),
    ).toBeNull();
  });

  test("erro do servidor é mostrado, e nada é perdido", async ({ page }) => {
    await page.route("**/api/chamados", async (route) => {
      if (route.request().method() !== "POST") return route.fallback();
      await route.fulfill({
        status: 400,
        contentType: "application/json",
        body: JSON.stringify({ error: "Arquivo não aceito." }),
      });
    });
    await page.goto(PORTAL);
    await preencherMinimo(page);
    await page.getByRole("button", { name: /Abrir ticket/ }).click();

    await expect(page.getByText("Arquivo não aceito.")).toBeVisible();
    // O que a pessoa digitou continua na tela.
    await expect(page.getByPlaceholder("Seu nome")).toHaveValue(
      "Fulano de Tal",
    );
  });
});

test.describe("layout", () => {
  test("cabe na tela sem rolagem horizontal", async ({ page }) => {
    await page.goto(PORTAL);
    const estourou = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 1,
    );
    expect(estourou).toBe(false);
  });

  test("os controles principais ficam visíveis e clicáveis", async ({
    page,
  }) => {
    await page.goto(PORTAL);
    await expect(
      page.getByRole("button", { name: /Suporte \/ Ajuda/ }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: /Abrir ticket/ }),
    ).toBeVisible();
    await expect(page.locator('input[type="file"]')).toBeVisible();
  });
});
