import { describe, expect, it } from "vitest";
import { providerRegistry } from "@backend/lib/provedores/registry";
import { TITULO_MAX } from "@backend/lib/site";
import {
  DISPONIBILIDADE,
  FLOW,
  FLOW_CANAIS,
  FLOW_FAQ,
  FLOW_HERO,
  FLOW_OFERTA_ASSOCIADA,
  FLOW_PLANOS,
  FLOW_RECURSOS,
  FLOW_SEO,
  flowSoftwareSchema,
  flowTextos,
  flowWhatsappUrl,
} from "./leadforge-flow";

const textos = flowTextos();
const todos = textos.join("\n").toLowerCase();

describe("landing do LeadForge Flow: o que NÃO pode aparecer (D6 pendente)", () => {
  it("nenhum valor, cota, teste grátis, prazo, checkout ou cadastro", () => {
    expect(todos).not.toMatch(/r\$/);
    expect(todos).not.toMatch(/gr[áa]tis|gratuit/);
    expect(todos).not.toMatch(/\bteste\b|\bexperimente\b|\bcomece agora\b/);
    expect(todos).not.toMatch(/\d+\s*dias?/);
    expect(todos).not.toMatch(/checkout|assine|contrate|cadastre-se|pagamento/);
    expect(todos).not.toMatch(/\d+\s*%/);
    expect(todos).not.toMatch(/por m[eê]s|\/m[eê]s|por usu[áa]rio/);
  });

  it("sem resultado inventado nem promessa absoluta", () => {
    expect(todos).not.toMatch(/aumente|dobre|triplique|garant|100%|sem falhas/);
    expect(todos).not.toMatch(/\bmil(hares)?\b.*(clientes|empresas)/);
  });

  it("não cita o fornecedor da plataforma de apoio", () => {
    const termos = [
      ...providerRegistry.list().flatMap((d) => [d.displayName, d.key]),
      "bolten",
      "postiz",
      "umami",
    ]
      .map((t) => t.toLowerCase().replace(/_/g, " "))
      .filter((t) => t.length >= 3);
    for (const termo of termos) expect(todos).not.toContain(termo);
  });

  it("os planos são só Free, Plus e Premium, sem número", () => {
    expect(FLOW_PLANOS.map((p) => p.nome)).toEqual(["Free", "Plus", "Premium"]);
    for (const plano of FLOW_PLANOS) {
      expect(`${plano.para} ${plano.texto}`).not.toMatch(/\d/);
    }
  });
});

describe("landing do LeadForge Flow: disponibilidade por evidência", () => {
  const itens = [...FLOW_RECURSOS, ...FLOW_CANAIS];

  it("todo status é válido e todo item guarda a evidência da classificação", () => {
    for (const item of itens) {
      expect(Object.keys(DISPONIBILIDADE)).toContain(item.status);
      expect(item.evidencia.length, item.titulo).toBeGreaterThan(40);
    }
  });

  it("nada é 'Disponível' enquanto o produto não está acessível ao público", () => {
    // Cadastro público e cobrança desligados, catálogo em rascunho (D6) e sem
    // tela de cliente SaaS: nenhum recurso é acessível ao público anunciado.
    // Para liberar um status, mude a evidência E este teste, de propósito.
    expect(itens.filter((i) => i.status === "disponivel")).toEqual([]);
  });

  it("IA, automações e relatórios são 'Planejado'; o resto implementado em parte é 'Em evolução'", () => {
    const por = (titulo: string) =>
      itens.find((r) => r.titulo === titulo)?.status;
    expect(por("Inteligência artificial")).toBe("planejado");
    expect(por("Automações")).toBe("planejado");
    expect(por("Relatórios do funil")).toBe("planejado");
    expect(por("Funil de vendas visual")).toBe("em-evolucao");
    expect(por("WhatsApp")).toBe("em-evolucao");
  });
});

describe("landing do LeadForge Flow: posicionamento", () => {
  it("é SaaS em preparação comercial e não se confunde com a oferta de CRM com WhatsApp e IA", () => {
    expect(FLOW_SEO.description).toMatch(/SaaS/);
    expect(FLOW_SEO.description).toMatch(/preparação comercial/);
    expect(FLOW_HERO.selo).toMatch(/em preparação comercial/);
    const diferenca = FLOW_FAQ.find((f) => /mesmo produto/.test(f.pergunta));
    expect(diferenca?.resposta).toMatch(/^Não\./);
    expect(diferenca?.resposta).toMatch(/assinaturas diferentes/);
    expect(FLOW_OFERTA_ASSOCIADA.texto).toMatch(/produto diferente/);
  });
});

describe("landing do LeadForge Flow: SEO", () => {
  it("título até 60 caracteres, descrição até 160, e a rota não colide", () => {
    expect(FLOW_SEO.title.length).toBeLessThanOrEqual(TITULO_MAX);
    expect(FLOW_SEO.description.length).toBeLessThanOrEqual(160);
    expect(FLOW_SEO.description.length).toBeGreaterThan(70);
    expect(FLOW.path).toBe("/leadforge-flow");
    expect(FLOW.path).not.toBe(FLOW.paginaWhatsapp);
  });

  it("não repete o foco da página de WhatsApp com IA", () => {
    expect(FLOW_SEO.title.toLowerCase()).not.toMatch(/whatsapp|ia\b/);
    expect(FLOW_SEO.keywords.join(" ").toLowerCase()).not.toMatch(
      /whatsapp|chatbot|agente de ia/,
    );
  });

  it("JSON-LD só com dado verificável: sem preço, nota ou contagem", () => {
    const schema = flowSoftwareSchema();
    expect(schema["@type"]).toBe("SoftwareApplication");
    expect(schema.name).toBe("LeadForge Flow");
    expect(schema.url).toBe("https://leadforgedigital.com.br/leadforge-flow");
    const json = JSON.stringify(schema);
    expect(json).not.toMatch(
      /offers|price|aggregateRating|ratingValue|review/i,
    );
  });

  it("FAQ com resposta direta e perguntas únicas", () => {
    const perguntas = FLOW_FAQ.map((f) => f.pergunta);
    expect(new Set(perguntas).size).toBe(perguntas.length);
    for (const item of FLOW_FAQ) {
      expect(item.resposta.length).toBeGreaterThan(60);
    }
  });
});

describe("landing do LeadForge Flow: conversão", () => {
  it("o WhatsApp usa o número oficial e identifica o interesse no produto", () => {
    const url = new URL(flowWhatsappUrl());
    expect(url.origin + url.pathname).toBe("https://wa.me/5554994480488");
    expect(url.searchParams.get("text")).toMatch(/LeadForge Flow/);
  });
});
