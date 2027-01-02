/**
 * Autorização do Financeiro.
 *
 * Existe porque as rotas de `/api/painel/financeiro/*` eram protegidas só por
 * `requireAuth`: qualquer usuário com acesso ao espaço lia e escrevia
 * lançamento, e abria a distribuição de lucro com o percentual de cada sócio.
 * O repositório já filtrava tenant e espaço, e `getActiveSpaceId` já impedia
 * escolher espaço alheio pelo cookie — a falha era de PAPEL, não de escopo.
 *
 * Quatro capacidades, porque são quatro riscos diferentes:
 *
 * | Capacidade  | O que protege                                   |
 * |-------------|-------------------------------------------------|
 * | `read`      | ver lançamentos e saldos do espaço              |
 * | `write`     | criar, pagar, adiar, cobrar, cancelar           |
 * | `sensitive` | salário, pró-labore e distribuição de lucro     |
 * | `delete`    | excluir lançamento (lógico) — ver abaixo        |
 *
 * De onde vem cada uma (2026-10-08):
 * - PAPEL, para quem entra com login: dono e Master têm as três; administrador
 *   operacional lê e escreve; colaborador nada — como sempre foi.
 * - CONCESSÃO (`./access-grants.ts`), dada pelo dono por usuário e espaço:
 *   soma ao papel. É o que deixa a conta do financeiro ver pró-labore sem ser
 *   dona, e um colaborador operar o caixa de um espaço só.
 * - CHAVE DE API de agente: SÓ a concessão — papel nunca vale pela chave — e
 *   só nas rotas que aceitam chave explicitamente (`{ apiKey: true }`). As
 *   demais rotas do Financeiro (cobrança, recorrentes, fechamento por horas,
 *   distribuição) continuam recusando chave, mesmo com concessão.
 *
 * Regra que o briefing fixa e o código honra: ter acesso ao Space NÃO dá
 * acesso a salário nem a lucro.
 */

import { ForbiddenError } from "@backend/lib/api";
import { requireAuth, type AuthUser } from "@backend/lib/auth-guard";
import { recordActivity } from "@backend/lib/auditoria/repository";
import { getActiveSpace } from "@backend/lib/spaces/server";
import {
  COMPANY_HUB_SPACE,
  type SpaceConfig,
} from "@backend/lib/spaces/config";
import { getAdminAccess } from "@backend/lib/tenant/ownership";
import { assertFinanceTenantId } from "./tenant";
import {
  activeFinanceGrants,
  hasConsolidatedGrant,
  type FinanceGrantCapability,
} from "./access-grants";
import type { FinanceScope } from "./types";

export type FinanceCapability = "read" | "write" | "sensitive" | "delete";

export interface FinanceAccess {
  user: AuthUser;
  /** Tenant sobre o qual a ação age — do Master, quando ele escolheu alvo. */
  tenantId: string;
  space: SpaceConfig;
  master: boolean;
  owner: boolean;
  /** Concessões ativas desta pessoa (ou agente) neste espaço. */
  grants: Set<FinanceGrantCapability>;
  /** Pode ver salário, pró-labore e distribuição de lucro. */
  sensitive: boolean;
}

/**
 * Monta o contexto financeiro da requisição: quem é, sobre qual tenant age e
 * o que pode ver. Devolve `null` quando não há sessão utilizável; lança
 * `ForbiddenError` quando há sessão mas o tenant não se sustenta (inexistente,
 * inativo, ou sem vínculo) — esse caso é recusa, não "sem permissão ainda".
 *
 * Quem protege é sempre `requireFinance`; esconder botão não é controle de
 * acesso.
 */
async function getFinanceAccess(user: AuthUser): Promise<FinanceAccess | null> {
  const space = await getActiveSpace();
  // Sem o módulo no espaço, nada a conceder: nem consulta concessão.
  const grantsOf = (tenantId: string) =>
    space.showFinance
      ? activeFinanceGrants(tenantId, user.id, space.id)
      : Promise.resolve(new Set<FinanceGrantCapability>());

  if (user.via === "api-key") {
    // Agente nunca administra (ver request-principal): sem dono, sem Master.
    // O tenant é o DA CHAVE, já provado na autenticação — e reconferido aqui
    // como o da sessão, para nenhuma consulta receber um tenant não visto.
    if (!user.tenantId) return null;
    const tenantId = await assertFinanceTenantId({
      user,
      tenantId: user.tenantId,
      master: false,
    });
    const grants = await grantsOf(tenantId);
    return {
      user,
      tenantId,
      space,
      master: false,
      owner: false,
      grants,
      sensitive: grants.has("SENSITIVE"),
    };
  }

  const admin = await getAdminAccess();
  if (!admin) return null;
  // Único ponto do módulo que confere o tenant no banco. O resultado desce
  // por parâmetro até as consultas — nenhuma delas volta a perguntar.
  const tenantId = await assertFinanceTenantId(admin);
  const grants = await grantsOf(tenantId);
  return {
    user: admin.user,
    tenantId,
    space,
    master: admin.master,
    owner: admin.owner,
    grants,
    // Salário e lucro ficam com quem responde pela conta — e com quem ela
    // liberar. Administrador operacional toca o caixa do dia a dia, não a
    // remuneração de sócio, a menos que o dono conceda.
    sensitive: admin.master || admin.owner || grants.has("SENSITIVE"),
  };
}

/**
 * Converte o acesso já verificado no escopo que a camada de dados recebe.
 *
 * É a única ponte entre guard e repositório: nenhuma rota monta esse objeto à
 * mão, então não há caminho em que uma consulta receba um tenant que o guard
 * não conferiu.
 */
export function financeScope(access: FinanceAccess): FinanceScope {
  return { tenantId: access.tenantId, canSeeSensitive: access.sensitive };
}

/** Acesso sem lançar — para os booleanos abaixo, que só escondem valor. */
async function peekFinanceAccess(): Promise<FinanceAccess | null> {
  const user = await requireAuth().catch(() => null);
  if (!user?.id) return null;
  return getFinanceAccess(user).catch(() => null);
}

/**
 * Só a resposta de "esta pessoa pode ver remuneração?" — nada mais.
 *
 * Existe para quem precisa apenas ESCONDER dado sensível sem estar atrás do
 * guard do Financeiro (hoje: o radar do Dashboard, que qualquer pessoa
 * autenticada abre). Devolver o `FinanceAccess` inteiro aqui seria uma
 * armadilha: ele tem `tenantId`, e com ele daria para montar um
 * `FinanceScope` sem nunca ter passado por `requireFinance`. Por isso
 * `getFinanceAccess` não é exportada e isto devolve um booleano.
 *
 * Falha fechada: sem sessão utilizável, `false`.
 */
export async function canSeeFinanceSensitive(): Promise<boolean> {
  const access = await peekFinanceAccess();
  return access ? permitido(access, "sensitive") : false;
}

/**
 * "Esta pessoa pode ver VALORES do Financeiro neste espaço?" — booleano, pelo
 * mesmo motivo de `canSeeFinanceSensitive`: telas fora do guard (histórico do
 * chamado) só precisam esconder valor, nunca montar um escopo financeiro.
 *
 * Falha fechada: sem sessão utilizável, `false`.
 */
export async function canReadFinance(): Promise<boolean> {
  const access = await peekFinanceAccess();
  return access ? permitido(access, "read") : false;
}

/**
 * Pelo PAPEL (só com login): dono, Master e administrador operam o caixa.
 * Administrador operacional mantém o Financeiro do dia a dia: é o trabalho
 * dele, e tirá-lo quebraria contas a pagar/receber. Colaborador não entra
 * pelo papel — só por concessão. Pela chave, papel nunca vale.
 */
function operaPeloPapel(access: FinanceAccess): boolean {
  if (access.user.via === "api-key") return false;
  return access.master || access.owner || access.user.role === "admin";
}

function permitido(access: FinanceAccess, cap: FinanceCapability): boolean {
  if (!access.space.showFinance) return false;
  const le =
    operaPeloPapel(access) ||
    access.grants.has("READ") ||
    access.grants.has("WRITE");
  if (cap === "read") return le;
  if (cap === "write")
    return operaPeloPapel(access) || access.grants.has("WRITE");
  // Pela chave, só a concessão DELETE daquele espaço (WRITE não basta). Com
  // login nada mudou: entra quem escreve, e `assertCanDeleteInvoice` decide.
  if (cap === "delete")
    return access.user.via === "api-key"
      ? le && access.grants.has("DELETE")
      : permitido(access, "write");
  return access.sensitive && le;
}

/**
 * Excluir lançamento (exclusão lógica: some da lista e dos indicadores, fica
 * na auditoria). Decisão do proprietário (2026-10-08): só dono, Master ou
 * administrador, LOGADOS. Concessão de escrita não basta. Em 2026-10-09 a
 * tela voltou a oferecer o botão a essas pessoas. Chamar depois de
 * `requireFinance("delete")`.
 *
 * Feature-081 (2027-01-02): a chave de agente passa com a concessão DELETE no
 * espaço, e só por um caminho mais estreito no repositório
 * (`deleteCancelledInvoiceByKey`): cancelado e sem pagamento nenhum.
 */
export function assertCanDeleteInvoice(access: FinanceAccess): void {
  if (canDeleteInvoice(access)) return;
  if (access.user.via === "api-key") {
    throw new ForbiddenError(MENSAGEM_CHAVE_SEM_DELETE);
  }
  throw new ForbiddenError(
    "Só o responsável pela conta ou um administrador exclui lançamento duplicado. Use “Cancelar com motivo”.",
  );
}

/** Mesma regra de `assertCanDeleteInvoice`, sem lançar — só para a tela
 *  decidir se mostra o botão "Excluir". Quem protege é o assert na rota. */
export function canDeleteInvoice(access: FinanceAccess): boolean {
  return access.user.via === "api-key"
    ? permitido(access, "delete")
    : operaPeloPapel(access);
}

const MENSAGEM_CHAVE_SEM_DELETE =
  "Esta chave não exclui lançamentos neste espaço — cancele com motivo, ou peça a permissão de exclusão ao responsável pela conta.";

function mensagemDeRecusa(
  access: FinanceAccess,
  cap: FinanceCapability,
  rotaAceitaChave: boolean,
): string {
  if (access.user.via === "api-key") {
    if (!rotaAceitaChave)
      return "Esta rota do Financeiro não aceita chave de API.";
    if (cap === "sensitive")
      return "Salários, pró-labore e distribuição de lucro exigem permissão concedida a este agente pelo responsável pela conta.";
    if (cap === "delete") return MENSAGEM_CHAVE_SEM_DELETE;
    return "Esta chave não tem acesso ao Financeiro deste espaço — peça ao responsável pela conta.";
  }
  if (cap === "sensitive")
    return "Salários, pró-labore e distribuição de lucro são restritos ao responsável pela conta e a quem ele liberar.";
  return "Você não tem acesso ao Financeiro deste espaço.";
}

/**
 * Exige a capacidade pedida. Sem sessão é 401; sem permissão é 403, e a
 * recusa entra na trilha — tentativa negada em dado financeiro é justamente
 * o que se quer enxergar depois.
 *
 * `apiKey: true` marca a rota como aceita pela chave de agente (lista curta e
 * explícita: lançamentos e pagamento — ver `docs/agentes-ia-api.md`). Sem
 * isso, a chave é recusada aqui mesmo com concessão.
 */
export async function requireFinance(
  cap: FinanceCapability,
  opts: {
    apiKey?: boolean;
    /** Lançamento alvo, para a trilha da recusa. */
    invoiceId?: string;
  } = {},
): Promise<FinanceAccess> {
  // `requireAuth` primeiro: sem sessão a resposta é "quem é você?" (401), não
  // "você não pode" (403). Chamado UMA vez: pela chave, cada chamada conta no
  // limite por minuto.
  const user = await requireAuth();
  const access = await getFinanceAccess(user);
  if (!access) throw new ForbiddenError();

  const rotaAceitaChave = opts.apiKey === true;
  const chaveFora = user.via === "api-key" && !rotaAceitaChave;
  if (chaveFora || !permitido(access, cap)) {
    await recordActivity({
      tenantId: access.tenantId,
      userId: access.user.id,
      actorName: access.user.name,
      space: access.space.id,
      type: "SETTINGS_CHANGED",
      module: "configuracoes",
      entity: "Financeiro",
      entityId: opts.invoiceId?.slice(0, 64) ?? null,
      result: "DENIED",
      // Só o necessário para investigar: quem tentou o quê, e por onde.
      // Nunca valor, nunca dado bancário.
      changes: [
        { field: "capacidade", from: null, to: cap },
        { field: "papel", from: null, to: access.user.role ?? "?" },
        { field: "via", from: null, to: user.via ?? "session" },
        // Id da chave (nunca a chave nem o hash): diz qual revogar.
        ...(user.apiKeyId
          ? [{ field: "chave", from: null, to: user.apiKeyId }]
          : []),
      ],
    });
    throw new ForbiddenError(mensagemDeRecusa(access, cap, rotaAceitaChave));
  }

  return access;
}

// ---------- CONSOLIDAÇÃO DA EMPRESA (Feature-005) ----------

/**
 * Acesso já verificado à visão consolidada — os totais somados dos espaços
 * da empresa (`CONSOLIDATED_SPACE_IDS`). Não carrega espaço: a consolidação
 * não depende do espaço ativo, e o guard nunca abre as listas de lançamentos.
 */
export interface ConsolidatedFinanceAccess {
  user: AuthUser;
  tenantId: string;
  /** Folha e distribuição de lucro entram nos totais? Só para quem responde
   *  pela conta; o agente vê os totais sem elas (`partial`). */
  canSeeSensitive: boolean;
}

/**
 * Quem vê a consolidação (decisão do dono, 2026-10-29): o dono da conta e o
 * Master, logados; e o agente de IA, pela chave, com a concessão
 * `CONSOLIDATED` no espaço hub. Ninguém mais — nem o administrador
 * operacional, nem o colaborador com leitura em todos os espaços: ser
 * "Master" do espaço LeadForge não é ver o Financeiro da MyFamily.
 *
 * Não reaproveita `permitido`: aquela regra é por espaço e deixa o papel de
 * administrador passar, que é justamente o que aqui não pode.
 */
async function resolveConsolidatedAccess(
  user: AuthUser,
): Promise<{ access: ConsolidatedFinanceAccess | null; denied: boolean }> {
  if (user.via === "api-key") {
    // Chave só existe para usuário IA (`usuarios/api-keys.ts`), e a
    // concessão só é aceita para IA (`assertConsolidatedGrantAllowed`).
    if (!user.tenantId) return { access: null, denied: false };
    const tenantId = await assertFinanceTenantId({
      user,
      tenantId: user.tenantId,
      master: false,
    });
    const ok = await hasConsolidatedGrant(tenantId, user.id);
    return {
      access: { user, tenantId, canSeeSensitive: false },
      denied: !ok,
    };
  }
  const admin = await getAdminAccess();
  if (!admin) return { access: null, denied: false };
  const tenantId = await assertFinanceTenantId(admin);
  return {
    access: { user: admin.user, tenantId, canSeeSensitive: true },
    denied: !(admin.master || admin.owner),
  };
}

/**
 * Exige acesso à consolidação. Sem sessão é 401; sem permissão é 403, e a
 * recusa entra na trilha como no `requireFinance`.
 */
export async function requireConsolidatedFinance(): Promise<ConsolidatedFinanceAccess> {
  const user = await requireAuth();
  const { access, denied } = await resolveConsolidatedAccess(user);
  if (!access) throw new ForbiddenError();
  if (denied) {
    await recordActivity({
      tenantId: access.tenantId,
      userId: access.user.id,
      actorName: access.user.name,
      space: COMPANY_HUB_SPACE,
      type: "SETTINGS_CHANGED",
      module: "configuracoes",
      entity: "Financeiro consolidado",
      result: "DENIED",
      changes: [
        { field: "capacidade", from: null, to: "consolidated" },
        { field: "papel", from: null, to: access.user.role ?? "?" },
        { field: "via", from: null, to: user.via ?? "session" },
      ],
    });
    throw new ForbiddenError(
      user.via === "api-key"
        ? "Esta chave não tem a visão consolidada — peça ao responsável pela conta."
        : "A visão consolidada da empresa é restrita ao responsável pela conta.",
    );
  }
  return access;
}

/** Mesma regra, sem lançar nem gravar trilha — só para a tela decidir se
 *  mostra o atalho. Quem protege é `requireConsolidatedFinance`. */
export async function canViewConsolidatedFinance(): Promise<boolean> {
  const user = await requireAuth().catch(() => null);
  if (!user?.id) return false;
  const result = await resolveConsolidatedAccess(user).catch(() => null);
  return Boolean(result?.access && !result.denied);
}
