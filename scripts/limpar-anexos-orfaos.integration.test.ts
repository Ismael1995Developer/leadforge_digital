/**
 * Limpeza de anexos órfãos — o risco aqui é apagar o que não devia.
 *
 * Um arquivo recém-gravado pode pertencer a uma transação ainda aberta: a
 * linha do banco só existe depois do commit. Apagar "porque não tem
 * referência" destruiria a evidência de um ticket que está nascendo. É essa
 * janela que estes testes exercitam.
 *
 * Como rodar localmente:
 *   npm run test -- limpar-anexos-orfaos
 */

import { promises as fs } from "fs";
import path from "path";
import { randomUUID } from "crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { prisma } from "@backend/lib/prisma";
import { saveUpload, uploadRoot } from "@backend/lib/uploads/storage";
import {
  DEFAULT_GRACE_HOURS,
  MIN_GRACE_HOURS,
  levantarOrfaos,
  removerOrfaos,
} from "./limpar-anexos-orfaos";

const TENANT = `orf-${randomUUID().slice(0, 8)}`;
const criados: string[] = [];
let seq = 0;

async function gravarArquivo(nome: string) {
  return saveUpload(
    new File(["x"], nome, { type: "image/png" }),
    "tickets/orf",
  );
}

/** Envelhece o arquivo no disco, para sair da tolerância. */
async function envelhecer(rel: string, horas: number) {
  const abs = path.join(uploadRoot(), rel);
  const quando = new Date(Date.now() - horas * 3_600_000);
  await fs.utimes(abs, quando, quando);
}

async function ticketCom(rel: {
  fileName: string;
  filePath: string;
  mimeType: string;
  size: number;
}) {
  seq++;
  const t = await prisma.ticket.create({
    data: {
      tenantId: TENANT,
      space: "myfamily",
      number: seq,
      code: `MF-ORF${seq}`,
      type: "suporte",
      requesterName: "F",
      requesterEmail: "f@exemplo.test",
      attachments: { create: { ...rel } },
    },
  });
  criados.push(t.id);
  return t;
}

const existe = async (rel: string) =>
  fs
    .access(path.join(uploadRoot(), rel))
    .then(() => true)
    .catch(() => false);

beforeEach(async () => {
  seq = 0;
  await prisma.tenant.create({
    data: { id: TENANT, slug: TENANT, name: TENANT },
  });
});

afterEach(async () => {
  const ids = criados.splice(0);
  if (ids.length) {
    await prisma.ticketAttachment.deleteMany({
      where: { ticketId: { in: ids } },
    });
    await prisma.ticket.deleteMany({ where: { id: { in: ids } } });
  }
  await prisma.tenant.deleteMany({ where: { id: TENANT } });
  // Limpa o diretório do teste para não poluir a próxima execução.
  await fs
    .rm(path.join(uploadRoot(), "tickets/orf"), {
      recursive: true,
      force: true,
    })
    .catch(() => {});
});

describe("tolerância", () => {
  it("arquivo recente SEM referência é protegido, nunca listado", async () => {
    // É o upload em andamento: gravado no volume, transação ainda aberta.
    const salvo = await gravarArquivo("recem.png");

    const r = await levantarOrfaos(DEFAULT_GRACE_HOURS);
    expect(r.orfaos.map((o) => o.filePath)).not.toContain(salvo.filePath);
    expect(r.recentesProtegidos).toBeGreaterThanOrEqual(1);
  });

  it("arquivo antigo SEM referência é listado como órfão", async () => {
    const salvo = await gravarArquivo("velho.png");
    await envelhecer(salvo.filePath, DEFAULT_GRACE_HOURS + 2);

    const r = await levantarOrfaos(DEFAULT_GRACE_HOURS);
    expect(r.orfaos.map((o) => o.filePath)).toContain(salvo.filePath);
  });

  it("recusa tolerância baixa demais em vez de obedecer", async () => {
    await expect(levantarOrfaos(MIN_GRACE_HOURS - 0.5)).rejects.toThrow(
      /baixa demais/i,
    );
  });
});

describe("referência", () => {
  it("arquivo COM referência nunca é órfão, por mais antigo que seja", async () => {
    const salvo = await gravarArquivo("comdono.png");
    await ticketCom(salvo);
    await envelhecer(salvo.filePath, DEFAULT_GRACE_HOURS * 10);

    const r = await levantarOrfaos(DEFAULT_GRACE_HOURS);
    expect(r.orfaos.map((o) => o.filePath)).not.toContain(salvo.filePath);
  });
});

describe("remoção", () => {
  it("apaga só os órfãos, preservando o que tem dono", async () => {
    const orfao = await gravarArquivo("orfao.png");
    const comDono = await gravarArquivo("comdono.png");
    await ticketCom(comDono);
    await envelhecer(orfao.filePath, DEFAULT_GRACE_HOURS + 2);
    await envelhecer(comDono.filePath, DEFAULT_GRACE_HOURS + 2);

    const r = await levantarOrfaos(DEFAULT_GRACE_HOURS);
    const removidos = await removerOrfaos(r);

    expect(removidos).toBeGreaterThanOrEqual(1);
    expect(await existe(orfao.filePath)).toBe(false);
    expect(await existe(comDono.filePath)).toBe(true);
  });

  it("confere DE NOVO antes de apagar: ticket nascido no meio é preservado", async () => {
    const salvo = await gravarArquivo("corrida.png");
    await envelhecer(salvo.filePath, DEFAULT_GRACE_HOURS + 2);

    const r = await levantarOrfaos(DEFAULT_GRACE_HOURS);
    expect(r.orfaos.map((o) => o.filePath)).toContain(salvo.filePath);

    // Entre levantar e remover, o ticket foi criado — a janela é pequena,
    // mas não é zero, e apagar aqui destruiria a evidência.
    await ticketCom(salvo);

    await removerOrfaos(r);
    expect(await existe(salvo.filePath)).toBe(true);
  });

  it("levantar NUNCA apaga — o relatório é só leitura", async () => {
    const salvo = await gravarArquivo("intacto.png");
    await envelhecer(salvo.filePath, DEFAULT_GRACE_HOURS + 2);

    await levantarOrfaos(DEFAULT_GRACE_HOURS);
    expect(await existe(salvo.filePath)).toBe(true);
  });
});
