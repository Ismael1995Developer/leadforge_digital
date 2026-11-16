/**
 * Eventos do Google Analytics 4 no navegador (Feature-034.4 e 034.5).
 *
 * O `gtag` é carregado por `WebSite/src/components/tracking/GoogleAnalytics.tsx`
 * só com consentimento da categoria Análise — este módulo usa essa mesma tag,
 * sem segunda instalação. Sem um evento de lead, o GA4 mostrava "Eventos
 * principais = 0": `generate_lead` (evento recomendado pelo Google) sai em
 * dois casos, para ser marcado como evento principal no painel do GA4:
 *
 * - envio de formulário concluído com sucesso (`trackGaLead`), uma vez por
 *   envio — a chave de deduplicação é o `eventId` que o formulário já gera;
 * - clique em link de WhatsApp da empresa (`instalarRastreioWhatsapp`), por um
 *   único ouvinte no documento, que cobre botão flutuante, CTAs e links do
 *   conteúdo sem mexer em cada um.
 *
 * Mesmo molde do `trackFbqEvent`: confere o consentimento a cada chamada,
 * nunca lança e nunca recebe dado pessoal (nome, e-mail, telefone do lead).
 */

import { hasLiveAnalyticsConsent } from "./cookieConsent";

declare global {
  interface Window {
    gtag?: (...args: unknown[]) => void;
  }
}

/** Parâmetros sem dado pessoal: origem, formulário, página, link. */
export type GaEventParams = Record<string, string | number | undefined>;

type Consentimento = () => boolean;

export function trackGaEvent(
  eventName: string,
  params: GaEventParams = {},
  consentido: Consentimento = hasLiveAnalyticsConsent,
): boolean {
  if (typeof window === "undefined" || typeof window.gtag !== "function") {
    return false;
  }
  if (!consentido()) return false;
  try {
    window.gtag("event", eventName, params);
    return true;
  } catch (error) {
    console.warn("[GA4] Evento não enviado.", {
      eventName,
      reason: error instanceof Error ? error.name : "unknown",
    });
    return false;
  }
}

function paginaAtual(): string | undefined {
  return typeof window === "undefined" ? undefined : window.location.href;
}

/** Envios de formulário já contados nesta aba (re-render, duplo envio). */
const leadsContados = new Set<string>();

/**
 * Formulário enviado com sucesso (resposta OK do backend). Chamar só depois
 * do sucesso, nunca no clique do botão nem com validação reprovada.
 * `dedupKey` (o `eventId` do envio) garante um único evento por envio.
 */
export function trackGaLead(
  formId: string,
  opcoes: {
    dedupKey?: string;
    extra?: GaEventParams;
    consentido?: Consentimento;
  } = {},
): void {
  const { dedupKey, extra = {}, consentido } = opcoes;
  if (dedupKey && leadsContados.has(dedupKey)) return;
  const enviado = trackGaEvent(
    "generate_lead",
    {
      lead_source: "formulario",
      form_id: formId,
      page_location: paginaAtual(),
      ...extra,
    },
    consentido,
  );
  if (enviado && dedupKey) leadsContados.add(dedupKey);
}

const HOSTS_WHATSAPP = new Set([
  "wa.me",
  "api.whatsapp.com",
  "web.whatsapp.com",
]);

/**
 * O número aceito com e sem o 9 do celular depois do DDD
 * ("5554994480488" e "555494480488"): links antigos usam a forma curta.
 */
function formasDoNumero(numero: string): Set<string> {
  const digitos = numero.replace(/\D/g, "");
  const formas = new Set([digitos]);
  if (digitos.length === 13 && digitos[4] === "9") {
    formas.add(digitos.slice(0, 4) + digitos.slice(5));
  }
  return formas;
}

/** `href` abre conversa com o WhatsApp da empresa (não com o de um cliente). */
export function ehWhatsappDaEmpresa(
  href: string,
  numero: string,
  base = "https://leadforgedigital.com.br/",
): boolean {
  let url: URL;
  try {
    url = new URL(href, base);
  } catch {
    return false;
  }
  let destino: string | null = null;
  if (url.protocol === "whatsapp:") {
    destino = url.searchParams.get("phone");
  } else if (HOSTS_WHATSAPP.has(url.hostname.replace(/^www\./, ""))) {
    destino =
      url.hostname === "wa.me"
        ? (url.pathname.split("/").filter(Boolean)[0] ?? null)
        : url.searchParams.get("phone");
  }
  if (!destino) return false;
  return formasDoNumero(numero).has(destino.replace(/\D/g, ""));
}

/** Mesmo link clicado de novo dentro desta janela conta uma vez só. */
const JANELA_DUPLO_CLIQUE_MS = 1000;
let ultimoClique: { href: string; em: number } | null = null;

/**
 * Clique num link de WhatsApp da empresa. `transport_type: "beacon"` porque
 * o link costuma abrir outra aba ou o aplicativo, e a página pode sair antes
 * de o pedido terminar.
 */
export function trackGaWhatsappClick(
  href: string,
  agora: number = Date.now(),
  consentido?: Consentimento,
): void {
  if (
    ultimoClique &&
    ultimoClique.href === href &&
    agora - ultimoClique.em < JANELA_DUPLO_CLIQUE_MS
  ) {
    return;
  }
  const enviado = trackGaEvent(
    "generate_lead",
    {
      lead_source: "whatsapp",
      link_url: href,
      page_location: paginaAtual(),
      transport_type: "beacon",
    },
    consentido,
  );
  if (enviado) ultimoClique = { href, em: agora };
}

/**
 * Um ouvinte de clique no documento (fase de captura) para todos os links de
 * WhatsApp da empresa. Devolve a função que o remove. Instalado uma vez pelo
 * componente do GA; links de WhatsApp de clientes (painel, CRM) ficam de fora
 * porque o número não é o da empresa.
 */
export function instalarRastreioWhatsapp(
  numero: string,
  doc: Document = document,
): () => void {
  const aoClicar = (evento: Event) => {
    const alvo = evento.target;
    if (!(alvo instanceof Element)) return;
    const link = alvo.closest("a[href]");
    if (!link) return;
    const href = link.getAttribute("href") ?? "";
    if (ehWhatsappDaEmpresa(href, numero, doc.location?.href)) {
      trackGaWhatsappClick((link as HTMLAnchorElement).href || href);
    }
  };
  doc.addEventListener("click", aoClicar, true);
  return () => doc.removeEventListener("click", aoClicar, true);
}

/** Só para testes: zera a memória de deduplicação. */
export function _reiniciarDeduplicacaoGa(): void {
  leadsContados.clear();
  ultimoClique = null;
}
