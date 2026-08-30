import { describe, it, expect } from "vitest";
import {
  LEGACY_TO_MODERN_ALIAS,
  LEGACY_KEYS_WITHOUT_MODERN_EQUIVALENT,
  resolveMessageTemplate,
  resolveMessageTemplateBody,
  resolveMessageTemplatePreview,
} from "./legacyCompat";
import {
  TEMPLATE_VARIABLE_MAP,
  type TemplateVariableContext,
} from "./registry";
import { TEMPLATE_VARIABLES } from "./types";
import type { TemplateVariables } from "./variables";

const LEGACY_VARS: TemplateVariables = {
  nome: "Maria (contato)",
  empresa: "Acme Ltda",
  servico: "Gestão de tráfego",
  responsavel: "Carla (vendas)",
  data: "01/09/2026",
  horario: "14:30",
  link_proposta: "https://exemplo.com/proposta/1",
};

const MODERN_CTX: TemplateVariableContext = {
  client: {
    companyName: "Acme Ltda (moderno)",
    contactName: "Maria (moderno)",
  },
  deal: { title: "Negócio X", interest: "Consultoria", assigneeName: "Carla" },
  proposal: { link: "https://exemplo.com/proposta/moderna" },
  space: { name: "LeadForge Digital" },
};

describe("LEGACY_TO_MODERN_ALIAS — adaptador explícito e testável (§6) [teste 7]", () => {
  it("toda chave legada aliasada aponta pra uma chave REAL do registry moderno", () => {
    for (const [legacyKey, modernKey] of Object.entries(
      LEGACY_TO_MODERN_ALIAS,
    )) {
      expect(
        TEMPLATE_VARIABLE_MAP.has(modernKey),
        `alias "${legacyKey}" → "${modernKey}" precisa existir no registry`,
      ).toBe(true);
    }
  });

  it("cobre exatamente todas as chaves legadas reais (nenhuma esquecida, nenhuma inventada)", () => {
    const legacyKeys = TEMPLATE_VARIABLES.map((v) => v.key).sort();
    const documented = [
      ...Object.keys(LEGACY_TO_MODERN_ALIAS),
      ...LEGACY_KEYS_WITHOUT_MODERN_EQUIVALENT,
    ].sort();
    expect(documented).toEqual(legacyKeys);
  });

  it("alias legado continua funcionando na resolução de verdade (não é só documentação morta)", () => {
    // Pega cada alias e confirma que o campo moderno equivalente realmente
    // resolve pelo registry, com o mesmo contexto usado nos testes acima.
    for (const modernKey of Object.values(LEGACY_TO_MODERN_ALIAS)) {
      const result = resolveMessageTemplateBody(
        `{{${modernKey}}}`,
        {},
        MODERN_CTX,
      );
      expect(result.startsWith("{{")).toBe(false); // resolveu, não ficou literal
    }
  });
});

describe("resolveMessageTemplate — resolução NÃO RECURSIVA (passagem única sobre o texto original)", () => {
  it("1. legado normal resolve", () => {
    const result = resolveMessageTemplateBody(
      "Olá {{nome}}, aqui é da {{empresa}}.",
      LEGACY_VARS,
      {},
    );
    expect(result).toBe("Olá Maria (contato), aqui é da Acme Ltda.");
  });

  it("2. moderno normal resolve", () => {
    const result = resolveMessageTemplateBody(
      "Olá {{client.contactName}}, sobre {{deal.title}}.",
      {},
      MODERN_CTX,
    );
    expect(result).toBe("Olá Maria (moderno), sobre Negócio X.");
  });

  it("3. legado + moderno no mesmo template resolvem os dois", () => {
    const result = resolveMessageTemplateBody(
      "{{nome}} da {{empresa}} — interesse: {{deal.interest}}",
      LEGACY_VARS,
      MODERN_CTX,
    );
    expect(result).toBe(
      "Maria (contato) da Acme Ltda — interesse: Consultoria",
    );
  });

  it("4. valor LEGADO contém placeholder moderno → entra como texto literal, NUNCA é resolvido de novo", () => {
    // template: "Olá {{nome}}" — nome (dado vindo do CRM) É LITERALMENTE
    // "{{proposal.link}}". Resultado esperado: "Olá {{proposal.link}}", e
    // NÃO o link real — dado nunca vira uma nova expressão de template.
    const result = resolveMessageTemplateBody(
      "Olá {{nome}}",
      { nome: "{{proposal.link}}" },
      MODERN_CTX, // tem proposal.link com valor real — não pode vazar aqui
    );
    expect(result).toBe("Olá {{proposal.link}}");
    expect(result).not.toContain("exemplo.com/proposta/moderna");
  });

  it("5. valor MODERNO contém placeholder legado → entra como texto literal, NUNCA é resolvido de novo", () => {
    // template: "Olá {{client.contactName}}" — contactName (dado) É
    // LITERALMENTE "{{empresa}}". Resultado esperado: "Olá {{empresa}}", e
    // NÃO o nome da empresa.
    const ctx: TemplateVariableContext = {
      client: { contactName: "{{empresa}}" },
    };
    const result = resolveMessageTemplateBody(
      "Olá {{client.contactName}}",
      LEGACY_VARS, // tem empresa com valor real — não pode vazar aqui
      ctx,
    );
    expect(result).toBe("Olá {{empresa}}");
    expect(result).not.toContain("Acme Ltda");
  });

  it("6. valor contém placeholder perigoso/inválido → nunca tenta resolver, nunca gera erro, fica literal", () => {
    const result = resolveMessageTemplateBody(
      "Olá {{nome}}",
      { nome: "{{process.env.SECRET}}" },
      {},
    );
    expect(result).toBe("Olá {{process.env.SECRET}}");
  });

  it("placeholder legado sem valor disponível permanece literal (mesmo comportamento de sempre)", () => {
    const result = resolveMessageTemplateBody(
      "Agendamento: {{link_agendamento}}",
      LEGACY_VARS,
      {},
    );
    expect(result).toBe("Agendamento: {{link_agendamento}}");
  });

  it("variável moderna inválida (categoria indisponível) no texto ORIGINAL continua detectada", () => {
    const result = resolveMessageTemplate(
      "{{ticket.code}}", // ticket não é categoria disponível neste contexto
      {},
      MODERN_CTX,
    );
    expect(result.text).toBe("{{ticket.code}}");
    expect(result.unresolved).toEqual(["{{ticket.code}}"]);
  });

  it("placeholder verdadeiramente desconhecido (nem legado nem moderno) permanece literal", () => {
    const result = resolveMessageTemplateBody(
      "Teste {{isso_nao_existe}}",
      LEGACY_VARS,
      MODERN_CTX,
    );
    expect(result).toBe("Teste {{isso_nao_existe}}");
  });

  it("texto sem nenhuma variável passa direto", () => {
    const result = resolveMessageTemplateBody(
      "Mensagem fixa, sem chaves.",
      {},
      {},
    );
    expect(result).toBe("Mensagem fixa, sem chaves.");
  });
});

describe("8. preview e envio usam exatamente o mesmo resolver seguro", () => {
  it("resolveMessageTemplatePreview é o MESMO objeto de função que resolveMessageTemplate (não uma reimplementação paralela)", () => {
    expect(resolveMessageTemplatePreview).toBe(resolveMessageTemplate);
  });

  it("resolveMessageTemplateBody (usado no compose de envio) devolve exatamente o `.text` do núcleo único", () => {
    const body = "{{nome}} — {{deal.title}}";
    const core = resolveMessageTemplate(body, LEGACY_VARS, MODERN_CTX);
    const viaBody = resolveMessageTemplateBody(body, LEGACY_VARS, MODERN_CTX);
    expect(viaBody).toBe(core.text);
  });

  it("preview também é não-recursivo: valor malicioso não vaza no aviso nem no texto", () => {
    const result = resolveMessageTemplatePreview(
      "Olá {{nome}}",
      { nome: "{{deal.title}}" },
      { deal: { title: "Segredo que não deveria aparecer" } },
    );
    expect(result.text).toBe("Olá {{deal.title}}");
    expect(result.unresolved).toEqual([]); // não é "desconhecido": é dado, nem chega a ser avaliado como token
  });
});
