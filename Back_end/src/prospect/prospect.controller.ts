/**
 * NestJS do domínio prospect (Fase 9).
 *
 * Controllers finos sobre `lib/prospect/scrape/*`. Rotas Next em
 * `api/painel/prospect/**` foram removidas na Fase 11.
 * `API_NEST_PREFIXOS=/api/painel/prospect` ativa o Nest.
 *
 * Ordem: literais (`excluir-falhas`, `import`, `cancel`) antes de `:id`.
 */

import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
} from "@nestjs/common";
import { NotFoundError } from "@backend/lib/api";
import { ForbiddenError, UnauthorizedError } from "@backend/lib/api-errors";
import { getRequestPrincipal } from "@backend/lib/auth/request-principal";
import {
  importAllScrapeJobsToCrm,
  importScrapeCompaniesToCrm,
  importScrapeJobToCrm,
} from "@backend/lib/prospect/scrape/import";
import {
  archiveProspectSearch,
  createScrapeJob,
  deleteFailedProspectSearches,
  deleteProspectSearch,
  getScrapeJob,
  listProspectSearches,
  listScrapeCompanies,
  listScrapeJobs,
  requestCancelScrapeJob,
  restoreProspectSearch,
} from "@backend/lib/prospect/scrape/repository";
import {
  createScrapeJobSchema,
  deleteFailedSearchesSchema,
  importScrapeCompaniesSchema,
} from "@backend/lib/prospect/scrape/validation";

@Controller("api/painel/prospect")
export class ProspectController {
  private async usuarioAutenticado() {
    const user = await getRequestPrincipal();
    if (!user?.id) throw new UnauthorizedError();
    return user;
  }

  /** Admin de painel — chave de API nunca passa (paridade com `requireAdmin`). */
  private async adminDaSessao() {
    const user = await this.usuarioAutenticado();
    if (user.via === "api-key" || user.role !== "admin") {
      throw new ForbiddenError();
    }
    return user;
  }

  // ── searches ──────────────────────────────────────────────────────────────

  @Get("searches")
  async listarPesquisas(
    @Query("includeArchived") includeArchived?: string,
    @Query("page") pageParam?: string,
  ) {
    await this.usuarioAutenticado();
    const page = Math.max(1, Number(pageParam) || 1);
    return listProspectSearches({
      includeArchived: includeArchived === "1",
      page,
    });
  }

  @Post("searches/excluir-falhas")
  async excluirFalhas(@Body() body: unknown) {
    const user = await this.adminDaSessao();
    const { ids } = deleteFailedSearchesSchema.parse(body ?? {});
    return deleteFailedProspectSearches(ids, user.id);
  }

  @Delete("searches/:id")
  async excluirPesquisa(@Param("id") id: string) {
    const user = await this.adminDaSessao();
    return deleteProspectSearch(id, user.id);
  }

  @Post("searches/:id/archive")
  async arquivarPesquisa(@Param("id") id: string) {
    await this.usuarioAutenticado();
    const search = await archiveProspectSearch(id);
    return { search };
  }

  @Post("searches/:id/restore")
  async restaurarPesquisa(@Param("id") id: string) {
    await this.usuarioAutenticado();
    const search = await restoreProspectSearch(id);
    return { search };
  }

  // ── scrape-jobs ───────────────────────────────────────────────────────────

  @Get("scrape-jobs")
  async listarJobs(
    @Query("searchId") searchId?: string,
    @Query("page") pageParam?: string,
  ) {
    await this.usuarioAutenticado();
    const page = Math.max(1, Number(pageParam) || 1);
    return listScrapeJobs({
      searchId: searchId?.trim() || undefined,
      page,
    });
  }

  @Post("scrape-jobs")
  @HttpCode(201)
  async criarJob(@Body() body: unknown) {
    const user = await this.usuarioAutenticado();
    const parsed = createScrapeJobSchema.parse(body ?? {});
    const job = await createScrapeJob(parsed, user.id);
    return { job };
  }

  @Get("scrape-jobs/:id")
  async lerJob(@Param("id") id: string) {
    await this.usuarioAutenticado();
    const job = await getScrapeJob(id);
    if (!job) throw new NotFoundError("Job não encontrado.");
    return { job };
  }

  @Post("scrape-jobs/:id/cancel")
  async cancelarJob(@Param("id") id: string) {
    const user = await this.usuarioAutenticado();
    const job = await requestCancelScrapeJob(id, user.id);
    return { job };
  }

  // ── companies ─────────────────────────────────────────────────────────────

  @Get("companies")
  async listarEmpresas(
    @Query("jobId") jobId?: string,
    @Query("searchId") searchId?: string,
  ) {
    await this.usuarioAutenticado();
    const companies = await listScrapeCompanies({
      jobId: jobId?.trim() || undefined,
      searchId: searchId?.trim() || undefined,
    });
    return { companies };
  }

  @Post("companies/import")
  async importarEmpresas(@Body() body: unknown) {
    const user = await this.usuarioAutenticado();
    const parsed = importScrapeCompaniesSchema.parse(body ?? {});
    const results = parsed.all
      ? await importAllScrapeJobsToCrm(user.id)
      : parsed.jobId
        ? await importScrapeJobToCrm(parsed.jobId, user.id)
        : await importScrapeCompaniesToCrm(parsed.companyIds ?? [], user.id);
    return { results };
  }
}
