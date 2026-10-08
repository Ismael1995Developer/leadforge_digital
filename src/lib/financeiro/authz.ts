/**
 * Autorização do Financeiro — política mínima e temporária.
 *
 * Existe porque as rotas de `/api/painel/financeiro/*` eram protegidas só por
 * `requireAuth`: qualquer usuário com acesso ao espaço lia e escrevia
 * lançamento, e abria a distribuição de lucro com o percentual de cada sócio.
 * O repositório já filtrava tenant e espaço, e `getActiveSpaceId` já impedia
 * escolher espaço alheio pelo cookie — a falha era de PAPEL, não de escopo.
 *
 * Três capacidades, porque são três riscos diferentes:
 *
 * | Capacidade  | O que protege                                   |
 * |-------------|-------------------------------------------------|
 * | `read`      | ver lançamentos e saldos do espaço              |
 * | `write`     | criar, pagar, adiar, cobrar                     |
 * | `sensitive` | salário e distribuição de lucro entre sócios    |
 *
 * NÃO é o RBAC da G2. Quando `PermissionGrant` existir, este módulo vira a
 * tradução de uma concessão — a superfície de chamada (`requireFinance`)
 * continua a mesma, e é por isso que ela é centralizada agora.
 *
 * Regra que o briefing fixa e o código honra: ter acesso ao Space NÃO dá
 * acesso a salário nem a lucro.
 */

import { ForbiddenError } from "@/lib/api";
import { requireAuth, type AuthUser } from "@/lib/auth-guard";
import { recordActivity } from "@/lib/auditoria/repository";
import { getActiveSpace } from "@/lib/spaces/server";
import type { SpaceConfig } from "@/lib/spaces/config";
import { getAdminAccess } from "@/lib/tenant/ownership";
import { assertFinanceTenantId } from "./tenant";
import type { FinanceScope } from "./types";

export type FinanceCapability = "read" | "write" | "sensitive";

export interface FinanceAccess {
  user: AuthUser;
  /** Tenant sobre o qual a ação age — do Master, quando ele escolheu alvo. */
  tenantId: string;
  space: SpaceConfig;
  master: boolean;
  owner: boolean;
  /** Pode ver salário e distribuição de lucro. */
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
async function getFinanceAccess(): Promise<FinanceAccess | null> {
  const admin = await getAdminAccess();
  if (!admin) return null;
  const space = await getActiveSpace();
  // Único ponto do módulo que confere o tenant no banco. O resultado desce
  // por parâmetro até as consultas — nenhuma delas volta a perguntar.
  const tenantId = await assertFinanceTenantId(admin);
  return {
    user: admin.user,
    tenantId,
    space,
    master: admin.master,
    owner: admin.owner,
    // Salário e lucro ficam com quem responde pela conta. Administrador
    // operacional toca o caixa do dia a dia, não a remuneração de sócio.
    sensitive: admin.master || admin.owner,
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
  const access = await getFinanceAccess().catch(() => null);
  return access?.sensitive ?? false;
}

/**
 * "Esta pessoa pode ver VALORES do Financeiro neste espaço?" — booleano, pelo
 * mesmo motivo de `canSeeFinanceSensitive`: telas fora do guard (histórico do
 * chamado) só precisam esconder valor, nunca montar um escopo financeiro.
 *
 * Falha fechada: sem sessão utilizável, `false`.
 */
export async function canReadFinance(): Promise<boolean> {
  const access = await getFinanceAccess().catch(() => null);
  return access ? permitido(access, "read") : false;
}

/** `true` quando o perfil pode operar o caixa (ler/escrever lançamento). */
function podeOperar(access: FinanceAccess): boolean {
  // Administrador operacional mantém o Financeiro do dia a dia: é o trabalho
  // dele, e tirá-lo quebraria contas a pagar/receber. Colaborador não entra —
  // hoje entrava só por ter acesso ao espaço.
  return access.master || access.owner || access.user.role === "admin";
}

function permitido(access: FinanceAccess, cap: FinanceCapability): boolean {
  if (!access.space.showFinance) return false;
  if (cap === "sensitive") return access.sensitive;
  return podeOperar(access);
}

/**
 * Excluir lançamento (exclusão lógica) é a saída para DUPLICIDADE — o resto
 * se cancela com motivo. Decisão do proprietário (2026-10-08): só dono,
 * Master ou administrador, LOGADOS. Chave de agente nunca exclui, ainda que
 * venha a ter escrita no Financeiro. Chamar depois de `requireFinance("write")`.
 */
export function assertCanDeleteInvoice(access: FinanceAccess): void {
  if (access.user.via === "api-key") {
    throw new ForbiddenError(
      "Chave de API não exclui lançamentos — cancele com motivo.",
    );
  }
  if (!podeOperar(access)) {
    throw new ForbiddenError(
      "Só o responsável pela conta ou um administrador exclui lançamento duplicado. Use “Cancelar com motivo”.",
    );
  }
}

/**
 * Exige a capacidade pedida. Sem sessão é 401; sem permissão é 403, e a
 * recusa entra na trilha — tentativa negada em dado financeiro é justamente
 * o que se quer enxergar depois.
 */
export async function requireFinance(
  cap: FinanceCapability,
): Promise<FinanceAccess> {
  // `requireAuth` primeiro: sem sessão a resposta é "quem é você?" (401), não
  // "você não pode" (403).
  await requireAuth();
  const access = await getFinanceAccess();
  if (!access) throw new ForbiddenError();

  if (!permitido(access, cap)) {
    await recordActivity({
      tenantId: access.tenantId,
      userId: access.user.id,
      actorName: access.user.name,
      space: access.space.id,
      type: "SETTINGS_CHANGED",
      module: "configuracoes",
      entity: "Financeiro",
      result: "DENIED",
      // Só o necessário para investigar: quem tentou o quê. Nunca valor,
      // nunca dado bancário.
      changes: [
        { field: "capacidade", from: null, to: cap },
        { field: "papel", from: null, to: access.user.role ?? "?" },
      ],
    });
    throw new ForbiddenError(
      cap === "sensitive"
        ? "Salários e distribuição de lucro são restritos ao responsável pela conta."
        : "Você não tem acesso ao Financeiro deste espaço.",
    );
  }

  return access;
}
