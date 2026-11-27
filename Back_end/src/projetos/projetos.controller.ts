/**
 * NestJS do domínio projetos (PR 8.x).
 *
 * Controllers finos sobre `lib/projetos` (board, CRUD, documentos/anexos,
 * modelos .docx, geração de PDF/DOCX). Rotas Next em
 * `api/painel/projetos/**` foram removidas na Fase 11.
 * `API_NEST_PREFIXOS=/api/painel/projetos` ativa o Nest.
 *
 * Ordem das rotas importa: as estáticas (`modelos`, `documentos/...`) vêm
 * antes das parametrizadas por `:id`.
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
  Query,
  Res,
  UnsupportedMediaTypeException,
  UploadedFile,
  UseInterceptors,
} from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import type { Response } from "express";
import { BadRequestError, NotFoundError } from "@backend/lib/api";
import { UnauthorizedError } from "@backend/lib/api-errors";
import { getRequestPrincipal } from "@backend/lib/auth/request-principal";
import { formatFromQueryString } from "@backend/lib/documentos/format-options";
import {
  PROJECT_FLOW_IDS,
  getProjectDocuments,
  type ProjectFlowId,
} from "@backend/lib/projetos/config";
import { generateOfficialDocx } from "@backend/lib/projetos/docx";
import { DOC_FIELD_FALLBACKS } from "@backend/lib/projetos/field-aliases";
import {
  generateOfficialDocumentPdf,
  generateProjectPdf,
} from "@backend/lib/projetos/pdf";
import {
  addProjectDocument,
  createProject,
  deleteProjectDocument,
  getBoard,
  getProject,
  getProjectDocumentForDownload,
  listArchived,
  listProjectDocuments,
  listProjects,
  moveProject,
  softDeleteProject,
  updateProject,
} from "@backend/lib/projetos/repository";
import {
  createDocTemplate,
  deleteDocTemplate,
  listDocTemplates,
  resolveTemplateBytes,
} from "@backend/lib/projetos/templates-repo";
import type { Priority } from "@backend/lib/projetos/types";
import {
  createProjectSchema,
  moveProjectSchema,
  updateProjectSchema,
} from "@backend/lib/projetos/validation";
import { documentDownloadHeaders } from "@backend/lib/tickets/attachment-serving";
import { readUpload } from "@backend/lib/uploads/storage";

type ArquivoUpload = {
  buffer: Buffer;
  originalname?: string;
  mimetype?: string;
};

const MAX_BYTES = 15 * 1024 * 1024; // 15 MB por arquivo
const PRIORITIES: Priority[] = ["LOW", "MEDIUM", "HIGH", "URGENT"];
const DOCX_MIME =
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

/**
 * Envio direto dos bytes. `StreamableFile` falha no `instanceof` quando o
 * Nest 12 (ESM) roda sob `tsx` (CJS) e o arquivo sai serializado em JSON
 * (Bug-026). `@Res()` sem passthrough: o Nest não reenvia o retorno.
 */
function enviarBytes(
  res: Response,
  bytes: Uint8Array | Buffer,
  type: string,
  disposition: string,
) {
  const body = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);
  res
    .set({
      "Content-Type": type,
      "Content-Disposition": disposition,
      "Content-Length": String(body.length),
    })
    .send(body);
}

type Query_ = Record<string, unknown>;

/** Valor de query string só quando for um texto (ignora `?a=1&a=2`). */
function texto(v: unknown): string | undefined {
  return typeof v === "string" ? v : undefined;
}

function paraWebFile(file: ArquivoUpload): File {
  return new File(
    [new Uint8Array(file.buffer)],
    file.originalname || "arquivo",
    { type: file.mimetype || "application/octet-stream" },
  );
}

function nomeSeguro(base: string, max: number): string {
  return base
    .normalize("NFKD")
    .replace(/[^\w.-]+/g, "_")
    .slice(0, max);
}

@Controller("api/painel/projetos")
export class ProjetosController {
  private async usuarioAutenticado() {
    const user = await getRequestPrincipal();
    if (!user?.id) throw new UnauthorizedError();
    return user;
  }

  // ── Coleção ────────────────────────────────────────────────────────

  /** ?view=archive | ?view=table (+filtros) | board (?flow=, padrão gd). */
  @Get()
  async listar(@Query() query: Query_) {
    await this.usuarioAutenticado();
    const view = texto(query.view);
    const flowParam = texto(query.flow);
    const flow = PROJECT_FLOW_IDS.includes(flowParam as ProjectFlowId)
      ? (flowParam as ProjectFlowId)
      : undefined;

    if (view === "archive") {
      const groups = await listArchived();
      return { groups };
    }

    if (view === "table") {
      const priorityParam = texto(query.priority);
      const projects = await listProjects({
        q: texto(query.q)?.trim() || undefined,
        flow,
        serviceType: texto(query.serviceType)?.trim() || undefined,
        concessionaria: texto(query.concessionaria)?.trim() || undefined,
        priority: PRIORITIES.includes(priorityParam as Priority)
          ? (priorityParam as Priority)
          : undefined,
      });
      return { projects };
    }

    const board = await getBoard(flow ?? "gd");
    return { board };
  }

  @Post()
  @HttpCode(201)
  async criar(@Body() body: unknown) {
    const user = await this.usuarioAutenticado();
    const parsed = createProjectSchema.parse(body ?? {});
    const project = await createProject(parsed, user.id);
    return { project };
  }

  // ── Modelos .docx (estático: antes de `:id`) ───────────────────────

  @Get("modelos")
  async listarModelos(@Query() query: Query_) {
    await this.usuarioAutenticado();
    const templates = await listDocTemplates({
      docId: texto(query.docId) || undefined,
    });
    return { templates };
  }

  @Post("modelos")
  @HttpCode(201)
  @UseInterceptors(FileInterceptor("file", { limits: { fileSize: MAX_BYTES } }))
  async enviarModelo(
    @UploadedFile() file: ArquivoUpload | undefined,
    @Body() body: Record<string, unknown> | undefined,
  ) {
    const user = await this.usuarioAutenticado();
    const docId = String(body?.docId || "").slice(0, 60);
    const concessionaria = body?.concessionaria
      ? String(body.concessionaria).slice(0, 60)
      : null;
    const label = body?.label ? String(body.label) : null;

    if (!docId) throw new BadRequestError("Documento (docId) é obrigatório.");
    if (!file?.buffer?.length) {
      throw new BadRequestError("Arquivo ausente ou vazio.");
    }
    const isDocx =
      file.mimetype === DOCX_MIME ||
      (file.originalname ?? "").toLowerCase().endsWith(".docx");
    if (!isDocx) {
      // O Next responde 415 aqui; o HttpErrorFilter mantém o status e `{ error }`.
      throw new UnsupportedMediaTypeException(
        "Envie um arquivo .docx (modelo do Word com as tags).",
      );
    }

    const template = await createDocTemplate(
      paraWebFile(file),
      docId,
      concessionaria,
      label,
      user.id,
    );
    return { template };
  }

  @Delete("modelos/:id")
  async apagarModelo(@Param("id") id: string) {
    await this.usuarioAutenticado();
    await deleteDocTemplate(id);
    return { ok: true };
  }

  // ── Anexos por documentoId (estático: antes de `:id`) ──────────────

  @Get("documentos/:docId/download")
  async baixarAnexo(@Param("docId") docId: string, @Res() res: Response) {
    await this.usuarioAutenticado();
    const found = await getProjectDocumentForDownload(docId);
    if (!found?.doc.filePath) {
      throw new NotFoundError("Documento não encontrado");
    }
    const buf = await readUpload(found.doc.filePath);
    const fileName = found.doc.fileName || "arquivo";
    // SEC-008: tipo e `inline` decididos pelos bytes, nunca pelo `mimeType`
    // que o navegador declarou no upload.
    res.set(documentDownloadHeaders(fileName, buf)).send(buf);
  }

  @Delete("documentos/:docId")
  async apagarAnexo(@Param("docId") docId: string) {
    await this.usuarioAutenticado();
    await deleteProjectDocument(docId);
    return { ok: true };
  }

  // ── Projeto por id ─────────────────────────────────────────────────

  @Get(":id")
  async ler(@Param("id") id: string) {
    await this.usuarioAutenticado();
    const project = await getProject(id);
    if (!project) throw new NotFoundError("Projeto não encontrado");
    return { project };
  }

  @Patch(":id")
  async atualizar(@Param("id") id: string, @Body() body: unknown) {
    await this.usuarioAutenticado();
    const parsed = updateProjectSchema.parse(body ?? {});
    const project = await updateProject(id, parsed);
    return { project };
  }

  @Delete(":id")
  async apagar(@Param("id") id: string) {
    await this.usuarioAutenticado();
    await softDeleteProject(id);
    return { ok: true };
  }

  @Patch(":id/mover")
  async mover(@Param("id") id: string, @Body() body: unknown) {
    await this.usuarioAutenticado();
    const parsed = moveProjectSchema.parse(body ?? {});
    await moveProject(id, parsed.stage, parsed.position, parsed.reworkReason);
    return { ok: true };
  }

  @Get(":id/documentos")
  async listarAnexos(@Param("id") id: string) {
    await this.usuarioAutenticado();
    const documents = await listProjectDocuments(id);
    return { documents };
  }

  @Post(":id/documentos")
  @HttpCode(201)
  @UseInterceptors(FileInterceptor("file", { limits: { fileSize: MAX_BYTES } }))
  async enviarAnexo(
    @Param("id") id: string,
    @UploadedFile() file: ArquivoUpload | undefined,
    @Body() body: Record<string, unknown> | undefined,
  ) {
    await this.usuarioAutenticado();
    if (!file?.buffer?.length) {
      throw new BadRequestError("Arquivo ausente ou vazio.");
    }
    const kind = String(body?.kind || "anexo").slice(0, 60);
    const label = body?.label ? String(body.label) : undefined;
    const document = await addProjectDocument(
      id,
      paraWebFile(file),
      kind,
      label,
    );
    return { document };
  }

  @Get(":id/pdf")
  async resumoPdf(
    @Param("id") id: string,
    @Query() query: Query_,
    @Res() res: Response,
  ) {
    await this.usuarioAutenticado();
    const project = await getProject(id);
    if (!project) throw new NotFoundError("Projeto não encontrado");

    const sp = new URLSearchParams();
    for (const [k, v] of Object.entries(query)) {
      const t = texto(v);
      if (t !== undefined) sp.set(k, t);
    }
    const bytes = await generateProjectPdf(project, formatFromQueryString(sp));
    const safe = nomeSeguro(project.code || project.title || "projeto", 60);
    enviarBytes(
      res,
      Buffer.from(bytes),
      "application/pdf",
      `inline; filename="resumo-${safe}.pdf"`,
    );
  }

  /** ?format=pdf → o modelo oficial preenchido, em PDF; senão .docx. */
  @Get(":id/docx/:docId")
  async documentoOficial(
    @Param("id") id: string,
    @Param("docId") docId: string,
    @Query() query: Query_,
    @Res() res: Response,
  ) {
    await this.usuarioAutenticado();
    const wantPdf = texto(query.format) === "pdf";

    const project = await getProject(id);
    if (!project) throw new NotFoundError("Projeto não encontrado");

    const doc = getProjectDocuments(
      project.serviceType,
      project.concessionaria,
    ).find((d) => d.id === docId);
    if (!doc) throw new NotFoundError("Documento não aplicável a este projeto");

    const safe = nomeSeguro(project.code || project.title || "projeto", 50);

    // Mescla com fallback: campos vazios herdam do projeto principal.
    const own = (project.data?.[docId] as Record<string, unknown>) ?? {};
    const fallback = DOC_FIELD_FALLBACKS[docId] ?? {};
    const bag: Record<string, unknown> = { ...own };
    for (const [docKey, projKey] of Object.entries(fallback)) {
      if (bag[docKey] === undefined || bag[docKey] === "") {
        const v = project.data?.[projKey];
        if (v !== undefined && v !== "") bag[docKey] = v;
      }
    }

    const templateBytes = await resolveTemplateBytes(
      doc,
      project.concessionaria,
    );
    if (!templateBytes) {
      throw new NotFoundError(
        "Nenhum modelo .docx disponível para este documento.",
      );
    }

    if (wantPdf) {
      const bytes = await generateOfficialDocumentPdf(
        doc,
        bag,
        templateBytes,
        project.title,
      );
      enviarBytes(
        res,
        Buffer.from(bytes),
        "application/pdf",
        `attachment; filename="${docId}-${safe}.pdf"`,
      );
      return;
    }

    const bytes = generateOfficialDocx(doc, bag, templateBytes);
    enviarBytes(
      res,
      Buffer.from(bytes),
      DOCX_MIME,
      `attachment; filename="${docId}-${safe}.docx"`,
    );
  }
}
