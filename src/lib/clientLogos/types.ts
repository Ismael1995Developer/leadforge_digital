/**
 * Logos de clientes exibidos na faixa de credibilidade de <ProvaSocial />
 * (LP /crm-whatsapp-ia) — editável em Comercial > Website.
 */

export interface ClientLogoDTO {
  id: string;
  nome: string;
  /** URL pública de exibição — /api/public/logos-clientes/[id]/imagem. */
  logoUrl: string;
  active: boolean;
  sortOrder: number;
  createdAt: string;
}

/** DTO público — só o necessário pra <ProvaSocial /> renderizar. */
export interface PublicClientLogoDTO {
  id: string;
  nome: string;
  logoUrl: string;
}
