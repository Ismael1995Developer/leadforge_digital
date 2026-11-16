import { afterEach, describe, expect, it, vi } from "vitest";

import { trackGaEvent, trackGaLead } from "./ga";

function janela(gtag?: (...args: unknown[]) => void) {
  vi.stubGlobal("window", {
    gtag,
    location: { pathname: "/atendimento/ba/salvador" },
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("trackGaLead (Feature-034.4)", () => {
  it("envia generate_lead com a origem e a página, sem dado pessoal", () => {
    const gtag = vi.fn();
    janela(gtag);
    trackGaLead("lead_dialog", { origin: "home_hero" }, () => true);
    expect(gtag).toHaveBeenCalledWith("event", "generate_lead", {
      lead_source: "lead_dialog",
      page_path: "/atendimento/ba/salvador",
      origin: "home_hero",
    });
  });

  it("sem consentimento de Análise não envia nada", () => {
    const gtag = vi.fn();
    janela(gtag);
    trackGaLead("orcamento", {}, () => false);
    expect(gtag).not.toHaveBeenCalled();
  });

  it("sem gtag carregado (bloqueador, consentimento recusado) não quebra", () => {
    janela(undefined);
    expect(() => trackGaLead("diagnostico", {}, () => true)).not.toThrow();
  });

  it("erro dentro do gtag não chega ao formulário", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    janela(() => {
      throw new TypeError("quebrou");
    });
    expect(() => trackGaEvent("generate_lead", {}, () => true)).not.toThrow();
    expect(warn).toHaveBeenCalledWith("[GA4] Evento não enviado.", {
      eventName: "generate_lead",
      reason: "TypeError",
    });
    warn.mockRestore();
  });

  it("no servidor (sem window) é um no-op", () => {
    expect(() => trackGaLead("orcamento", {}, () => true)).not.toThrow();
  });
});
