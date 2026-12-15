/**
 * Feature-069.2 — o valor dos checkouts do site Ultratech é calculado no
 * servidor e o pagamento abaixo do devido não vale como pago. Postgres de
 * teste real; nenhum e-mail ou gateway real é chamado.
 *
 * Bug reproduzido: o preço vinha do navegador (`precoEstimado` / `valor`) e o
 * registro do pagamento gravava qualquer `amount` como aprovado.
 */

import { randomUUID } from "crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@backend/lib/email/sender", () => ({
  sendEmail: vi.fn().mockResolvedValue(undefined),
}));

import { prisma } from "@backend/lib/prisma";
import { sendEmail } from "@backend/lib/email/sender";
import { requireTestDatabaseUrl } from "../../../../test/guard-database";
import { createSolarProjectIntake } from "./solar-project";
import { createSolarPlanSignup } from "./solar-plano";
import { upsertSolarProjectPayment } from "./solar-payment";
import { upsertSolarPlanPayment } from "./solar-plano-payment";
import {
  aplicarDesconto,
  precoMicrogeracao,
  precoPlano,
} from "./ultratech-precos";

requireTestDatabaseUrl();

const TENANT = "leadforge";
const SPACE = "solar";
const RUN = randomUUID().slice(0, 8);
const CUPOM = `F069${RUN}`.toUpperCase();

const clientIds: string[] = [];
const projectIds: string[] = [];
const externalIds: string[] = [];

function email(tag: string) {
  return `f069-${tag}-${RUN}@exemplo.test`;
}

beforeAll(async () => {
  await prisma.coupon.create({
    data: {
      tenantId: TENANT,
      space: SPACE,
      code: CUPOM,
      discountPercentage: 10,
      active: true,
    },
  });
});

afterAll(async () => {
  await prisma.payment.deleteMany({
    where: { externalId: { in: externalIds } },
  });
  await prisma.project.deleteMany({ where: { id: { in: projectIds } } });
  await prisma.client.deleteMany({ where: { id: { in: clientIds } } });
  await prisma.coupon.deleteMany({
    where: { tenantId: TENANT, space: SPACE, code: CUPOM },
  });
});

async function novoProjeto(extra: { precoEstimado?: string; cupom?: string }) {
  const r = await createSolarProjectIntake({
    nome: "Cliente Fictício",
    whatsapp: "54999990000",
    email: email(`p-${randomUUID().slice(0, 6)}`),
    potenciaKwp: "10",
    ...extra,
  });
  clientIds.push(r.clientId);
  projectIds.push(r.projectId);
  return r;
}

describe("intake de microgeração", () => {
  it("ignora o preço do navegador e calcula pela tabela", async () => {
    const r = await novoProjeto({ precoEstimado: "1.00" });
    expect(r.valorDevido).toBe(precoMicrogeracao(10));

    const p = await prisma.project.findUniqueOrThrow({
      where: { id: r.projectId },
      select: { data: true },
    });
    const data = p.data as Record<string, unknown>;
    expect(data.precoEstimado).toBe(precoMicrogeracao(10));
    expect(data.precoInformadoSite).toBe(1);
  });

  it("aplica cupom válido do banco e ignora cupom inexistente", async () => {
    const comCupom = await novoProjeto({ cupom: CUPOM.toLowerCase() });
    expect(comCupom.valorDevido).toBe(
      aplicarDesconto(precoMicrogeracao(10), 10),
    );
    expect(comCupom.cupomAplicado).toBe(CUPOM);

    const cupomFalso = await novoProjeto({ cupom: "NAOEXISTE-F069" });
    expect(cupomFalso.valorDevido).toBe(precoMicrogeracao(10));
    expect(cupomFalso.cupomAplicado).toBeUndefined();
  });

  it("pagamento aprovado abaixo do devido fica em revisão", async () => {
    const r = await novoProjeto({});
    const externalId = `f069-${randomUUID()}`;
    externalIds.push(externalId);

    await upsertSolarProjectPayment({
      projectId: r.projectId,
      externalId,
      status: "approved",
      amount: 1,
    });

    const pg = await prisma.payment.findFirstOrThrow({
      where: { externalId },
      select: { status: true },
    });
    expect(pg.status).toBe("in_mediation");
  });

  it("pagamento aprovado com o valor devido fica aprovado", async () => {
    const r = await novoProjeto({});
    const externalId = `f069-${randomUUID()}`;
    externalIds.push(externalId);

    await upsertSolarProjectPayment({
      projectId: r.projectId,
      externalId,
      status: "approved",
      amount: r.valorDevido,
    });

    const pg = await prisma.payment.findFirstOrThrow({
      where: { externalId },
      select: { status: true },
    });
    expect(pg.status).toBe("approved");
  });
});

describe("assinatura de plano", () => {
  it("calcula pelo plano/ciclo e confere o pagamento", async () => {
    const r = await createSolarPlanSignup({
      nome: "Cliente Fictício",
      whatsapp: "54999990000",
      email: email("plano"),
      plano: "Power",
      ciclo: "anual",
      valor: 1,
    });
    clientIds.push(r.clientId);
    expect(r.valorDevido).toBe(precoPlano("Power", "anual"));

    vi.mocked(sendEmail).mockClear();
    const barato = `f069-${randomUUID()}`;
    externalIds.push(barato);
    await upsertSolarPlanPayment({
      clientId: r.clientId,
      externalId: barato,
      status: "approved",
      amount: 1,
    });
    const pg = await prisma.payment.findFirstOrThrow({
      where: { externalId: barato },
      select: { status: true },
    });
    expect(pg.status).toBe("in_mediation");
    // Não confirma ao cliente um pagamento que não cobre o plano.
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("cliente existente passa a ter o plano da nova assinatura", async () => {
    const mail = email("existente");
    const primeira = await createSolarPlanSignup({
      nome: "Cliente Fictício",
      whatsapp: "54999990000",
      email: mail,
      plano: "Ultra",
      ciclo: "mensal",
    });
    clientIds.push(primeira.clientId);

    const segunda = await createSolarPlanSignup({
      nome: "Cliente Fictício",
      whatsapp: "54999990000",
      email: mail,
      plano: "UltraPower",
      ciclo: "mensal",
    });
    expect(segunda.clientId).toBe(primeira.clientId);

    const c = await prisma.client.findUniqueOrThrow({
      where: { id: primeira.clientId },
      select: { data: true },
    });
    const data = c.data as Record<string, unknown>;
    expect(data.plano).toBe("UltraPower");
    expect(data.valorPlano).toBe(precoPlano("UltraPower", "mensal"));
  });
});
