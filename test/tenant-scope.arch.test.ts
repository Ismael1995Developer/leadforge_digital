/**
 * Trava das rotas liberadas a tenant SaaS (Bug-021, I.3; Feature-017, seção
 * 14.12, decisões T3, T6 e T7).
 *
 * 1. A lista versionada `Back_end/infra/rotas-tenant-scoped.txt` é EXATAMENTE
 *    o conjunto de rotas marcadas no código (`@TenantScoped()` em método de
 *    controller Nest; `withTenantScope`/`requireTenantAuth` em rota Next).
 *    Liberar uma rota sem passar pela lista, ou deixar a lista mentir, falha.
 * 2. `@TenantScoped()` só em método. Na classe, falha.
 * 3. As primitivas do escopo só aparecem nos arquivos da infraestrutura: nada
 *    de liberar por um helper intermediário.
 * 4. Nenhum arquivo alcançável a partir de uma rota marcada, além da base
 *    comum auditada abaixo, pode ter um marcador de dado ou efeito da agência:
 *    tenant `leadforge` fixo, `getDefaultTenantId()`, automação n8n, ou estar
 *    nas pastas de IA, n8n, Meta e WhatsApp. Exceção só com o teste que prova
 *    o caminho seguro.
 * 5. A trava não passa em branco: acusa quem deve acusar.
 *
 * Granularidade por ARQUIVO (superestima o alcance de um handler): se um
 * controller misturar handler liberável com handler da agência, divida o
 * controller em vez de abrir exceção.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join, sep } from "node:path";
import { describe, expect, it } from "vitest";
import { alcancaveis } from "./import-graph";

const RAIZ = process.cwd();
const LISTA = "Back_end/infra/rotas-tenant-scoped.txt";
const TESTE = /\.(test|spec)\.(ts|tsx)$/;
const IGNORAR = new Set(["node_modules", ".next", "dist", "coverage"]);

function arquivos(pasta: string, filtro: RegExp): string[] {
  return (readdirSync(join(RAIZ, pasta), { recursive: true }) as string[])
    .filter((f) => !f.split(sep).some((p) => IGNORAR.has(p)))
    .map((f) => join(pasta, f).split(sep).join("/"))
    .filter((f) => filtro.test(f) && !TESTE.test(f))
    .sort();
}

const ler = (f: string) => readFileSync(join(RAIZ, f), "utf8");

/** Sem comentários de bloco e de linha inteira: citar a marca não é usá-la. */
export function semComentarios(texto: string): string {
  return texto.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
}

/** Código do arquivo, sem comentários. */
const codigo = (f: string) => semComentarios(ler(f));

// ---------------------------------------------------------------------------
// Detecção das marcas (funções puras, testadas com texto abaixo)
// ---------------------------------------------------------------------------

const DECORATOR = /@TenantScoped\s*\(\s*\)/g;

/**
 * Métodos marcados com `@TenantScoped()` e marcas aplicadas a classe. Depois
 * do decorator podem vir outros decorators (`@Get()`, `@Post(":id")`…) e,
 * enfim, a declaração: método (`nome(` / `async nome(`) ou `class`.
 */
export function marcasNest(texto: string): {
  metodos: string[];
  emClasse: number;
} {
  const metodos: string[] = [];
  let emClasse = 0;
  for (const m of texto.matchAll(DECORATOR)) {
    let resto = texto.slice(m.index! + m[0].length);
    // Pula decorators seguintes, com ou sem argumentos (um nível de
    // parênteses aninhados basta para `@Get(":id")`, `@UseGuards(X())`).
    for (;;) {
      const outro = /^\s*@\w+(\s*\((?:[^()]|\([^()]*\))*\))?/.exec(resto);
      if (!outro) break;
      resto = resto.slice(outro[0].length);
    }
    if (/^\s*(export\s+)?(abstract\s+)?class\b/.test(resto)) {
      emClasse += 1;
      continue;
    }
    const metodo =
      /^\s*(?:public\s+|private\s+|protected\s+)?(?:async\s+)?(\w+)\s*[(<]/.exec(
        resto,
      );
    if (metodo) metodos.push(metodo[1]);
    else emClasse += 1; // não achou método: trata como uso indevido
  }
  return { metodos, emClasse };
}

const PRIMITIVA_NEXT = /\b(withTenantScope|requireTenantAuth)\s*\(/;

/** Linhas válidas da lista versionada. */
function lista(): string[] {
  return ler(LISTA)
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("#"))
    .sort();
}

function rotasMarcadas(): string[] {
  const nest = arquivos("Back_end/src", /\.controller\.ts$/).flatMap((f) =>
    marcasNest(codigo(f)).metodos.map((m) => `${f}#${m}`),
  );
  const next = arquivos("Front_End/src/app", /\/route\.ts$/).filter((f) =>
    PRIMITIVA_NEXT.test(codigo(f)),
  );
  return [...nest, ...next].sort();
}

/** Arquivo de entrada de uma linha da lista (sem o `#método`). */
const entrada = (linha: string) => linha.split("#")[0];

// ---------------------------------------------------------------------------
// Marcadores de dado ou efeito colateral da agência
// ---------------------------------------------------------------------------

const PASTAS_AGENCIA =
  /^Back_end\/src\/lib\/(ai|bio-ai|automacoes|n8n|tracking|whatsapp|channels)\//;

export function marcadores(arquivo: string, texto: string): string[] {
  const achados: string[] = [];
  if (/(TENANT_ID|tenantId)\s*[:=]\s*["']leadforge["']/.test(texto)) {
    achados.push("tenant leadforge fixo");
  }
  if (/\bgetDefaultTenantId\s*\(/.test(texto)) {
    achados.push("getDefaultTenantId()");
  }
  if (/\btriggerAutomationsByType\b/.test(texto)) {
    achados.push("automação n8n da agência");
  }
  if (PASTAS_AGENCIA.test(arquivo)) {
    achados.push("IA, n8n, Meta ou WhatsApp da agência");
  }
  return achados;
}

/**
 * Base comum: autenticação, tenant, espaço, escopo e `handleApiError`. Toda
 * rota a alcança, então ela é auditada AQUI, uma vez, e descontada da
 * análise por rota. Um marcador novo na base reprova o teste "base auditada".
 */
const RAIZES_BASE = [
  "Back_end/src/lib/auth-guard.ts",
  "Back_end/src/platform/auth.guard.ts",
  "Back_end/src/lib/tenant/context.ts",
  "Back_end/src/lib/tenant/scope-store.ts",
  "Back_end/src/lib/spaces/server.ts",
  "Back_end/src/lib/api.ts",
];

const BASE_AUDITADA: Record<string, string> = {
  "Back_end/src/lib/tenant/default.ts":
    "define getDefaultTenantId; na rota liberada o tenant vem do escopo (T2)",
  "Back_end/src/lib/tenant/context.ts":
    "fallback da agência; com escopo, getCurrentTenantId devolve antes dele (teste da Sonda)",
  "Back_end/src/lib/tenant/actor-tenancy.ts":
    "o classificador compara com o tenant da agência; só lê",
  "Front_End/src/auth.ts":
    "tenantId do JWT é claim, nunca autoridade (T2; teste com cookie forjado)",
  "Back_end/src/lib/auth/social/flow.ts":
    "076.4: compara com o tenant da agência para RECUSAR o login social e monta o tenant da sessão pela regra do auth.ts (auth.social.integration.test.ts)",
  "Back_end/src/lib/monitoramento/access-tenant.ts":
    "076.8: tenant do monitor de acessos para falha de conta conhecida; o tenant padrão só para conta antiga sem vínculo e sem cadastro SaaS (a regra do login), nunca para cadastro SaaS sem escritório (auth.social.integration.test.ts)",
  "Back_end/src/lib/observability/critical-alert.ts":
    "alerta de erro da plataforma para o operador (a agência), não dado de negócio",
  "Back_end/src/lib/notificacoes/repository.ts":
    "grava o alerta da plataforma no tenant do operador",
};

/**
 * Exceções por rota: arquivo alcançado → teste que prova que o caminho a
 * partir de uma rota liberada é seguro. Começa vazia (I.3).
 */
const EXCECOES: Record<string, string> = {
  // 019.6: o dono dos anúncios é a agência por definição (comunicado aos
  // clientes). O cliente nunca lê nem escreve o dono: só recebe o que o
  // servidor seleciona para a organização da sessão.
  "Back_end/src/lib/saas-announcements/owner.ts":
    "Back_end/src/lib/saas-announcements/announcements.integration.test.ts",
};

const memoBase = new Set<string>();
function base(): Set<string> {
  if (memoBase.size === 0) {
    for (const r of RAIZES_BASE)
      for (const f of alcancaveis(r)) memoBase.add(f);
  }
  return memoBase;
}

/** "arquivo [marcador, …]" para o que `raiz` alcança além da base. */
function violacoesAPartirDe(raiz: string): string[] {
  const b = base();
  const saida: string[] = [];
  for (const f of alcancaveis(raiz)) {
    if (b.has(f) || TESTE.test(f) || f in EXCECOES) continue;
    const m = marcadores(f, ler(f));
    if (m.length) saida.push(`${f} [${m.join(", ")}]`);
  }
  return saida.sort();
}

// ---------------------------------------------------------------------------

describe("rotas liberadas a tenant SaaS (Bug-021, I.3)", () => {
  it("a lista versionada é exatamente o que o código marca", () => {
    expect(rotasMarcadas()).toEqual(lista());
  });

  // Snapshot do opt-in (Feature-017, 017.3): cada rota liberada a tenant SaaS
  // entra aqui de propósito, na mesma revisão que a marca no código. Lista
  // vazia na I.3; cresce por etapa.
  it("as rotas liberadas são exatamente as aprovadas", () => {
    expect([...lista()].sort()).toEqual(
      [
        // 017.3b — contatos do CRM
        "Back_end/src/crm/crm-contatos.controller.ts#apagar",
        "Back_end/src/crm/crm-contatos.controller.ts#atualizar",
        "Back_end/src/crm/crm-contatos.controller.ts#criar",
        "Back_end/src/crm/crm-contatos.controller.ts#ler",
        "Back_end/src/crm/crm-contatos.controller.ts#listar",
        // 017.6 — conta do cliente SaaS
        "Front_End/src/app/api/flow/conta/route.ts",
        // 019.6 — anúncios do SaaS (ler o selecionado e dispensar o próprio)
        "Front_End/src/app/api/flow/anuncios/route.ts",
        "Front_End/src/app/api/flow/anuncios/[id]/dispensar/route.ts",
        // 021 — relacionamento com o cliente SaaS
        "Back_end/src/equipe/equipe.controller.ts#convites",
        "Back_end/src/equipe/equipe.controller.ts#convidar",
        "Back_end/src/equipe/equipe.controller.ts#revogarConvite",
        "Front_End/src/app/api/flow/ajuda/route.ts",
        "Front_End/src/app/api/flow/onboarding/route.ts",
        "Front_End/src/app/api/flow/nps/route.ts",
        "Front_End/src/app/api/flow/ideias/route.ts",
        "Front_End/src/app/api/flow/ideias/[id]/voto/route.ts",
        "Front_End/src/app/api/flow/indicacao/route.ts",
        "Front_End/src/app/api/flow/notificacoes/[id]/route.ts",
        "Front_End/src/app/api/flow/notificacoes/contagem/route.ts",
        "Front_End/src/app/api/flow/notificacoes/ler-todas/route.ts",
        "Front_End/src/app/api/flow/notificacoes/preferencias/route.ts",
        "Front_End/src/app/api/flow/notificacoes/route.ts",
        "Front_End/src/app/api/flow/chat/route.ts",
        // 019.8 — chamados do cliente SaaS (pedido da própria organização)
        // 020.5 — central de novidades (ler e marcar a própria leitura)
        "Front_End/src/app/api/flow/novidades/route.ts",
        "Front_End/src/app/api/flow/novidades/lidas/route.ts",
        "Front_End/src/app/api/flow/chamados/route.ts",
        "Front_End/src/app/api/flow/chamados/[id]/route.ts",
        // 017.4b — arquivos pelo núcleo
        "Back_end/src/arquivos/arquivos-itens.controller.ts#listar",
        "Back_end/src/arquivos/arquivos-itens.controller.ts#enviar",
        "Back_end/src/arquivos/arquivos-itens.controller.ts#baixar",
        "Back_end/src/arquivos/arquivos-itens.controller.ts#apagar",
        // 017.4a — tarefas pelo núcleo
        "Back_end/src/tarefas/tarefas-itens.controller.ts#quadro",
        "Back_end/src/tarefas/tarefas-itens.controller.ts#criar",
        "Back_end/src/tarefas/tarefas-itens.controller.ts#ler",
        "Back_end/src/tarefas/tarefas-itens.controller.ts#atualizar",
        "Back_end/src/tarefas/tarefas-itens.controller.ts#mover",
        "Back_end/src/tarefas/tarefas-itens.controller.ts#apagar",
        // 017.3d — equipe
        "Back_end/src/equipe/equipe.controller.ts#listar",
        "Back_end/src/equipe/equipe.controller.ts#membros",
        "Back_end/src/equipe/equipe.controller.ts#criarMembro",
        "Back_end/src/equipe/equipe.controller.ts#situacao",
        // 017.3c-2 — negócios pelo núcleo
        "Back_end/src/crm/crm-negocios.controller.ts#quadro",
        "Back_end/src/crm/crm-negocios.controller.ts#opcoes",
        "Back_end/src/crm/crm-negocios.controller.ts#criar",
        "Back_end/src/crm/crm-negocios.controller.ts#ler",
        "Back_end/src/crm/crm-negocios.controller.ts#atualizar",
        "Back_end/src/crm/crm-negocios.controller.ts#mover",
        "Back_end/src/crm/crm-negocios.controller.ts#apagar",
        "Back_end/src/crm/crm-negocios.controller.ts#historico",
        // 017.3c-1 — funis e etapas
        "Back_end/src/crm/crm-pipelines.controller.ts#listar",
        "Back_end/src/crm/crm-pipelines.controller.ts#criar",
        "Back_end/src/crm/crm-pipelines.controller.ts#reordenarEtapas",
        "Back_end/src/crm/crm-pipelines.controller.ts#criarEtapa",
        "Back_end/src/crm/crm-pipelines.controller.ts#ler",
        "Back_end/src/crm/crm-pipelines.controller.ts#atualizar",
        "Back_end/src/crm/crm-pipelines.controller.ts#atualizarEtapa",
        "Back_end/src/crm/crm-pipelines.controller.ts#apagarEtapa",
      ].sort(),
    );
  });

  it("@TenantScoped() nunca em classe", () => {
    const emClasse = arquivos("Back_end/src", /\.ts$/)
      .filter((f) => marcasNest(codigo(f)).emClasse > 0)
      .sort();
    expect(emClasse).toEqual([]);
  });

  it("as primitivas do escopo só aparecem na infraestrutura e nas rotas da lista", () => {
    const infra = new Set([
      "Back_end/src/lib/auth-guard.ts",
      "Back_end/src/platform/auth.guard.ts",
      "Back_end/src/lib/tenant/scope-store.ts",
      "Back_end/src/lib/tenant/context.ts",
      "Back_end/src/lib/spaces/server.ts",
      // Feature-017.3a: LEEM o escopo para RESTRINGIR, nunca para liberar.
      // Cota do plano (`withQuota`) e trava B3 (automação da agência não
      // dispara sob escopo SaaS). Provados em
      // `Back_end/src/lib/saas-quota/with-quota.integration.test.ts`.
      "Back_end/src/lib/saas-quota/with-quota.ts",
      "Back_end/src/lib/automacoes/repository.ts",
    ]);
    const daLista = new Set(lista().map(entrada));
    const usam = [
      ...arquivos("Back_end/src", /\.tsx?$/),
      ...arquivos("Front_End/src", /\.tsx?$/),
    ].filter(
      (f) =>
        !infra.has(f) &&
        !daLista.has(f) &&
        /\b(withTenantScope|requireTenantAuth|markTenantScope|runInTenantScope|tenantScopeFor|activeTenantScope)\b|@TenantScoped\b/.test(
          codigo(f),
        ),
    );
    expect(usam).toEqual([]);
  });

  it("base comum auditada: marcadores iguais à lista justificada", () => {
    const comMarcador = [...base()]
      .filter((f) => !TESTE.test(f) && marcadores(f, ler(f)).length > 0)
      .sort();
    expect(comMarcador).toEqual(Object.keys(BASE_AUDITADA).sort());
  });

  it("nenhuma rota liberada alcança dado ou efeito da agência além da base", () => {
    const violacoes = lista().flatMap((l) =>
      violacoesAPartirDe(entrada(l)).map((v) => `${l} → ${v}`),
    );
    expect(violacoes).toEqual([]);
  });

  it("toda exceção ainda é necessária e cita o teste que a justifica", () => {
    const alcancados = new Set(
      lista().flatMap((l) => [...alcancaveis(entrada(l))]),
    );
    for (const [arquivo, teste] of Object.entries(EXCECOES)) {
      expect(alcancados.has(arquivo), `${arquivo}: exceção órfã`).toBe(true);
      expect(teste.trim().length, `${arquivo}: sem teste`).toBeGreaterThan(0);
    }
  });
});

describe("a trava não passa em branco", () => {
  it("acusa o CRM e as automações (achado 10)", () => {
    const crm = violacoesAPartirDe("Back_end/src/lib/crm/repository.ts");
    expect(crm.some((v) => v.includes("automação n8n da agência"))).toBe(true);
    expect(
      violacoesAPartirDe("Back_end/src/lib/automacoes/repository.ts").some(
        (v) => v.includes("tenant leadforge fixo"),
      ),
    ).toBe(true);
  });

  it("não acusa módulo limpo", () => {
    expect(violacoesAPartirDe("Back_end/src/lib/spaces/config.ts")).toEqual([]);
  });

  it("a base enxerga o código de autenticação", () => {
    expect(base().has("Front_End/src/auth.ts")).toBe(true);
    expect(base().has("Back_end/src/lib/tenant/actor-tenancy.ts")).toBe(true);
  });

  it("reconhece a marca em método e em classe", () => {
    const metodo = `
      @TenantScoped()
      @Get(":id")
      async detalhe(@Param("id") id: string) {}
      @TenantScoped() @Post() criar() {}`;
    expect(marcasNest(metodo)).toEqual({
      metodos: ["detalhe", "criar"],
      emClasse: 0,
    });
    const classe = `
      @TenantScoped()
      @Controller("api/x")
      export class X {}`;
    expect(marcasNest(classe)).toEqual({ metodos: [], emClasse: 1 });
  });

  it("reconhece os marcadores", () => {
    expect(marcadores("a.ts", 'const TENANT_ID = "leadforge";')).toEqual([
      "tenant leadforge fixo",
    ]);
    expect(marcadores("a.ts", "getDefaultTenantId ()")).toEqual([
      "getDefaultTenantId()",
    ]);
    expect(
      marcadores("Back_end/src/lib/whatsapp/x.ts", "export const a = 1;"),
    ).toEqual(["IA, n8n, Meta ou WhatsApp da agência"]);
    expect(marcadores("a.ts", "tenantId: scope.tenantId")).toEqual([]);
  });
});
