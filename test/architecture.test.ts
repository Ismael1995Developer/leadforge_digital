/**
 * Fronteiras entre as áreas (docs/arquitetura-pastas.md).
 *
 *   Back_end  ──►  nunca importa interface (@frontend, @website, React, next/*)
 *   Front_End ──►  fala com o backend por contrato e HTTP, não por banco
 *   WebSite   ──►  idem, e não depende do Front_End
 *
 * O que o código ainda viola está nas listas `PENDENTES_*`. Elas só podem
 * ENCOLHER: arquivo novo violando falha, e arquivo corrigido que continuou na
 * lista também falha (remova-o — é o progresso da migração para NestJS/Astro).
 */
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { describe, expect, it } from "vitest";
import { SOURCE_ROOTS } from "./source-roots";

const RAIZ = process.cwd();
const IGNORAR = new Set(["node_modules", ".next", "dist", "coverage"]);
const CODIGO = /\.(ts|tsx|mts)$/;
const TESTE = /\.(test|spec)\.(ts|tsx)$/;

// Mesma forma de import que o codemod da etapa 3 reconhece: estático,
// dinâmico, require e mocks do Vitest.
const IMPORT =
  /(\bfrom\s*|\bimport\s*\(\s*|\bimport\s+|\brequire\s*\(\s*|\bvi\.(?:mock|doMock|importActual)(?:<[^>]*>)?\s*\(\s*)(["'`])([^"'`\n]+)\2/g;

function arquivos(pasta: string): string[] {
  const dir = join(RAIZ, pasta);
  return (readdirSync(dir, { recursive: true }) as string[])
    .filter((f) => CODIGO.test(f) && !f.split(sep).some((p) => IGNORAR.has(p)))
    .map((f) => join(pasta, f).split(sep).join("/"));
}

function importsDe(arquivo: string): string[] {
  const texto = readFileSync(join(RAIZ, arquivo), "utf8");
  return [...texto.matchAll(IMPORT)].map((m) => m[3]);
}

/** Arquivos (sem teste, salvo `incluirTestes`) que têm algum import que casa. */
function violadores(
  pastas: string[],
  casa: (spec: string) => boolean,
  incluirTestes = false,
): string[] {
  return pastas
    .flatMap(arquivos)
    .filter((f) => incluirTestes || !TESTE.test(f))
    .filter((f) => importsDe(f).some(casa))
    .sort();
}

function expectSemNovos(achados: string[], pendentes: readonly string[]) {
  const novos = achados.filter((f) => !pendentes.includes(f));
  const resolvidos = pendentes.filter((f) => !achados.includes(f));
  expect(novos, "violação NOVA — corrija o import, não a lista").toEqual([]);
  expect(
    resolvidos,
    "já corrigido — remova da lista PENDENTES (a lista só encolhe)",
  ).toEqual([]);
}

/*
 * "Contrato" do backend = módulo PURO: nenhum import de VALOR, direto ou
 * transitivo, alcança banco, sessão, e-mail ou APIs de Node. A interface pode
 * importar qualquer módulo puro de @backend/lib (tipos, Zod, status,
 * formatação, spaces/config); não há pasta nem pacote de contratos — a regra é
 * o comportamento, verificado aqui. `import type` não conta: some no build.
 */
const BACKEND = "Back_end/src";
const IMPURO_DIRETO =
  /^(next\/headers|next-auth(\/.*)?|nodemailer|server-only|@\/auth|(node:)?(fs|path|crypto|child_process|os|stream|zlib|net|tls|http|https|dns|worker_threads|async_hooks)(\/.*)?)$/;
const ARQUIVO_PRISMA = `${BACKEND}/lib/prisma.ts`;

// Imports de valor: ignora `import type`, `export type` e chaves só com `type`.
const IMPORT_VALOR =
  /\b(import|export)\s+(type\s+)?(?:([\w*{}\s,$]+?)\s+from\s+)?["']([^"']+)["']|\bimport\s*\(\s*["']([^"']+)["']\s*\)/g;

function importsDeValor(arquivo: string): string[] {
  const texto = readFileSync(join(RAIZ, arquivo), "utf8");
  const specs: string[] = [];
  for (const m of texto.matchAll(IMPORT_VALOR)) {
    if (m[5]) {
      specs.push(m[5]);
      continue;
    }
    if (m[2]) continue; // import type / export type
    const nomes = m[3]?.trim();
    if (nomes?.startsWith("{")) {
      const itens = nomes
        .replace(/[{}]/g, "")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      if (itens.length > 0 && itens.every((s) => s.startsWith("type "))) {
        continue;
      }
    }
    specs.push(m[4]);
  }
  return specs;
}

function resolverBackend(spec: string, de: string): string | null {
  let base: string;
  if (spec.startsWith("@backend/")) base = `${BACKEND}/${spec.slice(9)}`;
  else if (spec.startsWith(".") && de.startsWith(`${BACKEND}/`)) {
    base = join(de, "..", spec).split(sep).join("/");
  } else return null;
  for (const c of [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`]) {
    try {
      if (readdirSync(join(RAIZ, c, "..")).includes(c.split("/").pop()!)) {
        if (CODIGO.test(c)) return c;
      }
    } catch {
      /* pasta inexistente: tenta o próximo */
    }
  }
  return null;
}

/** Motivo da impureza ("arquivo -> dependência"), ou null se o módulo é puro. */
const memoImpureza = new Map<string, string | null>();
function impureza(
  arquivo: string,
  visitando = new Set<string>(),
): string | null {
  if (memoImpureza.has(arquivo)) return memoImpureza.get(arquivo)!;
  if (arquivo === ARQUIVO_PRISMA) return "lib/prisma";
  if (visitando.has(arquivo)) return null;
  visitando.add(arquivo);
  let motivo: string | null = null;
  for (const spec of importsDeValor(arquivo)) {
    if (IMPURO_DIRETO.test(spec)) {
      motivo = `${arquivo} -> ${spec}`;
      break;
    }
    const alvo = resolverBackend(spec, arquivo);
    if (!alvo) continue;
    const sub = impureza(alvo, visitando);
    if (sub) {
      motivo = sub;
      break;
    }
  }
  memoImpureza.set(arquivo, motivo);
  return motivo;
}

// Componentes de interface. Front_End/src/app (páginas e rotas de API, que
// ainda são backend até a migração para o NestJS) e auth/middleware têm
// regra própria abaixo.
const FRONT_E_SITE = [
  "Front_End/src/components",
  "Front_End/src/hooks",
  "WebSite/src",
];

describe("Back_end não conhece interface", () => {
  // `@/` é o alias do Front_End: o mesmo ponto cego de @frontend. Pendências:
  // a sessão do NextAuth (sai quando o login for para o backend) e utilitários
  // puros que ainda moram em Front_End/src/utils.
  const PENDENTES_ALIAS_FRONT: string[] = [
    "Back_end/src/lib/auth/request-principal.ts",
    "Back_end/src/lib/clientes/blocking.ts",
    "Back_end/src/lib/clientes/identity.ts",
    "Back_end/src/lib/clientes/qualification.ts",
    "Back_end/src/lib/clientes/validation.ts",
    "Back_end/src/lib/crm/contacts/identity.ts",
    "Back_end/src/lib/crm/repository.ts",
    "Back_end/src/lib/prospect/scrape/validation.ts",
    "Back_end/src/lib/provaSocial/validation.ts",
    "Back_end/src/lib/sitePackages/validation.ts",
  ];
  it("não importa o Front_End pelo alias @/ (lista só encolhe)", () => {
    expectSemNovos(
      violadores(["Back_end/src"], (s) => s.startsWith("@/")),
      PENDENTES_ALIAS_FRONT,
    );
  });

  it("não importa @frontend nem @website (testes incluídos)", () => {
    expect(
      violadores(
        ["Back_end/src"],
        (s) => /^@(frontend|website)\//.test(s),
        true,
      ),
    ).toEqual([]);
  });

  // Componente React dentro do backend é interface no lugar errado. O
  // `timer-context` aguarda o `wt-cronometro-space`, que ainda tem
  // alterações sem commit nele (mover agora criaria mais um conflito).
  const PENDENTES_REACT = ["Back_end/src/lib/tarefas/timer-context.tsx"];
  it("não importa React nem componentes do next (lista só encolhe)", () => {
    const ui =
      /^(react|react-dom|next\/(script|link|image|navigation|font)(\/.*)?)$/;
    expectSemNovos(
      violadores(["Back_end/src"], (s) => ui.test(s)),
      PENDENTES_REACT,
    );
  });

  // Acoplamento de runtime com o Next: some na Fase 3 (RequestContext e
  // resposta HTTP neutra), quando o domínio passa a servir também o NestJS.
  const PENDENTES_NEXT_RUNTIME = [
    "Back_end/src/lib/api.ts",
    // ponto ÚNICO de sessão/header/cookie do runtime (ver request-context.ts)
    "Back_end/src/lib/auth/request-context.ts",
    "Back_end/src/lib/machine-auth.ts",
    "Back_end/src/lib/security/n8n-auth.ts",
    "Back_end/src/lib/security/prospect-worker-auth.ts",
    "Back_end/src/lib/seo.ts",
    "Back_end/src/lib/site.ts",
    "Back_end/src/lib/spaces/actions.ts",
    "Back_end/src/lib/telegram/webhook.ts",
    "Back_end/src/lib/tracking/cookieConsent.ts",
    "Back_end/src/lib/tracking/metaCapi.ts",
    "Back_end/src/lib/whatsapp/guard.ts",
  ];
  it("só os pontos já mapeados importam next/server, next/headers ou next (lista só encolhe)", () => {
    const runtime = /^next(\/(server|headers|cache))?$/;
    expectSemNovos(
      violadores(["Back_end/src"], (s) => runtime.test(s)),
      PENDENTES_NEXT_RUNTIME,
    );
  });

  it("a regra de negócio não depende do framework do backend (@nestjs)", () => {
    expect(
      violadores(["Back_end/src/lib"], (s) => s.startsWith("@nestjs/"), true),
    ).toEqual([]);
  });
});

describe("Front_End e WebSite falam com o backend por contrato, não por banco", () => {
  // Módulos que tocam banco, sessão ou envio: o que a interface não deveria
  // importar. Código puro (tipos, formatação, spaces/config) é permitido.
  const servidor = (s: string) =>
    /^@backend\/lib\//.test(s) &&
    (/repository/.test(s) ||
      /\/(prisma|server|auth-guard|sender)$/.test(s) ||
      /\/(authz|ownership)$/.test(s));

  // Segue o fechamento de imports de VALOR (não o nome do arquivo: `import
  // type` de um repository é permitido, e um módulo de "formatação" que puxa
  // lib/prisma por baixo conta). Cada entrada é "componente => módulo".
  // `spaces/actions` é Server Action (`"use server"`): chamada remota legítima
  // no Next hoje, vira endpoint HTTP na migração para o NestJS.
  const PENDENTES_IMPUROS: string[] = [
    "Front_End/src/components/panel/SpaceSwitcher.tsx => @backend/lib/spaces/actions",
    "Front_End/src/components/panel/notificacoes/NotificationBell.tsx => @backend/lib/spaces/actions",
    "WebSite/src/components/plataforma/CrmWhatsappIaBody.tsx => @backend/lib/provaSocial/repository",
    "WebSite/src/components/plataforma/CrmWhatsappIaBody.tsx => @backend/lib/sitePackages/repository",
    "WebSite/src/components/plataforma/ProvaSocial.tsx => @backend/lib/clientLogos/repository",
    "WebSite/src/components/plataforma/ProvaSocial.tsx => @backend/lib/provaSocial/repository",
  ];
  it("componentes só importam do backend módulos puros — o contrato (lista só encolhe)", () => {
    const achados = FRONT_E_SITE.flatMap(arquivos)
      .filter((f) => !TESTE.test(f))
      .flatMap((f) =>
        importsDeValor(f)
          .filter((s) => s.startsWith("@backend/"))
          .filter((s) => {
            const alvo = resolverBackend(s, f);
            return alvo !== null && impureza(alvo) !== null;
          })
          .map((s) => `${f} => ${s}`),
      )
      .sort();
    expectSemNovos(achados, PENDENTES_IMPUROS);
  });

  it("a análise de pureza enxerga banco e sessão (não é vacuamente verdadeira)", () => {
    expect(impureza(ARQUIVO_PRISMA)).not.toBeNull();
    expect(impureza(`${BACKEND}/lib/auth/request-principal.ts`)).not.toBeNull();
    // e reconhece um contrato puro de verdade
    expect(impureza(`${BACKEND}/lib/shared/date-presets.ts`)).toBeNull();
  });

  const PENDENTES_PAGINAS: string[] = [
    "Front_End/src/app/(panel)/dashboard/acessos/page.tsx",
    "Front_End/src/app/(panel)/dashboard/arquivos/page.tsx",
    "Front_End/src/app/(panel)/dashboard/automacoes/page.tsx",
    "Front_End/src/app/(panel)/dashboard/campanhas/page.tsx",
    "Front_End/src/app/(panel)/dashboard/clientes/[id]/page.tsx",
    "Front_End/src/app/(panel)/dashboard/clientes/page.tsx",
    "Front_End/src/app/(panel)/dashboard/comercial/page.tsx",
    "Front_End/src/app/(panel)/dashboard/configuracoes/observabilidade/page.tsx",
    "Front_End/src/app/(panel)/dashboard/configuracoes/page.tsx",
    "Front_End/src/app/(panel)/dashboard/conta/page.tsx",
    "Front_End/src/app/(panel)/dashboard/contratos/[id]/page.tsx",
    "Front_End/src/app/(panel)/dashboard/crm/page.tsx",
    "Front_End/src/app/(panel)/dashboard/ferramentas/page.tsx",
    "Front_End/src/app/(panel)/dashboard/financeiro/fechamentos/[id]/relatorio/page.tsx",
    "Front_End/src/app/(panel)/dashboard/financeiro/page.tsx",
    "Front_End/src/app/(panel)/dashboard/foco/page.tsx",
    "Front_End/src/app/(panel)/dashboard/jornada/page.tsx",
    "Front_End/src/app/(panel)/dashboard/marca/page.tsx",
    "Front_End/src/app/(panel)/dashboard/page.tsx",
    "Front_End/src/app/(panel)/dashboard/planejamento/page.tsx",
    "Front_End/src/app/(panel)/dashboard/planejamentos/[id]/page.tsx",
    "Front_End/src/app/(panel)/dashboard/planejamentos/page.tsx",
    "Front_End/src/app/(panel)/dashboard/propostas/[id]/page.tsx",
    "Front_End/src/app/(panel)/dashboard/propostas/page.tsx",
    "Front_End/src/app/(panel)/dashboard/prospeccao/google-maps/page.tsx",
    "Front_End/src/app/(panel)/dashboard/relatorios/page.tsx",
    "Front_End/src/app/(panel)/dashboard/reunioes/page.tsx",
    "Front_End/src/app/(panel)/dashboard/tarefas/page.tsx",
    "Front_End/src/app/(panel)/dashboard/templates/page.tsx",
    "Front_End/src/app/(panel)/dashboard/tickets/[id]/relatorio/page.tsx",
    "Front_End/src/app/(panel)/dashboard/tickets/page.tsx",
    "Front_End/src/app/(panel)/dashboard/usuarios/page.tsx",
    "Front_End/src/app/(panel)/layout.tsx",
    "Front_End/src/app/abrir-chamado/[space]/page.tsx",
    "Front_End/src/app/chamados/avaliacao/page.tsx",
    "Front_End/src/app/chamados/encerramento/page.tsx",
    "Front_End/src/app/contrato/[token]/page.tsx",
    "Front_End/src/app/ferramentas/bio-instagram/resultado/[token]/page.tsx",
    "Front_End/src/app/page.tsx",
    "Front_End/src/app/produtos/[slug]/page.tsx",
    "Front_End/src/app/proposta/[token]/page.tsx",
  ];
  it("páginas do Next importam repository direto só onde já estava mapeado (lista só encolhe)", () => {
    const paginas = arquivos("Front_End/src/app").filter(
      (f) => !f.startsWith("Front_End/src/app/api/"),
    );
    const achados = paginas
      .filter((f) => !TESTE.test(f))
      .filter((f) => importsDe(f).some(servidor))
      .sort();
    expectSemNovos(achados, PENDENTES_PAGINAS);
  });
});

describe("WebSite não depende do Front_End", () => {
  // O `ui` do painel é usado pelo site. A cópia dos componentes necessários
  // para o WebSite acontece na fase do Astro (decisão registrada no plano) e
  // zera esta lista.
  const PENDENTES_SITE_FRONT: string[] = [
    "WebSite/src/components/ferramentas/BioGeneratorForm.tsx",
    "WebSite/src/components/plataforma/CrmWhatsappIaBody.tsx",
    "WebSite/src/components/plataforma/VideoDemo.tsx",
    "WebSite/src/components/public/contratos/ContractSignature.tsx",
    "WebSite/src/components/public/propostas/ProposalResponse.tsx",
    "WebSite/src/components/sections/BeyondWebsiteSection.tsx",
    "WebSite/src/components/sections/BioGeneratorSection.tsx",
    "WebSite/src/components/sections/Contact.tsx",
    "WebSite/src/components/sections/DesenvolvimentoSection.tsx",
    "WebSite/src/components/sections/FAQ.tsx",
    "WebSite/src/components/sections/HeroSection.tsx",
    "WebSite/src/components/sections/MarketingSection.tsx",
    "WebSite/src/components/sections/Pacotes.tsx",
    "WebSite/src/components/sections/ProcessSection.tsx",
    "WebSite/src/components/sections/ProdutosHome.tsx",
    "WebSite/src/components/sections/Projects.tsx",
    "WebSite/src/components/sections/Publico.tsx",
    "WebSite/src/components/sections/ServicosSection.tsx",
    "WebSite/src/components/sections/WhatsAppIaSection.tsx",
    "WebSite/src/components/shared/AppProviders.tsx",
    "WebSite/src/components/shared/ProjecaoTrafego.tsx",
    "WebSite/src/components/templates/AtendimentoRegionalTemplate.tsx",
    "WebSite/src/components/templates/CityServiceTemplate.tsx",
    "WebSite/src/components/templates/ServiceSalesTemplate.tsx",
    "WebSite/src/components/templates/ServicoLocalTemplate.tsx",
    "WebSite/src/features/cookies/components/CookieBanner.tsx",
    "WebSite/src/features/cookies/components/CookiePreferences.tsx",
  ];
  it("não importa @frontend (lista só encolhe)", () => {
    expectSemNovos(
      violadores(["WebSite/src"], (s) => /^@frontend\//.test(s)),
      PENDENTES_SITE_FRONT,
    );
  });

  const PENDENTES_FRONT_SITE: string[] = [
    "Front_End/src/components/panel/clientes/calendario/planejamento/PlanejamentoButtons.tsx",
    "Front_End/src/components/panel/crm/CRMBoard.tsx",
    "Front_End/src/components/panel/propostas/ProposalPreview.tsx",
  ];
  // Só os componentes e hooks do painel: `Front_End/src/app` ainda hospeda as
  // páginas do site (até a fase do Astro), que importam o WebSite por natureza.
  it("componentes do painel não importam @website (lista só encolhe)", () => {
    expectSemNovos(
      violadores(["Front_End/src/components", "Front_End/src/hooks"], (s) =>
        /^@website\//.test(s),
      ),
      PENDENTES_FRONT_SITE,
    );
  });
});

describe("a varredura enxerga o código", () => {
  it("todas as raízes de código têm arquivos (a trava não passa em branco)", () => {
    for (const raiz of SOURCE_ROOTS) {
      expect(arquivos(raiz).length, raiz).toBeGreaterThan(10);
    }
    // `relative` só para o caso de a raiz do processo mudar: o teste precisa
    // rodar da raiz do repositório.
    expect(relative(RAIZ, join(RAIZ, "Back_end/src/lib"))).toBe(
      join("Back_end", "src", "lib"),
    );
  });
});
