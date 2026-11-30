/**
 * Anúncios do SaaS (Feature-019.6): faixa, cartão de canto e popup no `/flow`,
 * segmentados por pacote e produto. Tipos puros, sem banco.
 */

export const ANNOUNCEMENT_KINDS = ["PROMO", "NEWS"] as const;
export type AnnouncementKind = (typeof ANNOUNCEMENT_KINDS)[number];

export const ANNOUNCEMENT_FORMATS = ["STRIP", "CORNER", "MODAL"] as const;
export type AnnouncementFormat = (typeof ANNOUNCEMENT_FORMATS)[number];

/**
 * Onde o anúncio aparece (Feature-038.4). `DASHBOARD` é o painel do cliente
 * (faixa, cartão e popup, como sempre); os demais são entregues pela rota
 * pública às páginas de contratar: landing, planos e oferta de upgrade.
 * Sem posições marcadas, vale só `DASHBOARD` (o comportamento anterior).
 */
export const ANNOUNCEMENT_PLACEMENTS = [
  "DASHBOARD",
  "LANDING",
  "PLANS",
  "UPGRADE",
  // Feature-044: todas as páginas públicas do site da LeadForge.
  "SITE",
] as const;
export type AnnouncementPlacement = (typeof ANNOUNCEMENT_PLACEMENTS)[number];

export const ANNOUNCEMENT_STATUSES = ["DRAFT", "ACTIVE", "PAUSED"] as const;
export type AnnouncementStatus = (typeof ANNOUNCEMENT_STATUSES)[number];

/** O que o cliente recebe: nada de segmentação, autor nem datas internas. */
export interface FlowAnnouncementDTO {
  id: string;
  kind: AnnouncementKind;
  format: AnnouncementFormat;
  title: string;
  body: string;
  linkLabel: string | null;
  linkUrl: string | null;
  /**
   * Feature-039: documento HTML pronto para `iframe srcdoc` (com CSP), ou null
   * quando o anúncio é só texto. Nunca vai para o DOM da página.
   */
  frameHtml: string | null;
  /** Imagem (rota pública, só raster) ou null. */
  imageUrl: string | null;
  /** Cupom promovido pelo anúncio (o link de contratar leva `?cupom=`). */
  couponCode: string | null;
}

/** O que a rota PÚBLICA entrega: sem segmentação, autor, datas nem status. */
export interface PublicAnnouncementDTO {
  id: string;
  format: AnnouncementFormat;
  title: string;
  body: string;
  linkLabel: string | null;
  linkUrl: string | null;
  frameHtml: string | null;
  imageUrl: string | null;
  couponCode: string | null;
}

/** Uma novidade na central do cliente (Feature-020.5). */
export interface FlowNewsDTO {
  id: string;
  title: string;
  body: string;
  linkLabel: string | null;
  linkUrl: string | null;
  /** Início da vigência ou, sem ele, a criação. */
  publishedAt: string;
  /** O usuário já abriu a central depois que ela foi publicada. */
  read: boolean;
}

/**
 * Aviso de manutenção programada que a ponte entrega (Feature-064). Só texto;
 * a ciência de cada usuário fica no LegisPro.
 */
export interface MaintenanceNoticeDTO {
  id: string;
  title: string;
  body: string;
  /** Janela da manutenção (ISO). `endsAt` null = sem previsão. */
  startsAt: string;
  endsAt: string | null;
  /** false = só no histórico, sem pop-up. */
  showPopup: boolean;
  publishedAt: string;
  /**
   * true = vigente (pode abrir o pop-up). false = desativado ou expirado,
   * enviado só para o histórico do cliente.
   */
  live: boolean;
}

/**
 * O que a ponte do LegisPro recebe (Bug-033): avisos elegíveis em ordem (o
 * LegisPro escolhe um por formato entre os não dispensados pelo usuário dele)
 * e novidades sem o "lido", que o LegisPro guarda por usuário.
 */
export interface BridgeCommunicationsDTO {
  announcements: FlowAnnouncementDTO[];
  news: Omit<FlowNewsDTO, "read">[];
  /** Feature-064. O LegisPro sem a Feature-064 ignora a chave. */
  maintenance: MaintenanceNoticeDTO[];
}

/**
 * Sistemas que exibem o aviso de manutenção (Feature-064). Hoje só o LegisPro
 * tem pop-up e ciência por usuário; "ALL" grava público vazio (todos os
 * compatíveis, inclusive os que vierem depois).
 */
export const MAINTENANCE_TARGETS = ["erp_juridico", "ALL"] as const;
export type MaintenanceTarget = (typeof MAINTENANCE_TARGETS)[number];

export type MaintenanceState = "ACTIVE" | "SCHEDULED" | "EXPIRED" | "INACTIVE";

/** Números lidos do LegisPro; null quando a ponte não respondeu. */
export interface MaintenanceReach {
  reached: number;
  acknowledged: number;
  pending: number;
}

/** O que a Gestão SaaS vê de cada aviso de manutenção. */
export interface AdminMaintenanceDTO {
  id: string;
  title: string;
  body: string;
  active: boolean;
  state: MaintenanceState;
  target: MaintenanceTarget;
  maintenanceStartsAt: string;
  maintenanceEndsAt: string | null;
  showPopup: boolean;
  expiresAt: string;
  publishedAt: string | null;
  createdAt: string;
  updatedAt: string;
  reach: MaintenanceReach | null;
}

/** O que a equipe da agência vê e edita. */
export interface AdminAnnouncementDTO extends FlowAnnouncementDTO {
  /** HTML como o admin escreveu (o cliente recebe só `frameHtml`). */
  bodyHtml: string | null;
  placements: AnnouncementPlacement[];
  status: AnnouncementStatus;
  packages: string[];
  products: string[];
  startsAt: string | null;
  endsAt: string | null;
  priority: number;
  createdAt: string;
  updatedAt: string;
}
