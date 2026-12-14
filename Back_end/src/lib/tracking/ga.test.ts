// @vitest-environment jsdom
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
  type Mock,
} from "vitest";

import {
  _reiniciarDeduplicacaoGa,
  ehWhatsappDaEmpresa,
  instalarRastreioWhatsapp,
  trackGaEvent,
  trackGaLead,
  trackGaWhatsappClick,
} from "./ga";
import { writeConsentToDocumentCookie } from "./cookieConsent";

const NUMERO = "5554994480488";
const sim = () => true;
let gtag: Mock<(...args: unknown[]) => void>;

beforeEach(() => {
  _reiniciarDeduplicacaoGa();
  gtag = vi.fn();
  window.gtag = gtag;
});

afterEach(() => {
  delete window.gtag;
  document.body.innerHTML = "";
});

describe("formulário enviado (034.5)", () => {
  it("generate_lead com lead_source 'formulario', form_id e page_location", () => {
    trackGaLead("orcamento", {
      dedupKey: "evt-1",
      extra: { servico: "sites" },
      consentido: sim,
    });
    expect(gtag).toHaveBeenCalledTimes(1);
    expect(gtag).toHaveBeenCalledWith("event", "generate_lead", {
      lead_source: "formulario",
      form_id: "orcamento",
      page_location: window.location.href,
      servico: "sites",
    });
  });

  it("o mesmo envio (re-render, duplo envio) conta uma vez só", () => {
    trackGaLead("lead_dialog", { dedupKey: "evt-2", consentido: sim });
    trackGaLead("lead_dialog", { dedupKey: "evt-2", consentido: sim });
    trackGaLead("lead_dialog", { dedupKey: "evt-3", consentido: sim });
    expect(gtag).toHaveBeenCalledTimes(2);
  });

  it("sem consentimento não envia e não 'gasta' a chave do envio", () => {
    trackGaLead("diagnostico", { dedupKey: "evt-4", consentido: () => false });
    expect(gtag).not.toHaveBeenCalled();
    trackGaLead("diagnostico", { dedupKey: "evt-4", consentido: sim });
    expect(gtag).toHaveBeenCalledTimes(1);
  });

  it("sem gtag carregado não quebra o formulário", () => {
    delete window.gtag;
    expect(() =>
      trackGaLead("orcamento", { dedupKey: "evt-5", consentido: sim }),
    ).not.toThrow();
  });

  it("erro dentro do gtag não chega ao formulário", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    window.gtag = () => {
      throw new TypeError("quebrou");
    };
    expect(trackGaEvent("generate_lead", {}, sim)).toBe(false);
    expect(warn).toHaveBeenCalledWith("[GA4] Evento não enviado.", {
      eventName: "generate_lead",
      reason: "TypeError",
    });
    warn.mockRestore();
  });
});

describe("link de WhatsApp da empresa", () => {
  it("reconhece wa.me, api.whatsapp.com e whatsapp://, com e sem o 9", () => {
    for (const href of [
      `https://wa.me/${NUMERO}?text=Ol%C3%A1`,
      "https://wa.me/555494480488",
      `https://api.whatsapp.com/send?phone=${NUMERO}&text=oi`,
      `https://web.whatsapp.com/send?phone=+${NUMERO}`,
      `whatsapp://send?phone=${NUMERO}`,
    ]) {
      expect(ehWhatsappDaEmpresa(href, NUMERO), href).toBe(true);
    }
  });

  it("número de cliente, outro site ou lixo não contam", () => {
    for (const href of [
      "https://wa.me/5551999999999",
      "https://wa.me/",
      "https://leadforgedigital.com.br/contato",
      `https://exemplo.com/?phone=${NUMERO}`,
      "javascript:alert(1)",
      "",
    ]) {
      expect(ehWhatsappDaEmpresa(href, NUMERO), href).toBe(false);
    }
  });

  it("clique: lead_source 'whatsapp', link_url, page_location e beacon", () => {
    const href = `https://wa.me/${NUMERO}?text=oi`;
    trackGaWhatsappClick(href, 1_000, sim);
    expect(gtag).toHaveBeenCalledWith("event", "generate_lead", {
      lead_source: "whatsapp",
      link_url: href,
      page_location: window.location.href,
      transport_type: "beacon",
    });
  });

  it("duplo clique no mesmo link em menos de 1 s conta uma vez", () => {
    const href = `https://wa.me/${NUMERO}`;
    trackGaWhatsappClick(href, 1_000, sim);
    trackGaWhatsappClick(href, 1_400, sim);
    trackGaWhatsappClick(href, 2_500, sim);
    expect(gtag).toHaveBeenCalledTimes(2);
  });
});

describe("ouvinte no documento", () => {
  function clicar(el: Element) {
    // o link não navega no teste: a captura roda antes e o padrão é cancelado
    el.addEventListener("click", (e) => e.preventDefault());
    el.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  }

  function montar() {
    document.body.innerHTML = `
      <a id="flutuante" href="https://wa.me/${NUMERO}?text=oi"><svg><path id="icone"/></svg></a>
      <a id="cliente" href="https://wa.me/5551999999999">cliente</a>
      <a id="outro" href="/contato">contato</a>`;
  }

  it("com consentimento de Análise: um evento por clique no WhatsApp da empresa, inclusive no ícone", () => {
    writeConsentToDocumentCookie({
      analytics: true,
      marketing: false,
      functional: false,
    });
    const remover = instalarRastreioWhatsapp(NUMERO);
    montar();
    clicar(document.getElementById("icone")!);
    clicar(document.getElementById("cliente")!);
    clicar(document.getElementById("outro")!);
    expect(gtag).toHaveBeenCalledTimes(1);
    expect(gtag.mock.calls[0][2]).toMatchObject({
      lead_source: "whatsapp",
      link_url: `https://wa.me/${NUMERO}?text=oi`,
      transport_type: "beacon",
    });
    remover();
    _reiniciarDeduplicacaoGa();
    clicar(document.getElementById("flutuante")!);
    expect(gtag).toHaveBeenCalledTimes(1);
  });

  it("sem consentimento de Análise, o clique não vira evento", () => {
    writeConsentToDocumentCookie({
      analytics: false,
      marketing: true,
      functional: false,
    });
    const remover = instalarRastreioWhatsapp(NUMERO);
    montar();
    clicar(document.getElementById("flutuante")!);
    remover();
    expect(gtag).not.toHaveBeenCalled();
  });
});
