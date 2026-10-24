/**
 * Matriz de permissões das rotas administrativas — guarda de arquitetura.
 *
 * Lê o código-fonte das rotas e confere qual guard cada uma usa. Existe para
 * que a separação decidida na Etapa 2 não se desfaça por descuido: alguém
 * que trocar o guard de uma rota operacional por engano derruba este teste
 * antes de derrubar a operação de quem usa o sistema.
 *
 * As três categorias:
 *
 * A. CONFIGURAÇÃO — exclusiva do dono da conta (ou Master).
 * B. OPERAÇÃO DIÁRIA — segue no `requireAdmin` de sempre; apertar aqui
 *    tiraria do admin operacional o trabalho dele.
 * C. COMPARTILHADA — a LEITURA serve à operação, a ESCRITA é configuração.
 *    Separadas por método dentro do mesmo arquivo.
 */

import { readFileSync } from "fs";
import { describe, expect, it } from "vitest";

const base = "Front_End/src/app/api/painel";
const ler = (rota: string) => readFileSync(`${base}/${rota}/route.ts`, "utf8");

/**
 * Guards que CHAMAM o guard de papel original e ACRESCENTAM a prova de tenant
 * (usuários: `usuarios/tenant-scope.ts`; Tickets: `tickets/scope.ts`). Para a
 * matriz, o nível de papel é o do guard que envolvem — e o bloco "invólucros",
 * mais abaixo, confere que eles o chamam de verdade.
 */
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
] as const;

/** Guard usado dentro de um handler HTTP específico do arquivo. */
function guardDo(conteudo: string, metodo: string): string | null {
  const partes = conteudo.split(/export async function ([A-Z]+)/);
  for (let i = 1; i < partes.length; i += 2) {
    if (partes[i] !== metodo) continue;
    const corpo = partes[i + 1] ?? "";
    if (corpo.includes("requireTenantAdmin(")) return "requireTenantAdmin";
    if (corpo.includes("requireMasterAdmin(")) return "requireMasterAdmin";
    if (corpo.includes("requireAdmin(")) return "requireAdmin";
    if (corpo.includes("requireAuth(")) return "requireAuth";
    const involucro = INVOLUCROS.find((i) => corpo.includes(`${i.nome}(`));
    if (involucro) return involucro.nivel;
    return null;
  }
  return null;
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
  "papeis",
  "modelos-contrato",
  "contratos/clausulas",
  "whatsapp/departments",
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

/** Leitura operacional + escrita de configuração no mesmo endpoint. */
const COMPARTILHADAS = [
  "crm/pipelines",
  "crm/catalogo",
  "whatsapp/quick-replies",
  "usuarios",
];

describe("A — configuração exige o dono da conta", () => {
  it.each(CONFIGURACAO)("%s", (rota) => {
    const conteudo = ler(rota);
    expect(conteudo).toContain("requireTenantAdmin");
    // Nenhum handler pode ter ficado para trás no guard antigo.
    expect(conteudo).not.toMatch(/\brequireAdmin\(/);
  });
});

describe("B — operação diária preserva a permissão que já tinha", () => {
  it.each(OPERACAO)("%s continua fora do gate de Configurações", (rota) => {
    const conteudo = ler(rota);
    expect(conteudo).not.toContain("requireTenantAdmin");
  });
});

describe("C — compartilhadas: leitura operacional, escrita de configuração", () => {
  it.each(COMPARTILHADAS)("%s", (rota) => {
    const conteudo = ler(rota);
    // A leitura NÃO pode exigir dono: ela alimenta tela de trabalho
    // (CRM, atendimento, Jornada). Apertar aqui quebraria a operação.
    expect(guardDo(conteudo, "GET")).not.toBe("requireTenantAdmin");
    // A escrita é configuração.
    const escrita = guardDo(conteudo, "POST") ?? guardDo(conteudo, "PUT");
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

    expect(guardDo(conteudo, metodo)).toBe(nivel);
  });

  it.each([...new Set(ROTAS_TICKETS.map(([rota]) => rota))])(
    "%s: nenhum handler ficou com o guard SEM escopo de tenant",
    (rota) => {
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
