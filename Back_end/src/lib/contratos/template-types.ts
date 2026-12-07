import type { ContractTemplate } from "@prisma/client";

export interface ContractTemplateDTO extends Omit<
  ContractTemplate,
  "createdAt" | "updatedAt"
> {
  createdAt: string;
  updatedAt: string;
}

export const TEMPLATE_PLACEHOLDERS = [
  { key: "{{CONTRATANTE_NOME}}", label: "Nome/Razão social do cliente" },
  { key: "{{CONTRATANTE_CPF_CNPJ}}", label: "CPF ou CNPJ do cliente" },
  {
    key: "{{CONTRATANTE_ENDERECO}}",
    label: "Endereço completo do cliente",
  },
  { key: "{{CONTRATADA_NOME}}", label: "Razão social da empresa" },
  {
    key: "{{CONTRATADA_NOME_FANTASIA}}",
    label: "Nome fantasia (LeadForge Digital)",
  },
  { key: "{{CONTRATADA_CPF_CNPJ}}", label: "CPF/CNPJ da empresa" },
  { key: "{{CONTRATADA_ENDERECO}}", label: "Endereço completo da empresa" },
  { key: "{{CONTRATADA_EMAIL}}", label: "E-mail da empresa" },
  { key: "{{CONTRATADA_TELEFONE}}", label: "Telefone da empresa" },
  { key: "{{OBJETO_SERVICO}}", label: "Nome do serviço (da proposta)" },
  {
    key: "{{OBJETO_DESCRICAO}}",
    label: "Descrição do serviço (da proposta)",
  },
  { key: "{{ENTREGAVEIS}}", label: "Lista de entregáveis (da proposta)" },
  {
    key: "{{CLAUSULAS_SERVICOS}}",
    label: "Cláusulas específicas dos serviços contratados",
  },
  { key: "{{VALOR_RECORRENTE}}", label: "Valor recorrente (R$)" },
  { key: "{{VALOR_IMPLANTACAO}}", label: "Valor de implantação (R$)" },
  { key: "{{VALOR_TOTAL}}", label: "Valor total da proposta (R$)" },
  { key: "{{VIGENCIA}}", label: "Vigência por extenso" },
  { key: "{{DATA_INICIO}}", label: "Data de início" },
  { key: "{{DATA_FIM}}", label: "Data de término" },
  { key: "{{CIDADE_FORO}}", label: "Cidade do foro" },
  { key: "{{DATA_ASSINATURA}}", label: "Data de assinatura (hoje)" },
] as const;

export type PlaceholderKey = (typeof TEMPLATE_PLACEHOLDERS)[number]["key"];
