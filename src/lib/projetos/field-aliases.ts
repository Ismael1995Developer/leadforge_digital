/**
 * Mapeamento de auto-preenchimento: quando um campo do PROJETO já contém um
 * dado equivalente a um campo de um DOCUMENTO (Anexo E/F), o doc deve usar
 * esse valor como padrão. O usuário pode digitar para sobrescrever (override).
 *
 * Estrutura: docId → { campoDoDoc: campoDoProjeto }.
 */
export const DOC_FIELD_FALLBACKS: Record<string, Record<string, string>> = {
  anexo_e: {
    codigoUC: "uc",
    potenciaKw: "potenciaKwp",
    inversorModelo: "modeloInversor",
    inversorPotenciaNominal: "potenciaInversor",
    solicitanteNome: "responsavel",
    local: "cidade",
  },
  anexo_f: {
    numeroUC: "uc",
    qtdModulos: "qtdModulos",
    modeloModulos: "modeloModulo",
    modeloInversores: "modeloInversor",
    potenciaPicoInversores: "potenciaInversor",
    potenciaPicoModulos: "potenciaKwp",
    respTecnicoNome: "responsavel",
    titularEndereco: "endereco",
    titularCep: "cep",
    titularMunicipio: "cidade",
    titularDoc: "titularDoc",
    titularTelefone: "titularTelefone",
    titularEmail: "titularEmail",
  },
};

/** Resolve o valor efetivo de um campo de documento (próprio ou herdado). */
export function resolveDocFieldValue(
  docId: string,
  fieldName: string,
  data: Record<string, unknown>,
): unknown {
  const bag = data[docId];
  const own =
    bag && typeof bag === "object"
      ? (bag as Record<string, unknown>)[fieldName]
      : undefined;
  if (own !== undefined && own !== "") return own;
  const fallbackKey = DOC_FIELD_FALLBACKS[docId]?.[fieldName];
  if (!fallbackKey) return own;
  return data[fallbackKey];
}
