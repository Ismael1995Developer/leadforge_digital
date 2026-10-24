/**
 * Tipos e metadados do módulo de Integrações do cliente (Automação Fase 0.1).
 * A ficha guarda, por cliente e plataforma, o identificador que o motor N8N
 * precisa plugar dinamicamente (o `act_...` da Meta, o customer id do Google
 * Ads, o id da página/perfil...). Ver lib/integracoes/repository e ./ingest.
 */

import type {
  ClientIntegration,
  IntegrationPlatform,
  IntegrationStatus,
} from "@prisma/client";

export type { IntegrationPlatform, IntegrationStatus };

/** Plataformas editáveis na ficha genérica. POSTIZ e BOLTEN usam fluxo
 * próprio porque o ID externo é validado na API do provider e não deve ser
 * digitado como uma integração social comum. */
export type ConfigurableIntegrationPlatform = Exclude<
  IntegrationPlatform,
  "POSTIZ" | "BOLTEN"
>;

/** Ordem de exibição das plataformas na aba. */
export const INTEGRATION_PLATFORMS: ConfigurableIntegrationPlatform[] = [
  "META_ADS",
  "FACEBOOK_PAGE",
  "INSTAGRAM",
  "GOOGLE_BUSINESS",
  "GOOGLE_ADS",
  "UMAMI",
];

export interface IntegrationPlatformMeta {
  /** Nome da plataforma exibido no card. */
  label: string;
  /** Rótulo do campo de identificador (o que a API exige). */
  idLabel: string;
  /** Exemplo do formato do id, como placeholder. */
  placeholder: string;
  /** Ajuda curta: onde achar esse id. */
  hint: string;
}

/**
 * Metadados por plataforma — o `idLabel`/`placeholder` deixam claro QUAL id o
 * N8N vai exigir pra identificar a conta do cliente (foi o ponto do usuário:
 * a automação é fixa, só muda o id que mora aqui na ficha).
 */
export const INTEGRATION_PLATFORM_META: Record<
  ConfigurableIntegrationPlatform,
  IntegrationPlatformMeta
> = {
  META_ADS: {
    label: "Meta Ads",
    idLabel: "ID da conta de anúncios",
    placeholder: "act_123456789",
    hint: "Gerenciador de Anúncios → Configurações da conta (formato act_…).",
  },
  FACEBOOK_PAGE: {
    label: "Página do Facebook",
    idLabel: "ID da página",
    placeholder: "100xxxxxxxxxxxx",
    hint: "Página → Sobre → Transparência da página, ou via Graph API.",
  },
  INSTAGRAM: {
    label: "Instagram",
    idLabel: "ID da conta profissional (IG Business)",
    placeholder: "17841400000000000",
    hint: "Conta profissional vinculada à página do Facebook.",
  },
  GOOGLE_BUSINESS: {
    label: "Google Meu Negócio",
    idLabel: "ID do local (location)",
    placeholder: "locations/1234567890",
    hint: "Perfil da Empresa no Google → API Business Profile.",
  },
  GOOGLE_ADS: {
    label: "Google Ads",
    idLabel: "ID do cliente (customer id)",
    placeholder: "123-456-7890",
    hint: "Canto superior direito da conta do Google Ads.",
  },
  UMAMI: {
    label: "Umami Analytics",
    idLabel: "ID do site no Umami (website id)",
    placeholder: "3c1b1e2a-6f4d-4b8a-9c2e-8a1f0d7e5b3c",
    hint: "Entre no Umami com o mesmo usuário configurado no servidor: Configurações → Sites → Editar (o id aparece na URL). Use o apelido abaixo para o domínio do site.",
  },
};

export const INTEGRATION_STATUS_LABELS: Record<IntegrationStatus, string> = {
  PENDING: "Pendente",
  CONNECTED: "Conectado",
  ERROR: "Com erro",
  DISABLED: "Desligado",
};

export function getIntegrationStatusLabel(
  platform: IntegrationPlatform,
  status: IntegrationStatus,
  lastError?: string | null,
): string {
  if (platform !== "UMAMI") return INTEGRATION_STATUS_LABELS[status];
  if (status === "DISABLED") return "Desligado";
  if (lastError) {
    if (/autentica/i.test(lastError)) return "Erro de autenticação";
    if (/sem acesso/i.test(lastError)) return "Sem acesso ao website";
    if (/website não encontrado/i.test(lastError)) {
      return "Website não encontrado";
    }
    return "Indisponível";
  }
  if (status === "CONNECTED") return "Conectado";
  return "Configurado";
}

/** Integração serializada para a UI (datas em ISO string, config aberto). */
export interface ClientIntegrationDTO
  extends Omit<
    ClientIntegration,
    "createdAt" | "updatedAt" | "deletedAt" | "lastSyncAt" | "config"
  > {
  config: Record<string, unknown> | null;
  lastSyncAt: string | null;
  createdAt: string;
  updatedAt: string;
}
