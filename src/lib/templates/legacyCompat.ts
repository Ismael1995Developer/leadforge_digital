/**
 * Ponte de compatibilidade entre os dois mecanismos de variável que
 * MessageTemplate precisa suportar ao mesmo tempo:
 *
 * - LEGADO (`{{chave}}` plana — `nome`, `empresa`, `servico`, `responsavel`,
 *   `data`, `horario`, `link_proposta`, `link_agendamento`), resolvido por
 *   `renderTemplate` (`./variables.ts`) — usado pelos templates já
 *   existentes e continua funcionando exatamente como hoje.
 * - MODERNO (`{{categoria.campo}}`, `TEMPLATE_VARIABLE_REGISTRY`), resolvido
 *   por `resolveTemplateVariables` (`./resolver.ts`) — o que o novo editor
 *   JSON + seletor de variáveis passa a inserir.
 *
 * Nenhum dos dois mecanismos originais é alterado (§6 do briefing: "não
 * substituir o mecanismo antigo cegamente").
 *
 * NÃO RECURSIVO — ponto crítico: a resolução varre o TEXTO ORIGINAL uma
 * única vez (`body.replace(TOKEN_RE, ...)`); cada token vira uma chamada
 * ISOLADA a `renderTemplate`/`resolveTemplateVariables` com uma string de
 * UM TOKEN SÓ (nunca o acumulado com valores já substituídos). Isso é o que
 * `String.prototype.replace` já garante por padrão — o motor de regex só
 * itera sobre matches do texto de ENTRADA, nunca sobre o texto de SAÍDA —
 * então um valor vindo do banco/CRM que por acaso contenha `{{algo}}`
 * (ex.: nome de contato malformado) nunca é reinterpretado como uma NOVA
 * expressão de template: ele entra no resultado como STRING FINAL, do jeito
 * que veio. Dado nunca vira código. Antes desta versão, duas passagens
 * sequenciais (legado inteiro → moderno inteiro no resultado) abriam essa
 * brecha; a versão anterior foi substituída por esta.
 *
 * `LEGACY_TO_MODERN_ALIAS` é o adaptador explícito pedido no briefing —
 * documenta (e permite testar) qual campo moderno cada chave legada
 * representa conceitualmente. Não reescreve nada: nenhum dado gravado é
 * convertido (§6: "não converter dados existentes automaticamente"), é só
 * uma tabela de referência usada pelos testes de compatibilidade.
 */

import {
  renderTemplate,
  todayLabel,
  type TemplateVariables,
} from "./variables";
import { resolveTemplateVariables } from "./resolver";
import type { TemplateVariableContext } from "./registry";

/** Dados de exemplo pro "Visualizar resultado" do editor de MessageTemplate
 *  (§8) — mesmo espírito de `PREVIEW_FIXTURE_CONTEXT`, mas pro mecanismo
 *  legado (chave plana). Nunca dado real. `horario`/`link_agendamento` ficam
 *  de fora de propósito — sem valor de exemplo aqui, permanecem literais no
 *  preview, igual ao comportamento real hoje quando não preenchidos. */
export const LEGACY_PREVIEW_FIXTURE: TemplateVariables = {
  nome: "Contato de exemplo",
  empresa: "Empresa de exemplo",
  servico: "Serviço de exemplo",
  responsavel: "Responsável de exemplo",
  data: todayLabel(),
  link_proposta: "https://exemplo.com/proposta/exemplo",
};

/**
 * Chave legada → chave moderna equivalente. `horario` (hora atual) e
 * `link_agendamento` (nunca chegou a ser preenchido em nenhum fluxo real,
 * confirmado na auditoria) ficam de fora: não têm campo moderno
 * correspondente hoje — continuam existindo SÓ no mecanismo legado.
 */
export const LEGACY_TO_MODERN_ALIAS: Record<string, string> = {
  nome: "client.contactName",
  empresa: "client.companyName",
  servico: "deal.interest",
  responsavel: "deal.assigneeName",
  data: "date.today",
  link_proposta: "proposal.link",
};

/** Chaves legadas sem equivalente moderno ainda — documentado explicitamente
 *  (em vez de implícito por ausência) para o teste de cobertura do
 *  adaptador e para quem for estender o registry no futuro. */
export const LEGACY_KEYS_WITHOUT_MODERN_EQUIVALENT = [
  "horario",
  "link_agendamento",
] as const;

/** Mesmo reconhecimento de token de `resolver.ts` — chave.chave, sem path
 *  arbitrário. A distinção legado × moderno é puramente sintática: tem
 *  ponto (`.`) ou não tem. */
const TOKEN_RE = /\{\{\s*[a-zA-Z0-9_.]+\s*\}\}/g;

export interface MessageTemplateResolution {
  text: string;
  /** Placeholders MODERNOS do texto ORIGINAL que não resolveram (categoria
   *  indisponível ou chave desconhecida) — nunca inclui nada originado de
   *  dentro de um valor já substituído. Legado sem valor não entra aqui
   *  (mesmo comportamento silencioso de sempre — ver `renderTemplate`). */
  unresolved: string[];
}

/**
 * Núcleo único de resolução — mesma função usada tanto pelo preview do
 * editor quanto pelo compose de envio (`EnviarWhatsAppModal`), garantindo
 * que os dois nunca divirjam (§8/§10: "usam exatamente o mesmo resolver").
 *
 * Cada token do texto ORIGINAL é resolvido isoladamente: candidato sem ponto
 * vai pro `renderTemplate` de sempre (recebendo só `{{aqueleToken}}`, nunca
 * o texto inteiro), candidato com ponto vai pro `resolveTemplateVariables`
 * de sempre, do mesmo jeito isolado. O valor devolvido por qualquer um dos
 * dois é inserido como string final — nunca reprocessado, nunca reexaminado
 * por regex de novo (não é uma segunda passagem sobre o resultado; é o
 * `.replace` de UMA passagem só sobre o `body` original).
 */
export function resolveMessageTemplate(
  body: string,
  legacyVariables: TemplateVariables,
  modernContext: TemplateVariableContext,
): MessageTemplateResolution {
  const unresolved: string[] = [];

  const text = body.replace(TOKEN_RE, (placeholder) => {
    const rawKey = placeholder.replace(/^\{\{\s*|\s*\}\}$/g, "");

    if (!rawKey.includes(".")) {
      // Candidato legado: `renderTemplate` recebe só ESTE token — se o
      // valor achado contiver `{{...}}` (dado malformado), ele sai como
      // string literal no resultado, nunca reinterpretado (o `.replace`
      // externo já passou por aqui, não volta).
      return renderTemplate(placeholder, legacyVariables);
    }

    // Candidato moderno: mesma lógica, isolada por token.
    const result = resolveTemplateVariables(placeholder, modernContext);
    if (!result.ok) {
      unresolved.push(placeholder);
      return placeholder;
    }
    return result.text;
  });

  return { text, unresolved };
}

/** Só o texto resolvido, pra quem (como o compose de envio) não precisa da
 *  lista de não-reconhecidos. Mesmo núcleo de `resolveMessageTemplate`. */
export function resolveMessageTemplateBody(
  body: string,
  legacyVariables: TemplateVariables,
  modernContext: TemplateVariableContext,
): string {
  return resolveMessageTemplate(body, legacyVariables, modernContext).text;
}

/** Alias do núcleo — nome usado pelo preview do editor (§8), que também
 *  quer a lista de placeholders não reconhecidos pra mostrar como aviso. */
export const resolveMessageTemplatePreview = resolveMessageTemplate;
