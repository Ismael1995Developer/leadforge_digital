import { describe, expect, it } from "vitest";
import {
  commercialDiagnosisPatchSchema,
  computeDiagnosisCompletion,
  computeSuggestedPrefill,
  mergeCommercialDiagnosis,
  mergeDigitalPresencePrefill,
  OBJETIVO_PRINCIPAL_OPTIONS,
  PRINCIPAIS_DORES_OPTIONS,
  type CommercialDiagnosis,
} from "./commercial-diagnosis";

function empty(): CommercialDiagnosis {
  return {
    presencaDigital: {
      site: null,
      googleBusinessProfile: null,
      instagram: null,
      facebook: null,
    },
    aquisicao: { metaAds: null, googleAds: null, outrosCanais: null },
    atendimento: { whatsappComercial: null, crm: null, automacoes: null },
    negocio: {
      objetivoPrincipal: null,
      principaisDores: null,
      observacoes: null,
    },
    updatedAt: "2026-01-01T00:00:00.000Z",
  };
}

describe("commercialDiagnosisPatchSchema", () => {
  it("aceita patch parcial (só 1 grupo, só 1 campo)", () => {
    const parsed = commercialDiagnosisPatchSchema.safeParse({
      presencaDigital: { site: "SIM" },
    });
    expect(parsed.success).toBe(true);
  });

  it("aceita objeto vazio (nenhum grupo enviado)", () => {
    expect(commercialDiagnosisPatchSchema.safeParse({}).success).toBe(true);
  });

  it("rejeita campo desconhecido dentro de um grupo conhecido", () => {
    const parsed = commercialDiagnosisPatchSchema.safeParse({
      presencaDigital: { siteX: "SIM" },
    });
    expect(parsed.success).toBe(false);
  });

  it("rejeita grupo desconhecido no topo", () => {
    const parsed = commercialDiagnosisPatchSchema.safeParse({
      outroGrupo: {},
    });
    expect(parsed.success).toBe(false);
  });

  it("rejeita enum inválido (fora de SIM/NAO/NAO_SEI/NAO_SE_APLICA)", () => {
    const parsed = commercialDiagnosisPatchSchema.safeParse({
      presencaDigital: { site: "TALVEZ" },
    });
    expect(parsed.success).toBe(false);
  });

  it("aceita null explícito num campo (limpar valor salvo)", () => {
    const parsed = commercialDiagnosisPatchSchema.safeParse({
      presencaDigital: { site: null },
    });
    expect(parsed.success).toBe(true);
  });

  it("rejeita objetivoPrincipal com valor fora do vocabulário controlado", () => {
    const parsed = commercialDiagnosisPatchSchema.safeParse({
      negocio: { objetivoPrincipal: ["Não existe isso"] },
    });
    expect(parsed.success).toBe(false);
  });

  it("aceita objetivoPrincipal/principaisDores com valores do vocabulário", () => {
    const parsed = commercialDiagnosisPatchSchema.safeParse({
      negocio: {
        objetivoPrincipal: [OBJETIVO_PRINCIPAL_OPTIONS[0]],
        principaisDores: [PRINCIPAIS_DORES_OPTIONS[0]],
      },
    });
    expect(parsed.success).toBe(true);
  });

  it("rejeita outrosCanais além do cap (10 itens)", () => {
    const parsed = commercialDiagnosisPatchSchema.safeParse({
      aquisicao: {
        outrosCanais: Array.from({ length: 11 }, (_, i) => `canal-${i}`),
      },
    });
    expect(parsed.success).toBe(false);
  });

  it("rejeita string de outrosCanais além do cap de tamanho (60 chars)", () => {
    const parsed = commercialDiagnosisPatchSchema.safeParse({
      aquisicao: { outrosCanais: ["a".repeat(61)] },
    });
    expect(parsed.success).toBe(false);
  });

  it("rejeita observacoes acima de 500 chars", () => {
    const parsed = commercialDiagnosisPatchSchema.safeParse({
      negocio: { observacoes: "a".repeat(501) },
    });
    expect(parsed.success).toBe(false);
  });

  it("outrosCanais e observacoes não têm restrição de vocabulário (livres, só cap)", () => {
    const parsed = commercialDiagnosisPatchSchema.safeParse({
      aquisicao: { outrosCanais: ["Indicação de cliente"] },
      negocio: { observacoes: "Cliente pediu retorno em 2 semanas." },
    });
    expect(parsed.success).toBe(true);
  });

  it("rejeita updatedAt enviado pelo client — não é um campo aceito no schema", () => {
    const parsed = commercialDiagnosisPatchSchema.safeParse({
      updatedAt: "2020-01-01T00:00:00.000Z",
    });
    expect(parsed.success).toBe(false);
  });
});

describe("computeDiagnosisCompletion", () => {
  it("null => não iniciado, 0/11", () => {
    expect(computeDiagnosisCompletion(null)).toEqual({
      state: "nao_iniciado",
      answeredCount: 0,
      totalCount: 11,
    });
  });

  it("todos os campos nulos (objeto existe mas vazio) => não iniciado", () => {
    expect(computeDiagnosisCompletion(empty()).state).toBe("nao_iniciado");
  });

  it("alguns campos respondidos => parcial", () => {
    const d = empty();
    d.presencaDigital.site = "SIM";
    d.atendimento.crm = "NAO";
    const result = computeDiagnosisCompletion(d);
    expect(result.state).toBe("parcial");
    expect(result.answeredCount).toBe(2);
  });

  it("os 11 campos obrigatórios respondidos => concluído", () => {
    const d = empty();
    d.presencaDigital = {
      site: "SIM",
      googleBusinessProfile: "NAO",
      instagram: "NAO_SEI",
      facebook: "NAO_SE_APLICA",
    };
    d.aquisicao.metaAds = "SIM";
    d.aquisicao.googleAds = "NAO";
    d.atendimento = { whatsappComercial: "SIM", crm: "SIM", automacoes: "NAO" };
    d.negocio.objetivoPrincipal = [OBJETIVO_PRINCIPAL_OPTIONS[0]];
    d.negocio.principaisDores = [PRINCIPAIS_DORES_OPTIONS[0]];
    const result = computeDiagnosisCompletion(d);
    expect(result.state).toBe("concluido");
    expect(result.answeredCount).toBe(11);
  });

  it("outrosCanais e observacoes preenchidos, sem mais nada, NÃO contam pra conclusão", () => {
    const d = empty();
    d.aquisicao.outrosCanais = ["TikTok Ads"];
    d.negocio.observacoes = "Alguma nota.";
    const result = computeDiagnosisCompletion(d);
    expect(result.state).toBe("nao_iniciado");
    expect(result.answeredCount).toBe(0);
  });

  it("array vazio ([]) conta como não respondido, não como preenchido", () => {
    const d = empty();
    d.negocio.objetivoPrincipal = [];
    expect(computeDiagnosisCompletion(d).answeredCount).toBe(0);
  });
});

describe("mergeCommercialDiagnosis", () => {
  it("current null + patch parcial => cria o objeto, resto null", () => {
    const merged = mergeCommercialDiagnosis(null, {
      presencaDigital: { site: "SIM" },
    });
    expect(merged.presencaDigital.site).toBe("SIM");
    expect(merged.presencaDigital.instagram).toBeNull();
    expect(merged.aquisicao.metaAds).toBeNull();
  });

  it("preserva campos já salvos que não vieram no patch (não substitui o grupo inteiro)", () => {
    const current = empty();
    current.presencaDigital.site = "SIM";
    current.presencaDigital.instagram = "NAO";

    const merged = mergeCommercialDiagnosis(current, {
      presencaDigital: { facebook: "SIM" },
    });
    expect(merged.presencaDigital.site).toBe("SIM");
    expect(merged.presencaDigital.instagram).toBe("NAO");
    expect(merged.presencaDigital.facebook).toBe("SIM");
  });

  it("chave ausente no patch nunca é tocada; null explícito limpa só aquele campo", () => {
    const current = empty();
    current.presencaDigital.site = "SIM";
    current.presencaDigital.instagram = "NAO";

    const merged = mergeCommercialDiagnosis(current, {
      presencaDigital: { site: null },
    });
    expect(merged.presencaDigital.site).toBeNull();
    expect(merged.presencaDigital.instagram).toBe("NAO");
  });

  it("grupo inteiro ausente no patch preserva 100% do grupo salvo", () => {
    const current = empty();
    current.atendimento = {
      whatsappComercial: "SIM",
      crm: "NAO",
      automacoes: "SIM",
    };

    const merged = mergeCommercialDiagnosis(current, {
      presencaDigital: { site: "SIM" },
    });
    expect(merged.atendimento).toEqual(current.atendimento);
  });

  it("updatedAt é sempre recalculado no merge, nunca copiado do patch", () => {
    const current = empty();
    const before = Date.now();
    const merged = mergeCommercialDiagnosis(current, {});
    const after = Date.now();
    const ts = new Date(merged.updatedAt).getTime();
    expect(ts).toBeGreaterThanOrEqual(before);
    expect(ts).toBeLessThanOrEqual(after);
  });
});

describe("mergeDigitalPresencePrefill", () => {
  it("preenche somente campos ainda sem avaliação", () => {
    const current = empty();
    current.presencaDigital.instagram = "NAO_SEI";

    const result = mergeDigitalPresencePrefill(current, {
      site: "SIM",
      instagram: "SIM",
      facebook: "NAO",
    });

    expect(result.commercialDiagnosis?.presencaDigital.site).toBe("SIM");
    expect(result.commercialDiagnosis?.presencaDigital.instagram).toBe(
      "NAO_SEI",
    );
    expect(result.commercialDiagnosis?.presencaDigital.facebook).toBe("NAO");
    expect(result.appliedFields).toEqual([
      "presencaDigital.site",
      "presencaDigital.facebook",
    ]);
  });

  it("não altera updatedAt quando não existe campo aplicável", () => {
    const current = empty();
    current.presencaDigital.site = "NAO";

    const result = mergeDigitalPresencePrefill(current, { site: "SIM" });

    expect(result.commercialDiagnosis).toBe(current);
    expect(result.commercialDiagnosis?.updatedAt).toBe(
      "2026-01-01T00:00:00.000Z",
    );
    expect(result.appliedFields).toEqual([]);
  });
});

describe("computeSuggestedPrefill", () => {
  it("mapeia Sim/Não/Talvez pras respostas SIM/NAO/NAO_SEI", () => {
    const s = computeSuggestedPrefill(
      {
        q30_possuiSite: "Sim",
        q31_possuiGMB: "Não",
        q35_usaCRM: "Talvez",
      },
      null,
    );
    expect(s.presencaDigital.site).toBe("SIM");
    expect(s.presencaDigital.googleBusinessProfile).toBe("NAO");
    expect(s.atendimento.crm).toBe("NAO_SEI");
  });

  it("ignora respostas desconhecidas/fora do onboarding allowlisted", () => {
    const s = computeSuggestedPrefill(
      { algumCampoQualquer: "valor", q40_outraCoisa: "Sim" } as never,
      null,
    );
    expect(s.presencaDigital).toEqual({});
    expect(s.aquisicao).toEqual({});
    expect(s.atendimento).toEqual({});
    expect(s.negocio).toEqual({});
  });

  it("instagram/facebook só viram sugestão SIM quando presentes no checkbox — ausência nunca vira NAO", () => {
    const s = computeSuggestedPrefill(
      { q38_canaisAtivos: ["Site", "CRM"] }, // sem Instagram/Facebook na lista
      null,
    );
    expect(s.presencaDigital.instagram).toBeUndefined();
    expect(s.presencaDigital.facebook).toBeUndefined();
  });

  it("instagram/facebook viram SIM quando presentes em q38_canaisAtivos", () => {
    const s = computeSuggestedPrefill(
      { q38_canaisAtivos: ["Instagram", "Facebook"] },
      null,
    );
    expect(s.presencaDigital.instagram).toBe("SIM");
    expect(s.presencaDigital.facebook).toBe("SIM");
  });

  it("automacoes nunca recebe sugestão — sem pergunta equivalente no onboarding (garantido em tempo de compilação: a própria interface não tem essa chave)", () => {
    const s = computeSuggestedPrefill(
      { q38_canaisAtivos: ["Site", "Instagram", "Facebook", "CRM"] },
      null,
    );
    expect(
      (s.atendimento as Record<string, unknown>).automacoes,
    ).toBeUndefined();
  });

  it("valor já salvo em commercialDiagnosis vence — nunca sugere por cima", () => {
    const current = empty();
    current.presencaDigital.site = "NAO_SE_APLICA";
    const s = computeSuggestedPrefill({ q30_possuiSite: "Sim" }, current);
    expect(s.presencaDigital.site).toBeUndefined();
  });

  it("objetivoPrincipal/principaisDores só copiam valores do vocabulário allowlisted", () => {
    const s = computeSuggestedPrefill(
      {
        q17_objetivoProjeto: [
          OBJETIVO_PRINCIPAL_OPTIONS[0],
          "Valor desconhecido",
        ],
        q18_maiorProblema: [PRINCIPAIS_DORES_OPTIONS[1]],
      },
      null,
    );
    expect(s.negocio.objetivoPrincipal).toEqual([
      OBJETIVO_PRINCIPAL_OPTIONS[0],
    ]);
    expect(s.negocio.principaisDores).toEqual([PRINCIPAIS_DORES_OPTIONS[1]]);
  });

  it("nunca copia o objeto answers bruto — só os campos allowlisted específicos", () => {
    const s = computeSuggestedPrefill(
      {
        q30_possuiSite: "Sim",
        q99_perguntaQualquerDoOnboarding: "resposta livre qualquer",
      } as never,
      null,
    );
    expect(JSON.stringify(s)).not.toContain("resposta livre qualquer");
  });
});
