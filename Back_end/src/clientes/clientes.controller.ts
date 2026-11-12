/**
 * NestJS do domínio clientes — cadastro e ficha (fase 8).
 *
 * Controller fino sobre `lib/clientes`, `lib/cobranca`, `lib/marca/client-brand`,
 * `lib/planejamento-editorial` (documentos), `lib/calendario-editorial`
 * (publicações) e `lib/ciclo-vida` (recorrência). Rotas Next em
 * `api/painel/clientes/**` foram removidas na Fase 11.
 * `API_NEST_PREFIXOS=/api/painel/clientes` ativa o Nest.
 *
 * Os demais controllers do domínio (`clientes-integracoes`, `clientes-ia`,
 * `clientes-planejamento`, `clientes-calendario`) compartilham o prefixo;
 * nenhuma rota estática colide com `:id` (cada segmento extra é literal).
 */

import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Res,
  UploadedFile,
  UseInterceptors,
} from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import type { Response } from "express";
import { z } from "zod";
import { BadRequestError, NotFoundError } from "@backend/lib/api";
import { setClientBillingBlock } from "@backend/lib/cobranca";
import {
  getClientOverview,
  listClientContracts,
  listClientDeals,
  listClientInvoices,
  listClientMeetings,
  listClientProposals,
  listClientTasks,
} from "@backend/lib/clientes/comercial";
import { CLIENT_COMERCIAL_SECTIONS } from "@backend/lib/clientes/comercial.types";
import {
  CLIENT_IMPORT_TEMPLATE,
  CLIENT_IMPORT_TEMPLATE_FILENAME,
  parseClientImportBuffer,
} from "@backend/lib/clientes/import";
import {
  createClient,
  getClient,
  importClients,
  listClientOptions,
  listClientOptionsSearch,
  listClients,
  removeClientCaseImage,
  setClientCaseImage,
  softDeleteClient,
  updateClient,
} from "@backend/lib/clientes/repository";
import type { ClientStatus } from "@backend/lib/clientes/types";
import {
  createClientSchema,
  updateClientSchema,
} from "@backend/lib/clientes/validation";
import { listPublicacoes } from "@backend/lib/calendario-editorial/repository";
import { getClientRecurrenceView } from "@backend/lib/ciclo-vida/recorrencia-view";
import {
  deleteClientLogo,
  getClientLogoForPanel,
  upsertClientLogo,
} from "@backend/lib/marca/client-brand";
import {
  getClientDocumentOrThrow,
  listClientDocuments,
} from "@backend/lib/planejamento-editorial/repository";
import { prisma } from "@backend/lib/prisma";
import { getActiveSpace } from "@backend/lib/spaces/server";
import { getCurrentTenantId } from "@backend/lib/tenant/context";
import { readUpload } from "@backend/lib/uploads/storage";
import {
  type ArquivoUpload,
  type Query_,
  paraWebFile,
  respostaInvalida,
  texto,
  usuarioAutenticado,
} from "./clientes.http";

const VALID_STATUS: ClientStatus[] = [
  "LEAD",
  "NEGOTIATION",
  "ACTIVE",
  "PAUSED",
  "CANCELLED",
];

// A lib valida tipo e tamanho (JPG/PNG/WEBP, máx. 5MB → 400 amigável); o teto
// do multer só protege a memória e fica acima disso para a lib responder.
const CASE_IMAGE_UPLOAD_LIMIT = 10 * 1024 * 1024;
const CLIENT_IMPORT_UPLOAD_LIMIT = 2 * 1024 * 1024;

const bloqueioSchema = z.object({ blocked: z.boolean() });

// `section`/`page` sempre validados por allowlist/Zod — nunca interpolados em
// query. `page` tem teto (paginação offset é abuso de recurso); `pageSize`
// nunca vem do browser. Mesmo contrato de `clientes/[id]/comercial` no Next.
const MAX_PAGE = 1000;
const comercialQuerySchema = z.object({
  section: z.enum(CLIENT_COMERCIAL_SECTIONS).default("overview"),
  page: z.coerce.number().int().min(1).max(MAX_PAGE).default(1),
});

@Controller("api/painel/clientes")
export class ClientesController {
  // ── Coleção ────────────────────────────────────────────────────────

  /** `?all=1` (todos, id+nome) | `?options=1[&q=]` (limitado) | lista paginada. */
  @Get()
  async listar(@Query() query: Query_) {
    await usuarioAutenticado();

    if (texto(query.all) === "1") {
      const clients = await listClientOptions();
      return { clients };
    }
    if (texto(query.options) === "1") {
      const clients = await listClientOptionsSearch(
        texto(query.q)?.trim() || undefined,
      );
      return { clients };
    }

    const statusParam = texto(query.status);
    const status = VALID_STATUS.includes(statusParam as ClientStatus)
      ? (statusParam as ClientStatus)
      : undefined;
    return listClients({
      q: texto(query.q)?.trim() || undefined,
      status,
      segment: texto(query.segment)?.trim() || undefined,
      page: Math.max(1, Number(texto(query.page)) || 1),
    });
  }

  @Post()
  async criar(@Body() body: unknown) {
    const user = await usuarioAutenticado();
    const parsed = createClientSchema.parse(body);
    const client = await createClient(parsed, user.id);
    return { client };
  }

  @Get("import/template")
  async modeloImportacao(@Res() res: Response) {
    await usuarioAutenticado();
    // Envio direto dos bytes: `StreamableFile` falha no `instanceof` quando o
    // Nest 12 (ESM) roda sob `tsx` (CJS) e sai serializado em JSON (Bug-026).
    res
      .set({
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${CLIENT_IMPORT_TEMPLATE_FILENAME}"`,
      })
      .send(Buffer.from(CLIENT_IMPORT_TEMPLATE, "utf8"));
  }

  @Post("import")
  @UseInterceptors(
    FileInterceptor("file", {
      limits: { fileSize: CLIENT_IMPORT_UPLOAD_LIMIT },
    }),
  )
  async importar(@UploadedFile() file: ArquivoUpload | undefined) {
    const user = await usuarioAutenticado();
    if (!file?.buffer?.length) {
      throw new BadRequestError(
        "Envie um arquivo CSV, Excel (.xlsx) ou XML com os clientes.",
      );
    }
    const rows = parseClientImportBuffer(
      file.buffer,
      file.originalname || "clientes.csv",
    );
    const validRows = [];
    const errors: string[] = [];
    for (const row of rows) {
      const parsed = createClientSchema.safeParse(row.data);
      if (parsed.success) {
        validRows.push({ line: row.line, data: parsed.data });
      } else {
        errors.push(
          `Linha ${row.line}: ${parsed.error.issues
            .map((issue) => issue.message)
            .join(", ")}`,
        );
      }
    }
    if (validRows.length === 0) {
      throw new BadRequestError(
        errors[0] ?? "Nenhum cliente válido encontrado na planilha.",
      );
    }
    const result = await importClients(validRows, user.id);
    return {
      result: {
        ...result,
        skipped: result.skipped + errors.length,
        errors: [...errors, ...result.errors],
      },
    };
  }

  // ── Cliente por id (sub-recursos de um segmento) ───────────────────

  @Get(":id")
  async ler(@Param("id") id: string) {
    await usuarioAutenticado();
    const client = await getClient(id);
    if (!client) throw new NotFoundError("Cliente não encontrado");
    return { client };
  }

  @Patch(":id")
  async atualizar(@Param("id") id: string, @Body() body: unknown) {
    await usuarioAutenticado();
    const parsed = updateClientSchema.parse(body);
    const client = await updateClient(id, parsed);
    return { client };
  }

  @Delete(":id")
  async apagar(@Param("id") id: string) {
    await usuarioAutenticado();
    await softDeleteClient(id);
    return { ok: true };
  }

  /** Bloqueio/desbloqueio manual por inadimplência (override do painel). */
  @Post(":id/bloqueio")
  @HttpCode(200)
  async bloquear(@Param("id") id: string, @Body() body: unknown) {
    await usuarioAutenticado();
    const { blocked } = bloqueioSchema.parse(body);
    await setClientBillingBlock(id, blocked);
    return { ok: true, blocked };
  }

  /**
   * Ficha comercial: endpoint único; `overview` + listas paginadas por seção.
   * Autorização (Client-âncora, tenant/space, `showCrm`) vive nas libs.
   */
  @Get(":id/comercial")
  async comercial(
    @Param("id") id: string,
    @Query() query: Query_,
    @Res({ passthrough: true }) res: Response,
  ) {
    await usuarioAutenticado();
    const parsed = comercialQuerySchema.safeParse({
      section: texto(query.section),
      page: texto(query.page),
    });
    if (!parsed.success) {
      return respostaInvalida(
        res,
        "Parâmetros inválidos.",
        parsed.error.issues,
      );
    }
    const { section, page } = parsed.data;

    switch (section) {
      case "overview":
        return { overview: await getClientOverview(id) };
      case "deals":
        return listClientDeals(id, page);
      case "proposals":
        return listClientProposals(id, page);
      case "contracts":
        return listClientContracts(id, page);
      case "invoices":
        return listClientInvoices(id, page);
      case "tasks":
        return listClientTasks(id, page);
      case "meetings":
        return listClientMeetings(id, page);
      default:
        res.status(400);
        return { error: "Seção inválida." };
    }
  }

  /** Status da recorrência + próxima cobrança (somente leitura). */
  @Get(":id/recorrencia")
  async recorrencia(@Param("id") id: string) {
    await usuarioAutenticado();
    const [tenantId, space] = await Promise.all([
      getCurrentTenantId(),
      getActiveSpace(),
    ]);
    if (!space.showCrm) throw new NotFoundError("Cliente não encontrado.");
    const client = await prisma.client.findFirst({
      where: { id, tenantId, space: space.id, deletedAt: null },
      select: { id: true },
    });
    if (!client) throw new NotFoundError("Cliente não encontrado.");
    return {
      recurrence: await getClientRecurrenceView({
        tenantId,
        space: space.id,
        clientId: client.id,
      }),
    };
  }

  /** Histórico de publicação orgânica (APROVADO e PUBLICADO). */
  @Get(":id/publicacoes")
  async publicacoes(@Param("id") id: string) {
    await usuarioAutenticado();
    return listPublicacoes(id);
  }

  // ── Foto de case (multipart) ───────────────────────────────────────

  @Post(":id/case-imagem")
  @HttpCode(200)
  @UseInterceptors(
    FileInterceptor("file", { limits: { fileSize: CASE_IMAGE_UPLOAD_LIMIT } }),
  )
  async enviarCaseImagem(
    @Param("id") id: string,
    @UploadedFile() file: ArquivoUpload | undefined,
  ) {
    await usuarioAutenticado();
    if (!file) throw new BadRequestError("Envie uma imagem.");
    const client = await setClientCaseImage(id, paraWebFile(file));
    return { client };
  }

  @Delete(":id/case-imagem")
  async removerCaseImagem(@Param("id") id: string) {
    await usuarioAutenticado();
    const client = await removeClientCaseImage(id);
    return { client };
  }

  // ── Logo de identidade visual do cliente ───────────────────────────

  @Get(":id/marca")
  async lerMarca(@Param("id") id: string) {
    await usuarioAutenticado();
    const logoData = await getClientLogoForPanel(id);
    return { hasLogo: !!logoData, logoData };
  }

  @Put(":id/marca")
  async gravarMarca(
    @Param("id") id: string,
    @Body() body: { logoData?: unknown } | undefined,
  ) {
    await usuarioAutenticado();
    const logoData = body?.logoData;
    if (!logoData || typeof logoData !== "string") {
      throw new BadRequestError("Envie logoData (data URI base64).");
    }
    await upsertClientLogo(id, logoData);
    return { ok: true };
  }

  @Delete(":id/marca")
  async apagarMarca(@Param("id") id: string) {
    await usuarioAutenticado();
    await deleteClientLogo(id);
    return { ok: true };
  }

  // ── Documentos do cliente (área "Arquivos") ────────────────────────

  @Get(":id/documentos")
  async listarDocumentos(@Param("id") id: string) {
    await usuarioAutenticado();
    const documents = await listClientDocuments(id);
    return { documents };
  }

  @Get(":id/documentos/:docId/download")
  async baixarDocumento(
    @Param("id") id: string,
    @Param("docId") docId: string,
    @Res() res: Response,
  ) {
    await usuarioAutenticado();
    const doc = await getClientDocumentOrThrow(id, docId);
    const buf = await readUpload(doc.filePath);
    // Envio direto dos bytes: `StreamableFile` falha no `instanceof` quando o
    // Nest 12 (ESM) roda sob `tsx` (CJS) e sai serializado em JSON (Bug-026).
    res
      .set({
        "Content-Type": doc.mimeType || "application/octet-stream",
        "Content-Disposition": `attachment; filename="${encodeURIComponent(doc.fileName)}"`,
        "Content-Length": String(buf.length),
      })
      .send(buf);
  }
}
