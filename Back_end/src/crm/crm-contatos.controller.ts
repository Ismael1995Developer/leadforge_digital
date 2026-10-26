/**
 * NestJS do domínio CRM — contatos.
 *
 * Controller fino sobre `lib/crm/contacts`. Sem `force: true`, e-mail/telefone/
 * WhatsApp repetido em outro contato responde 409 com a lista de possíveis
 * duplicatas (a UI decide se confirma) — mesmo contrato da rota Next, por isso
 * a resposta usa `@Res({ passthrough: true })` em vez de lançar exceção.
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
} from "@nestjs/common";
import type { Response } from "express";
import { NotFoundError } from "@backend/lib/api";
import {
  createCrmContact,
  findCrmContactDuplicates,
  getCrmContact,
  listCrmContacts,
  softDeleteCrmContact,
  updateCrmContact,
} from "@backend/lib/crm/contacts/repository";
import {
  createCrmContactSchema,
  updateCrmContactSchema,
} from "@backend/lib/crm/contacts/validation";
import { usuarioAutenticado } from "./crm-auth";

const MSG_DUPLICADO =
  "Já existe um contato com este e-mail, telefone ou WhatsApp.";

/** Separa o `force` (não faz parte do schema) do restante do corpo. */
function separarForce(body: unknown): { force: unknown; rest: unknown } {
  const { force, ...rest } = (body ?? {}) as Record<string, unknown>;
  return { force, rest };
}

@Controller("api/painel/crm/contatos")
export class CrmContatosController {
  @Get()
  async listar(@Query("q") q?: string, @Query("clientId") clientId?: string) {
    await usuarioAutenticado();
    const contacts = await listCrmContacts({
      q: q?.trim() || undefined,
      clientId: clientId?.trim() || undefined,
    });
    return { contacts };
  }

  @Post()
  @HttpCode(201)
  async criar(
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const user = await usuarioAutenticado();
    const { force, rest } = separarForce(body);
    const parsed = createCrmContactSchema.parse(rest);

    if (!force) {
      const duplicates = await findCrmContactDuplicates({
        email: parsed.email,
        phone: parsed.phone,
        whatsapp: parsed.whatsapp,
      });
      if (duplicates.length > 0) {
        res.status(409);
        return { error: MSG_DUPLICADO, duplicates };
      }
    }

    const contact = await createCrmContact(parsed, user.id);
    return { contact };
  }

  @Get(":id")
  async ler(@Param("id") id: string) {
    await usuarioAutenticado();
    const contact = await getCrmContact(id);
    if (!contact) throw new NotFoundError("Contato não encontrado");
    return { contact };
  }

  @Patch(":id")
  async atualizar(
    @Param("id") id: string,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    await usuarioAutenticado();
    const { force, rest } = separarForce(body);
    const parsed = updateCrmContactSchema.parse(rest);

    if (!force && (parsed.email || parsed.phone || parsed.whatsapp)) {
      const duplicates = await findCrmContactDuplicates({
        email: parsed.email,
        phone: parsed.phone,
        whatsapp: parsed.whatsapp,
        excludeId: id,
      });
      if (duplicates.length > 0) {
        res.status(409);
        return { error: MSG_DUPLICADO, duplicates };
      }
    }

    const contact = await updateCrmContact(id, parsed);
    return { contact };
  }

  @Delete(":id")
  async apagar(@Param("id") id: string) {
    await usuarioAutenticado();
    await softDeleteCrmContact(id);
    return { ok: true };
  }
}
