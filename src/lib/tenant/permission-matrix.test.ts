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

const base = "src/app/api/painel";
const ler = (rota: string) => readFileSync(`${base}/${rota}/route.ts`, "utf8");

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

describe("observabilidade global segue exclusiva do Master", () => {
  it("não foi rebaixada para o dono da conta", () => {
    const conteudo = ler("observabilidade/logs");
    expect(conteudo).toContain("requireMasterAdmin");
  });
});
