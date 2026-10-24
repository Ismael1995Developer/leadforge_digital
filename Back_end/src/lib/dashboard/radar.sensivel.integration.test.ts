/**
 * O radar do Dashboard não pode virar a porta dos fundos da folha.
 *
 * A auditoria do hotfix financeiro achou isto: `financeReminders` listava
 * descrição e valor de TODA `PAYABLE` pendente do espaço. Salário é
 * exatamente isso — PAYABLE, recorrente, pendente —, então o Dashboard
 * mostrava "Pagar colaborador — Fulano · R$ 7.321,55" para qualquer pessoa
 * que o abrisse, enquanto a tela do Financeiro já escondia a mesma linha.
 *
 * As asserções são sobre `counts.total`, e não sobre a lista devolvida,
 * de propósito: `getRadar` corta em 15 lembretes ordenados por severidade, e
 * num banco de teste compartilhado um `not.toContain` poderia passar só
 * porque a linha caiu fora do corte — um teste verde sem proteção nenhuma.
 * `counts.total` é contado ANTES do corte, então mede o filtro de verdade.
 *
 * Como rodar localmente:
 *   npm run test -- dashboard/radar.sensivel
 */

import { afterEach, describe, expect, it } from "vitest";

import { prisma } from "@backend/lib/prisma";
import { getRadar } from "./radar";
import { systemFinanceTenantId } from "@backend/lib/financeiro/tenant";

const TENANT = systemFinanceTenantId();
const SPACE = "marketing";
const SALARIO = 7321.55;
const criados: string[] = [];

async function lancamento(category: string | null, description: string) {
  // Vence amanhã: dentro da janela do radar (hoje..hoje+3).
  const dueDate = new Date();
  dueDate.setUTCHours(0, 0, 0, 0);
  dueDate.setUTCDate(dueDate.getUTCDate() + 1);

  const i = await prisma.invoice.create({
    data: {
      tenantId: TENANT,
      space: SPACE,
      type: "PAYABLE",
      description,
      amount: SALARIO,
      dueDate,
      status: "PENDING",
      recurring: true,
      category,
    },
  });
  criados.push(i.id);
  return i;
}

const semAcesso = () =>
  getRadar(SPACE, {
    crm: false,
    finance: true,
    sensitive: false,
    tenantId: TENANT,
  });
const comAcesso = () =>
  getRadar(SPACE, {
    crm: false,
    finance: true,
    sensitive: true,
    tenantId: TENANT,
  });

afterEach(async () => {
  const ids = criados.splice(0);
  if (ids.length) {
    await prisma.invoice.deleteMany({ where: { id: { in: ids } } });
  }
});

describe("radar do Dashboard — remuneração", () => {
  it("salário não entra no radar de quem não pode ver remuneração", async () => {
    const antes = (await semAcesso()).counts.total;

    await lancamento("Folha de pagamento", "Pagar colaborador — Fulano");
    await lancamento("Internet", "Conta de internet");

    // Dois lançamentos criados, um só aparece: a folha foi cortada.
    const depois = await semAcesso();
    expect(depois.counts.total).toBe(antes + 1);
    expect(JSON.stringify(depois)).not.toContain("Fulano");
  });

  it("distribuição de lucro é cortada do mesmo jeito", async () => {
    const antes = (await semAcesso()).counts.total;
    await lancamento("Distribuição de lucro", "Lucro 2026-02 (40%)");
    expect((await semAcesso()).counts.total).toBe(antes);
  });

  it("quem responde pela conta continua recebendo o lembrete", async () => {
    const antes = (await comAcesso()).counts.total;
    await lancamento("Folha de pagamento", "Pagar colaborador — Fulano");

    // A proteção esconde de quem não pode ver — não apaga o lembrete de quem
    // precisa dele para pagar a folha no prazo.
    expect((await comAcesso()).counts.total).toBe(antes + 1);
  });
});
