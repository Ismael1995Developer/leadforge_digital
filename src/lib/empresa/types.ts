/**
 * Dados de contato da empresa (telefone, e-mail, cidade) exibidos na
 * proposta comercial. Uma única linha por tenant.
 */

export interface CompanyInfoDTO {
  phone: string;
  email: string;
  location: string;
  /** Razão social ou nome completo do responsável legal — usado como
   *  CONTRATADA no Gerador de Contrato. */
  legalName: string;
  cpfCnpj: string;
  fullAddress: string;
}
