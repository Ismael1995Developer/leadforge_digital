/**
 * Matriz de permissões das rotas administrativas — guarda de arquitetura.
 *
 * Fase 11: a borda HTTP dos prefixos Nest está nos controllers
 * (Back_end/src/<dominio>/<nome>.controller.ts). Rotas que ainda existem só no
 * Next (ex.: configuracoes, usuarios, relatorios/tickets) continuam lidas em
 * Front_End/src/app/api/painel/.../route.ts.
 *
 * Controllers Nest agregam vários caminhos no mesmo arquivo: a matriz confere
 * o guard do handler do caminho (não o arquivo inteiro), para não misturar
 * templates (dono) com listagem operacional.
 *
 * As três categorias:
 *
 * A. CONFIGURAÇÃO — exclusiva do dono da conta (ou Master).
 * B. OPERAÇÃO DIÁRIA — segue no requireAdmin de sempre.
 * C. COMPARTILHADA — LEITURA operacional, ESCRITA de configuração.
 */

import { existsSync, readFileSync } from "fs";
import { describe, expect, it } from "vitest";

const nextBase = "Front_End/src/app/api/painel";

/** Rota do painel → fonte Nest (arquivo) ou Next (relativo a nextBase). */
const FONTES: Record<string, { nest?: string; next?: string }> = {
  "configuracoes/empresa": { next: "configuracoes/empresa" },
  "configuracoes/n8n": { next: "configuracoes/n8n" },
  "configuracoes/lembretes-editorial": {
    next: "configuracoes/lembretes-editorial",
  },
  "configuracoes/datas-comemorativas": {
    next: "configuracoes/datas-comemorativas",
  },
  "precifica/settings": {
    nest: "Back_end/src/precifica/precifica.controller.ts",
  },
  "precifica/sla": { nest: "Back_end/src/precifica/precifica.controller.ts" },
  "precifica/custo-hora": {
    nest: "Back_end/src/precifica/precifica.controller.ts",
  },
  "planejamentos/templates": {
    nest: "Back_end/src/planejamentos/planejamentos.controller.ts",
  },
  "crm/metas": { nest: "Back_end/src/crm/crm-comercial.controller.ts" },
  papeis: { nest: "Back_end/src/papeis/papeis.controller.ts" },
  "modelos-contrato": {
    nest: "Back_end/src/modelos-contrato/modelos-contrato.controller.ts",
  },
  "contratos/clausulas": {
    nest: "Back_end/src/contratos/contratos.controller.ts",
  },
  "whatsapp/departments": {
    nest: "Back_end/src/whatsapp/whatsapp-meta.controller.ts",
  },
  "whatsapp/flows": {
    nest: "Back_end/src/whatsapp/whatsapp-meta.controller.ts",
  },
  "monitoramento/resumo": {
    nest: "Back_end/src/monitoramento/monitoramento.controller.ts",
  },
  "monitoramento/atividades": {
    nest: "Back_end/src/monitoramento/monitoramento.controller.ts",
  },
  "monitoramento/acessos": {
    nest: "Back_end/src/monitoramento/monitoramento.controller.ts",
  },
  planejamentos: {
    nest: "Back_end/src/planejamentos/planejamentos.controller.ts",
  },
  "planejamentos/opcoes": {
    nest: "Back_end/src/planejamentos/planejamentos.controller.ts",
  },
  tickets: { nest: "Back_end/src/tickets/tickets.controller.ts" },
  clientes: { nest: "Back_end/src/clientes/clientes.controller.ts" },
  propostas: { nest: "Back_end/src/propostas/propostas.controller.ts" },
  "crm/pipelines": { nest: "Back_end/src/crm/crm-pipelines.controller.ts" },
  "crm/catalogo": { nest: "Back_end/src/crm/crm-catalogo.controller.ts" },
  "whatsapp/quick-replies": {
    nest: "Back_end/src/whatsapp/whatsapp-meta.controller.ts",
  },
  usuarios: { next: "usuarios" },
  "tickets/[id]": { nest: "Back_end/src/tickets/tickets.controller.ts" },
  "tickets/[id]/anexos/[attachmentId]/download": {
    nest: "Back_end/src/tickets/tickets.controller.ts",
  },
  "relatorios/tickets": { next: "relatorios/tickets" },
  "tickets/[id]/triagem": {
    nest: "Back_end/src/tickets/tickets.controller.ts",
  },
  "tickets/[id]/tarefa": {
    nest: "Back_end/src/tickets/tickets.controller.ts",
  },
  "tickets/[id]/vinculo-projeto": {
    nest: "Back_end/src/tickets/tickets.controller.ts",
  },
  "tickets/[id]/projetos-elegiveis": {
    nest: "Back_end/src/tickets/tickets.controller.ts",
  },
  "tickets/[id]/reenviar-abertura": {
    nest: "Back_end/src/tickets/tickets.controller.ts",
  },
  "tickets/aprovadores": {
    nest: "Back_end/src/tickets/tickets-config.controller.ts",
  },
  "tickets/avisos": {
    nest: "Back_end/src/tickets/tickets-config.controller.ts",
  },
  "observabilidade/logs": {
    nest: "Back_end/src/observabilidade/observabilidade.controller.ts",
  },
};

function ler(rota: string): string {
  const fonte = FONTES[rota];
  if (!fonte) {
    throw new Error(`Rota sem mapeamento na matriz: ${rota}`);
  }
  if (fonte.nest) {
    expect(existsSync(fonte.nest), `Nest ausente: ${fonte.nest}`).toBe(true);
    return readFileSync(fonte.nest, "utf8");
  }
  const path = `${nextBase}/${fonte.next}/route.ts`;
  expect(existsSync(path), `Next ausente: ${path}`).toBe(true);
  return readFileSync(path, "utf8");
}

const INVOLUCROS = [
  {
    nome: "requireOwnerScope",
    arquivo: "Back_end/src/lib/usuarios/tenant-scope.ts",
    nivel: "requireTenantAdmin",
  },
  {
    nome: "requireAdminScope",
    arquivo: "Back_end/src/lib/usuarios/tenant-scope.ts",
    nivel: "requireAdmin",
  },
  {
    nome: "requireTicketsUser",
    arquivo: "Back_end/src/lib/tickets/scope.ts",
    nivel: "requireAuth",
  },
  {
    nome: "requireTicketsAdmin",
    arquivo: "Back_end/src/lib/tickets/scope.ts",
    nivel: "requireAdmin",
  },
  {
    nome: "requireTicketsOwner",
    arquivo: "Back_end/src/lib/tickets/scope.ts",
    nivel: "requireTenantAdmin",
  },
  // Feature-017.3c-1: na agência, `requireTenantAdmin` (como antes); no tenant
  // SaaS, o titular (`owner`) daquele tenant — o equivalente do dono da conta.
  {
    nome: "gestorDoFunil",
    arquivo: "Back_end/src/crm/crm-pipelines.controller.ts",
    nivel: "requireTenantAdmin",
  },
] as const;

/** Caminho Nest relativo ao @Controller, a partir da rota do painel. */
function caminhoRelativoNest(rota: string, conteudo: string): string {
  const m = conteudo.match(/@Controller\(\s*["']([^"']+)["']\s*\)/);
  if (!m) return rota.replace(/\[([^\]]+)\]/g, ":$1");
  const base = m[1].replace(/^\/?api\/painel\/?/, "");
  let rest = rota;
  if (rota === base) rest = "";
  else if (rota.startsWith(`${base}/`)) rest = rota.slice(base.length + 1);
  return rest.replace(/\[([^\]]+)\]/g, ":$1");
}

function nivelNoCorpo(corpo: string): string | null {
  if (corpo.includes("requireTenantAdmin(")) return "requireTenantAdmin";
  if (corpo.includes("requireMasterAdmin(")) return "requireMasterAdmin";
  if (corpo.includes("requireAdmin(")) return "requireAdmin";
  if (corpo.includes("requireAuth(")) return "requireAuth";
  const involucro = INVOLUCROS.find((i) => corpo.includes(`${i.nome}(`));
  if (involucro) return involucro.nivel;
  // Nest: AuthGuard global + leitura do principal (sem recontar API key).
  if (
    /\busuarioAutenticado\s*\(/.test(corpo) ||
    /this\.usuarioAutenticado\s*\(/.test(corpo)
  ) {
    return "requireAuth";
  }
  return null;
}

/**
 * Guard do handler. Next: `export async function GET`. Nest: método após
 * `@Get("caminho")` correspondente à rota do painel.
 */
function guardDo(
  conteudo: string,
  metodo: string,
  rota?: string,
): string | null {
  const isNest = /@Controller\(/.test(conteudo);
  if (isNest) {
    const deco =
      metodo === "GET"
        ? "@Get"
        : metodo === "POST"
          ? "@Post"
          : metodo === "PUT"
            ? "@Put"
            : metodo === "PATCH"
              ? "@Patch"
              : "@Delete";
    const alvo = rota ? caminhoRelativoNest(rota, conteudo) : null;
    const re = new RegExp(
      `${deco}\\(([^)]*)\\)\\s*(?:@\\w+\\([^)]*\\)\\s*)*async\\s+\\w+[^{]*\\{([\\s\\S]*?)(?=\\n\\s*@(?:Get|Post|Put|Patch|Delete|Controller)\\b|\\n\\})`,
      "g",
    );
    let match: RegExpExecArray | null;
    let primeiro: string | null = null;
    while ((match = re.exec(conteudo)) !== null) {
      const arg = (match[1] ?? "").trim().replace(/^["']|["']$/g, "");
      const corpo = match[2] ?? "";
      const g = nivelNoCorpo(corpo);
      if (alvo !== null) {
        if (arg !== alvo) continue;
        return g;
      }
      if (g && !primeiro) primeiro = g;
    }
    return primeiro ?? (rota ? null : nivelNoCorpo(conteudo));
  }

  const partes = conteudo.split(/export async function ([A-Z]+)/);
  for (let i = 1; i < partes.length; i += 2) {
    if (partes[i] !== metodo) continue;
    return nivelNoCorpo(partes[i + 1] ?? "");
  }
  return null;
}

/** Handlers HTTP presentes para a rota (Nest ou Next). */
function metodosDaRota(conteudo: string, rota: string): string[] {
  const isNest = /@Controller\(/.test(conteudo);
  if (!isNest) {
    return ["GET", "POST", "PUT", "PATCH", "DELETE"].filter(
      (m) => guardDo(conteudo, m) !== null,
    );
  }
  return ["GET", "POST", "PUT", "PATCH", "DELETE"].filter(
    (m) => guardDo(conteudo, m, rota) !== null,
  );
}

const CONFIGURACAO = [
  "configuracoes/empresa",
  "configuracoes/n8n",
  "configuracoes/lembretes-editorial",
  "configuracoes/datas-comemorativas",
  "precifica/settings",
  "precifica/sla",
  "precifica/custo-hora",
  "planejamentos/templates",
  "crm/metas",
  "whatsapp/flows",
  "monitoramento/resumo",
  "monitoramento/atividades",
  "monitoramento/acessos",
];

const OPERACAO = [
  "planejamentos",
  "planejamentos/opcoes",
  "tickets",
  "clientes",
  "propostas",
];

/** Leitura autenticada + escrita do dono (mesmo padrão das rotas Next). */
const COMPARTILHADAS = [
  "crm/pipelines",
  "crm/catalogo",
  "whatsapp/quick-replies",
  "whatsapp/departments",
  "papeis",
  "modelos-contrato",
  "contratos/clausulas",
  "usuarios",
];

describe("A — configuração exige o dono da conta", () => {
  it.each(CONFIGURACAO)("%s", (rota) => {
    const conteudo = ler(rota);
    const isNest = /@Controller\(/.test(conteudo);
    if (isNest) {
      const metodos = metodosDaRota(conteudo, rota);
      expect(metodos.length, `${rota}: sem handlers Nest`).toBeGreaterThan(0);
      for (const metodo of metodos) {
        expect(guardDo(conteudo, metodo, rota)).toBe("requireTenantAdmin");
      }
      return;
    }
    expect(conteudo).toContain("requireTenantAdmin");
    expect(conteudo).not.toMatch(/\brequireAdmin\(/);
  });
});

describe("B — operação diária preserva a permissão que já tinha", () => {
  it.each(OPERACAO)("%s continua fora do gate de Configurações", (rota) => {
    const conteudo = ler(rota);
    const isNest = /@Controller\(/.test(conteudo);
    if (isNest) {
      // Coleção / listagem: GET não pode exigir dono.
      const get = guardDo(conteudo, "GET", rota);
      expect(get).not.toBe("requireTenantAdmin");
      expect(get).not.toBeNull();
      return;
    }
    expect(conteudo).not.toContain("requireTenantAdmin");
  });
});

describe("C — compartilhadas: leitura operacional, escrita de configuração", () => {
  it.each(COMPARTILHADAS)("%s", (rota) => {
    const conteudo = ler(rota);
    const isNest = /@Controller\(/.test(conteudo);
    const get = isNest
      ? guardDo(conteudo, "GET", rota)
      : guardDo(conteudo, "GET");
    expect(get).not.toBe("requireTenantAdmin");
    const escrita = isNest
      ? (guardDo(conteudo, "POST", rota) ?? guardDo(conteudo, "PUT", rota))
      : (guardDo(conteudo, "POST") ?? guardDo(conteudo, "PUT"));
    expect(escrita).toBe("requireTenantAdmin");
  });
});

describe("invólucros de escopo chamam o guard de papel que dizem envolver", () => {
  it.each(INVOLUCROS)("$nome chama $nivel", ({ nome, arquivo, nivel }) => {
    const fonte = readFileSync(arquivo, "utf8");
    const inicio = fonte.indexOf(`export async function ${nome}(`);
    expect(inicio, `${nome} existe em ${arquivo}`).toBeGreaterThan(-1);
    const proxima = fonte.indexOf("\nexport ", inicio + 1);
    const corpo = fonte.slice(inicio, proxima === -1 ? undefined : proxima);
    expect(corpo).toContain(`${nivel}(`);
  });

  it("gestorDoFunil: no tenant SaaS exige o titular daquele tenant", () => {
    const fonte = readFileSync(
      "Back_end/src/crm/crm-pipelines.controller.ts",
      "utf8",
    );
    const inicio = fonte.indexOf("export async function gestorDoFunil(");
    const fim = fonte.indexOf("\n}\n", inicio);
    const corpo = fonte.slice(inicio, fim);
    expect(corpo).toContain('auth.kind === "agency"');
    expect(corpo).toContain("isTenantOwner(auth.user.id, auth.scope.tenantId)");
  });
});

describe("Tickets — o nível de papel de cada rota é o de antes, COM escopo de tenant", () => {
  const ROTAS_TICKETS: [rota: string, metodo: string, nivel: string][] = [
    ["tickets", "GET", "requireAuth"],
    ["tickets/[id]", "GET", "requireAuth"],
    ["tickets/[id]", "PATCH", "requireAuth"],
    ["tickets/[id]", "DELETE", "requireAuth"],
    ["tickets/[id]/anexos/[attachmentId]/download", "GET", "requireAuth"],
    ["relatorios/tickets", "GET", "requireAuth"],
    ["tickets/[id]/triagem", "GET", "requireAdmin"],
    ["tickets/[id]/triagem", "POST", "requireAdmin"],
    ["tickets/[id]/tarefa", "POST", "requireAdmin"],
    ["tickets/[id]/vinculo-projeto", "POST", "requireAdmin"],
    ["tickets/[id]/projetos-elegiveis", "GET", "requireAdmin"],
    ["tickets/[id]/reenviar-abertura", "POST", "requireAdmin"],
    ["tickets/aprovadores", "GET", "requireTenantAdmin"],
    ["tickets/aprovadores", "PUT", "requireTenantAdmin"],
    ["tickets/avisos", "GET", "requireTenantAdmin"],
    ["tickets/avisos", "PUT", "requireTenantAdmin"],
  ];

  it.each(ROTAS_TICKETS)("%s %s exige %s", (rota, metodo, nivel) => {
    const conteudo = ler(rota);
    const isNest = /@Controller\(/.test(conteudo);
    expect(guardDo(conteudo, metodo, isNest ? rota : undefined)).toBe(nivel);
  });

  it.each([...new Set(ROTAS_TICKETS.map(([rota]) => rota))])(
    "%s: nenhum handler ficou com o guard SEM escopo de tenant",
    (rota) => {
      if (rota === "relatorios/tickets") {
        // Relatório ainda no Next — requireTicketsUser (nível requireAuth).
        const conteudo = ler(rota);
        expect(conteudo).toMatch(/requireTicketsUser\(/);
        expect(conteudo).not.toMatch(
          /await (requireAuth|requireAdmin|requireTenantAdmin)\(/,
        );
        return;
      }
      const conteudo = ler(rota);
      expect(conteudo).toMatch(/requireTickets(User|Admin|Owner)\(/);
      expect(conteudo).not.toMatch(
        /await (requireAuth|requireAdmin|requireTenantAdmin)\(/,
      );
    },
  );
});

describe("observabilidade global segue exclusiva do Master", () => {
  it("não foi rebaixada para o dono da conta", () => {
    const conteudo = ler("observabilidade/logs");
    expect(conteudo).toContain("requireMasterAdmin");
  });
});
