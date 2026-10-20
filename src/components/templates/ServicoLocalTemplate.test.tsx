/**
 * Títulos das páginas por cidade: nomes com hífen ("Xangri-Lá") não podem
 * quebrar de linha no hífen, e o texto continua o mesmo para busca e leitor.
 */

import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { semQuebraNoHifen } from "./ServicoLocalTemplate";

describe("semQuebraNoHifen", () => {
  it("envolve a palavra com hífen num span sem quebra, sem alterar o texto", () => {
    const html = renderToStaticMarkup(
      <h1>{semQuebraNoHifen("Tráfego pago em Xangri-Lá para quem atende")}</h1>,
    );
    expect(html).toContain('<span class="whitespace-nowrap">Xangri-Lá</span>');
    expect(html.replace(/<[^>]+>/g, "")).toBe(
      "Tráfego pago em Xangri-Lá para quem atende",
    );
  });

  it("não mexe em títulos sem hífen", () => {
    const html = renderToStaticMarkup(
      <h1>{semQuebraNoHifen("Gestão de tráfego em Torres")}</h1>,
    );
    expect(html).toBe("<h1>Gestão de tráfego em Torres</h1>");
  });
});
