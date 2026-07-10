/**
 * Dados de contato da empresa (telefone, e-mail, cidade) exibidos na
 * proposta comercial. Uma única linha por tenant.
 */

export interface CompanyInfoDTO {
  phone: string;
  email: string;
  location: string;
}
