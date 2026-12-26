/**
 * Convênios do SaaS no painel da agência (Feature-078). Administrador Master
 * com 2FA em todas as rotas. OAB e CPF digitados aqui só são comparados com o
 * HMAC gravado: não são guardados nem devolvidos (por isso vão no corpo de um
 * POST, nunca na URL).
 */

import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  Res,
  UploadedFile,
  UseInterceptors,
} from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import type { Response } from "express";
import type { ZodType } from "zod";
import { BadRequestError, NotFoundError } from "@backend/lib/api";
import { recordActivity } from "@backend/lib/auditoria/repository";
import {
  paraWebFile,
  type ArquivoUpload,
} from "@backend/clientes/clientes.http";
import { requireMasterAdmin } from "@backend/lib/auth-guard";
import { prisma } from "@backend/lib/prisma";
import {
  approveRedemption,
  checkRedemption,
  createAgreement,
  getAgreement,
  listAgreements,
  listRedemptions,
  rejectRedemption,
  setRedemptionBenefit,
  updateAgreement,
} from "@backend/lib/saas-agreements/admin";
import {
  AGREEMENT_DOCUMENT_MAX_BYTES,
  AGREEMENT_LOGO_MAX_BYTES,
  readAgreementFile,
  saveAgreementFile,
  type AgreementFileKind,
} from "@backend/lib/saas-agreements/files";
import {
  agreementResults,
  resultsTable,
} from "@backend/lib/saas-agreements/results";
import {
  AGENCY_CRM_SPACE,
  AGENCY_CRM_TENANT_ID,
} from "@backend/lib/saas-crm/agency";
import { buildExportFile } from "@backend/lib/shared/table-export";
import {
  agreementCreateSchema,
  agreementResultsQuerySchema,
  agreementUpdateSchema,
  redemptionBenefitSchema,
  redemptionCheckSchema,
  redemptionFilterSchema,
  redemptionRejectSchema,
} from "@backend/lib/saas-agreements/validation";

function idOr404(id: string): string {
  if (!/^[a-z0-9]{20,32}$/.test(id)) throw new NotFoundError("inexistente");
  return id;
}

function parse<T>(schema: ZodType<T>, body: unknown): T {
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    throw new BadRequestError(
      parsed.error.issues.find((i) => i.code === "custom")?.message ??
        "dados inválidos",
    );
  }
  return parsed.data;
}

@Controller("api/painel/saas/convenios")
export class SaasAgreementsController {
  @Get()
  async listar() {
    await requireMasterAdmin();
    return listAgreements(prisma);
  }

  @Post()
  @HttpCode(201)
  async criar(@Body() body: unknown) {
    const actor = await requireMasterAdmin();
    return createAgreement(
      prisma,
      actor.id,
      parse(agreementCreateSchema, body),
    );
  }

  /** Feature-079: indicadores por período de adesão, convênio e categoria. */
  @Get("resultados")
  async resultados(@Query() query: unknown) {
    await requireMasterAdmin();
    return agreementResults(prisma, parse(agreementResultsQuerySchema, query));
  }

  /** Totais por convênio; nenhum dado de cliente. */
  @Get("exportar")
  async exportar(@Query() query: unknown, @Res() res: Response) {
    const actor = await requireMasterAdmin();
    const { formato = "csv", ...filters } = parse(
      agreementResultsQuerySchema,
      query,
    );
    const file = buildExportFile(
      resultsTable(await agreementResults(prisma, filters)),
      formato,
      "convenios-legispro",
      "Convênios",
    );
    await recordActivity({
      tenantId: AGENCY_CRM_TENANT_ID,
      userId: actor.id,
      actorName: actor.name,
      space: AGENCY_CRM_SPACE,
      type: "REPORT_EXPORTED",
      module: "relatorios",
      entity: "SaasPartnerAgreement",
      entityId: filters.convenio ?? "todos",
      changes: [{ field: "formato", from: null, to: formato }],
    });
    res
      .set({
        "Content-Type": file.contentType,
        "Content-Disposition": `attachment; filename="${file.fileName}"`,
        "Cache-Control": "no-store, private",
      })
      .send(Buffer.from(file.body));
  }

  @Get("adesoes")
  async adesoes(@Query() query: unknown) {
    await requireMasterAdmin();
    return {
      items: await listRedemptions(
        prisma,
        parse(redemptionFilterSchema, query),
      ),
    };
  }

  /** O número achado no cadastro oficial confere com o que o cliente informou? */
  @Post("adesoes/:id/conferir")
  @HttpCode(200)
  async conferir(@Param("id") id: string, @Body() body: unknown) {
    await requireMasterAdmin();
    return checkRedemption(
      prisma,
      idOr404(id),
      parse(redemptionCheckSchema, body),
    );
  }

  @Post("adesoes/:id/aprovar")
  @HttpCode(200)
  async aprovar(@Param("id") id: string, @Body() body: unknown) {
    const actor = await requireMasterAdmin();
    return approveRedemption(
      prisma,
      actor.id,
      idOr404(id),
      parse(redemptionCheckSchema, body),
    );
  }

  @Post("adesoes/:id/rejeitar")
  @HttpCode(200)
  async rejeitar(@Param("id") id: string, @Body() body: unknown) {
    const actor = await requireMasterAdmin();
    const { reason } = parse(redemptionRejectSchema, body);
    return rejectRedemption(prisma, actor.id, idOr404(id), reason);
  }

  @Post("adesoes/:id/beneficio")
  @HttpCode(200)
  async beneficio(@Param("id") id: string, @Body() body: unknown) {
    const actor = await requireMasterAdmin();
    return setRedemptionBenefit(
      prisma,
      actor.id,
      idOr404(id),
      parse(redemptionBenefitSchema, body),
    );
  }

  @Get(":id")
  async ler(@Param("id") id: string) {
    await requireMasterAdmin();
    return getAgreement(prisma, idOr404(id));
  }

  @Get(":id/logo")
  async lerLogo(@Param("id") id: string, @Res() res: Response) {
    await this.servir(id, "logo", res);
  }

  @Get(":id/termo")
  async lerTermo(@Param("id") id: string, @Res() res: Response) {
    await this.servir(id, "document", res);
  }

  @Post(":id/logo")
  @HttpCode(200)
  @UseInterceptors(
    FileInterceptor("file", { limits: { fileSize: AGREEMENT_LOGO_MAX_BYTES } }),
  )
  async enviarLogo(
    @Param("id") id: string,
    @UploadedFile() file: ArquivoUpload | undefined,
  ) {
    return this.receber(id, "logo", file);
  }

  @Post(":id/termo")
  @HttpCode(200)
  @UseInterceptors(
    FileInterceptor("file", {
      limits: { fileSize: AGREEMENT_DOCUMENT_MAX_BYTES },
    }),
  )
  async enviarTermo(
    @Param("id") id: string,
    @UploadedFile() file: ArquivoUpload | undefined,
  ) {
    return this.receber(id, "document", file);
  }

  private async servir(id: string, kind: AgreementFileKind, res: Response) {
    await requireMasterAdmin();
    const file = await readAgreementFile(prisma, idOr404(id), kind);
    res.set(file.headers).send(file.body);
  }

  private async receber(
    id: string,
    kind: AgreementFileKind,
    file: ArquivoUpload | undefined,
  ) {
    const actor = await requireMasterAdmin();
    if (!file?.buffer?.length) throw new BadRequestError("Envie um arquivo.");
    return saveAgreementFile(
      prisma,
      actor.id,
      idOr404(id),
      kind,
      paraWebFile(file),
    );
  }

  @Patch(":id")
  async atualizar(@Param("id") id: string, @Body() body: unknown) {
    const actor = await requireMasterAdmin();
    return updateAgreement(
      prisma,
      actor.id,
      idOr404(id),
      parse(agreementUpdateSchema, body),
    );
  }
}
