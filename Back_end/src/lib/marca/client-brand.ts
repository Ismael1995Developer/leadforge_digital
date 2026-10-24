/**
 * Identidade visual OPCIONAL de um Client — logo secundário usado no
 * co-branding de comunicações (proposta/contrato/cobrança). Mesmo formato de
 * `marca/repository.ts` (data URI no banco, upsert por chave única), mas por
 * Client em vez de por Space (`ClientBrand`, migration `client_brand`).
 *
 * Duas diferenças deliberadas em relação a `marca/repository.ts`:
 *
 * 1. **Tipo real, não só declarado.** `upsertLogo` (Space) confere só o
 *    prefixo do data URI — nunca abre os bytes. Aqui a assinatura é
 *    verificada (`verifySignature`, mesmo primitivo dos anexos de Tickets):
 *    um `.png` que na verdade é outra coisa é recusado na entrada.
 * 2. **Sem SVG.** SVG não tem assinatura de magic bytes verificável (é XML),
 *    então promessa de "tipo real" e SVG não convivem — este módulo aceita
 *    só raster (PNG/JPG/WEBP).
 *
 * Autorização e isolamento por tenant/espaço são os do próprio Client
 * (`getClient`, `clientes/repository.ts`): nunca uma segunda regra paralela.
 * A leitura pública (`getClientLogoForEmbedding`) é a exceção deliberada —
 * ver a nota na função.
 */

import { prisma } from "@backend/lib/prisma";
import { BadRequestError, NotFoundError } from "@backend/lib/api";
import { getClient } from "@backend/lib/clientes/repository";
// Primitivo de validação de bytes é genérico (nenhuma dependência de
// Tickets dentro dele) — mora ali porque nasceu para anexo de chamado, mas
// reutilizável. Duplicar a tabela de assinaturas aqui seria exatamente o
// "helper duplicado" que o projeto proíbe.
import { verifySignature } from "@backend/lib/tickets/file-signature";

const TENANT_ID = "leadforge";

/** Mesmo teto de SpaceBrand — logo é pequeno por natureza. */
export const CLIENT_LOGO_MAX_BYTES = 256 * 1024;

const LOGO_MIME_TO_EXT: Record<string, string> = {
  "image/png": ".png",
  "image/jpeg": ".jpg",
  "image/webp": ".webp",
};

const DATA_URI_RE = /^data:(image\/[^;]+);base64,(.+)$/;

/** Decodifica e valida (formato, tamanho, tipo real) — nunca grava sozinha. */
function decodeAndValidateLogo(dataUri: string): void {
  const match = dataUri.match(DATA_URI_RE);
  if (!match) {
    throw new BadRequestError(
      "Formato inválido. Envie uma imagem PNG, JPG ou WEBP.",
    );
  }
  const [, mime, b64] = match;
  const ext = LOGO_MIME_TO_EXT[mime];
  if (!ext) {
    throw new BadRequestError(
      "Tipo não aceito para logo de cliente. Envie PNG, JPG ou WEBP — SVG não é aceito aqui (sem assinatura de conteúdo verificável).",
    );
  }

  const buffer = Buffer.from(b64, "base64");
  if (buffer.length === 0) {
    throw new BadRequestError("Arquivo vazio.");
  }
  if (buffer.length > CLIENT_LOGO_MAX_BYTES) {
    throw new BadRequestError(
      `Imagem excede o limite de ${CLIENT_LOGO_MAX_BYTES / 1024} KB (recebido: ${Math.round(buffer.length / 1024)} KB).`,
    );
  }

  // Tipo REAL: os primeiros bytes precisam bater com o formato que o mime
  // declarou. É a mesma checagem que protege anexo de Ticket.
  const verdict = verifySignature(
    `logo${ext}`,
    buffer.subarray(0, Math.min(buffer.length, 64)),
  );
  if (!verdict.ok) {
    throw new BadRequestError(
      "A imagem enviada não é um arquivo real do tipo declarado. Reenvie o arquivo original.",
    );
  }
}

/**
 * Envia (ou substitui) o logo do cliente ativo no tenant/espaço da sessão.
 * `getClient` já nega cliente de outro tenant/espaço com o mesmo
 * "Cliente não encontrado" de sempre — nunca uma segunda checagem paralela.
 */
export async function upsertClientLogo(
  clientId: string,
  logoDataUri: string,
): Promise<void> {
  decodeAndValidateLogo(logoDataUri); // valida ANTES de qualquer escrita

  const client = await getClient(clientId);
  if (!client) throw new NotFoundError("Cliente não encontrado");

  await prisma.clientBrand.upsert({
    where: { clientId },
    create: { tenantId: TENANT_ID, clientId, logoData: logoDataUri },
    update: { logoData: logoDataUri },
  });
}

/** Remove o logo do cliente. Idempotente — cliente sem logo não é erro. */
export async function deleteClientLogo(clientId: string): Promise<void> {
  const client = await getClient(clientId);
  if (!client) throw new NotFoundError("Cliente não encontrado");

  // Ausência da linha é um no-op, mas erro real do banco precisa subir.
  // `updateMany` preserva a idempotência sem engolir indisponibilidade.
  await prisma.clientBrand.updateMany({
    where: { clientId, tenantId: TENANT_ID },
    data: { logoData: null },
  });
}

/** Para o painel: autenticado, isolado por tenant + espaço ativo. */
export async function getClientLogoForPanel(
  clientId: string,
): Promise<string | null> {
  const client = await getClient(clientId);
  if (!client) throw new NotFoundError("Cliente não encontrado");

  const row = await prisma.clientBrand.findUnique({
    where: { clientId },
    select: { logoData: true },
  });
  return row?.logoData ?? null;
}

/**
 * Para embutir num `<img>` (e-mail ou servir publicamente) — SEM sessão,
 * então sem espaço ativo pra conferir. Filtra só tenant + soft-delete, o
 * MESMO padrão de `getClientCaseImagePath` (clientes/repository.ts): usar
 * `getClient` aqui cairia no espaço padrão da sessão ausente (`marketing`) e
 * um cliente de outro espaço nunca encontraria o próprio logo.
 *
 * O `clientId` já foi resolvido por quem chama (a Proposal/Contract/Invoice
 * já carregada, ou a rota pública por id não-sequencial) — este ponto só
 * decide "esta conta pode ver este cliente", nunca "qual é o espaço certo".
 */
export async function getClientLogoForEmbedding(
  clientId: string,
): Promise<string | null> {
  const client = await prisma.client.findFirst({
    where: { id: clientId, tenantId: TENANT_ID, deletedAt: null },
    select: { id: true },
  });
  if (!client) return null;

  const row = await prisma.clientBrand.findUnique({
    where: { clientId },
    select: { logoData: true },
  });
  return row?.logoData ?? null;
}
