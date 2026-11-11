/**
 * NestJS do domínio CRM — contatos.
 *
 * Controller fino sobre `lib/crm/contacts`. Sem `force: true`, e-mail/telefone/
 * WhatsApp repetido em outro contato responde 409 com a lista de possíveis
 * duplicatas (a UI decide se confirma) — mesmo contrato da rota Next, por isso
 * a resposta usa `@Res({ passthrough: true })` em vez de lançar exceção.
 *
 * Feature-017.3b: os cinco handlers são liberados a tenant SaaS
 * (`@TenantScoped`, lista `Back_end/infra/rotas-tenant-scoped.txt`). O
 * repositório lê tenant e espaço do escopo; criar, editar e excluir passam
 * por `withQuota` (módulo do plano e "só leitura", D42). Para a agência nada
 * muda: sem escopo, `withQuota` só abre a transação.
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
import { withQuota } from "@backend/lib/saas-quota/with-quota";
import { TenantScoped } from "../platform/auth.guard";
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
  @TenantScoped()
  @Get()
  async listar(@Query("q") q?: string, @Query("clientId") clientId?: string) {
    await usuarioAutenticado();
    const contacts = await listCrmContacts({
      q: q?.trim() || undefined,
      clientId: clientId?.trim() || undefined,
    });
    return { contacts };
  }

  @TenantScoped()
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

    const contact = await withQuota({
      operation: "crm.contact.create",
      write: (tx) => createCrmContact(parsed, user.id, tx),
    });
    return { contact };
  }

  @TenantScoped()
  @Get(":id")
  async ler(@Param("id") id: string) {
    await usuarioAutenticado();
    const contact = await getCrmContact(id);
    if (!contact) throw new NotFoundError("Contato não encontrado");
    return { contact };
  }

  @TenantScoped()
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

    const contact = await withQuota({
      operation: "crm.contact.update",
      write: (tx) => updateCrmContact(id, parsed, tx),
    });
    return { contact };
  }

  @TenantScoped()
  @Delete(":id")
  async apagar(@Param("id") id: string) {
    await usuarioAutenticado();
    await withQuota({
      operation: "crm.contact.delete",
      write: (tx) => softDeleteCrmContact(id, tx),
    });
    return { ok: true };
  }
}
