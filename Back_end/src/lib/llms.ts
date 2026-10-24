/**
 * `/llms.txt` e `/llms-full.txt` — o site em Markdown para leitores de IA.
 *
 * Os dois saem das MESMAS fontes das páginas (`EMPRESA`, `SERVICOS_COM_PAGINA`
 * e o conteúdo regional de `content/atendimento`), nunca de texto digitado
 * de novo: arquivo de contexto escrito à mão diverge da página com o tempo, e
 * a contradição vira resposta errada atribuída à marca. Página nova que
 * importa entra aqui pela fonte de dados dela.
 *
 * Formato do llms.txt: título com `#`, a descrição da empresa em citação
 * (`>`), seções `##` e links `- [título](URL absoluta): descrição`.
 */

import {
  EMPRESA,
  SERVICOS_COM_PAGINA,
  absoluteUrl,
  servicoComPagina,
  type PerguntaFrequente,
} from "@backend/lib/site";
import {
  ATENDIMENTO_PATH,
  ESTADOS_ATENDIDOS,
  ONDE_ATENDEMOS,
  pathCidade,
  pathEstado,
} from "@website/content/atendimento";
import type { PaginaRegional } from "@website/content/atendimento/tipos";
import {
  PAGINAS_SERVICO_LOCAL,
  pathServicoLocal,
  type PaginaServicoLocal,
} from "@website/content/litoral-norte";

export const LLMS_FULL_PATH = "/llms-full.txt";

/** Páginas institucionais, sem texto próprio aqui: o link basta. */
const INSTITUCIONAIS = [
  { nome: "Sobre a LeadForge Digital", path: "/sobre" },
  { nome: "Contato e orçamento", path: "/contato" },
  { nome: "Portfólio e demonstrações", path: "/portfolio" },
  { nome: "Política de Privacidade", path: "/politicas/privacidade" },
];

function cabecalho(): string[] {
  return [
    `# ${EMPRESA.nome}`,
    "",
    `> ${EMPRESA.descricao}`,
    "",
    `Contato: ${EMPRESA.email} · WhatsApp ${EMPRESA.telefoneExibicao} · ${EMPRESA.url}`,
    "",
  ];
}

function link(nome: string, path: string, descricao?: string): string {
  return `- [${nome}](${absoluteUrl(path)})${descricao ? `: ${descricao}` : ""}`;
}

export function montarLlmsTxt(): string {
  const linhas = [
    ...cabecalho(),
    "## Serviços",
    "",
    ...SERVICOS_COM_PAGINA.map((s) => link(s.nome, s.path, s.resumo)),
    "",
    "## Onde atendemos",
    "",
    link(ONDE_ATENDEMOS.titulo, ATENDIMENTO_PATH, ONDE_ATENDEMOS.descricao),
    ...ESTADOS_ATENDIDOS.flatMap((estado) => [
      link(estado.titulo, pathEstado(estado), estado.resumo),
      ...estado.cidades.map((cidade) =>
        link(cidade.titulo, pathCidade(estado, cidade), cidade.resumo),
      ),
    ]),
    "",
    ...(PAGINAS_SERVICO_LOCAL.length > 0
      ? [
          "## Serviços no Litoral Norte (RS)",
          "",
          ...PAGINAS_SERVICO_LOCAL.map((p) =>
            link(p.titulo, pathServicoLocal(p), p.descricao),
          ),
          "",
        ]
      : []),
    "## Empresa",
    "",
    ...INSTITUCIONAIS.map((p) => link(p.nome, p.path)),
    "",
    "## Opcional",
    "",
    link(
      "Versão completa",
      LLMS_FULL_PATH,
      "o texto inteiro das páginas de serviço e de atendimento por região",
    ),
    "",
  ];
  return linhas.join("\n");
}

function perguntas(lista: readonly PerguntaFrequente[]): string[] {
  if (lista.length === 0) return [];
  return [
    "Perguntas frequentes:",
    "",
    ...lista.flatMap((p) => [`**${p.pergunta}**`, "", p.resposta, ""]),
  ];
}

function paginaRegional(
  nivel: "###" | "####",
  pagina: PaginaRegional,
  path: string,
): string[] {
  return [
    `${nivel} ${pagina.h1}`,
    "",
    `URL: ${absoluteUrl(path)}`,
    "",
    ...pagina.intro.flatMap((p) => [p, ""]),
    `${pagina.contexto.titulo}:`,
    "",
    ...pagina.contexto.paragrafos.flatMap((p) => [p, ""]),
    ...pagina.aplicacoes.flatMap((a) => [
      `- ${servicoComPagina(a.servico).nome}: ${a.texto}`,
    ]),
    "",
    ...(pagina.atendimento ? [pagina.atendimento, ""] : []),
    ...perguntas(pagina.perguntas),
  ];
}

function paginaServicoLocal(pagina: PaginaServicoLocal): string[] {
  return [
    `### ${pagina.h1}`,
    "",
    `URL: ${absoluteUrl(pathServicoLocal(pagina))}`,
    "",
    ...pagina.hero.flatMap((p) => [p, ""]),
    `${pagina.contexto.titulo}:`,
    "",
    ...pagina.contexto.paragrafos.flatMap((p) => [p, ""]),
    `${pagina.calendario.titulo}:`,
    "",
    ...pagina.calendario.fases.map(
      (f) => `- ${f.fase} (${f.objetivo}): ${f.texto}`,
    ),
    "",
    "Problemas comuns e como a LeadForge resolve:",
    "",
    ...pagina.problemas.map((p) => `- ${p.problema} ${p.solucao}`),
    "",
    ...pagina.beneficios.map((b) => `- ${b.titulo}: ${b.texto}`),
    "",
    "Segmentos atendidos:",
    "",
    ...pagina.segmentos.map((s) => `- ${s.titulo}: ${s.texto}`),
    "",
    ...perguntas(pagina.perguntas),
  ];
}

export function montarLlmsFullTxt(): string {
  const linhas = [
    ...cabecalho(),
    "## Serviços",
    "",
    ...SERVICOS_COM_PAGINA.flatMap((s) => [
      `### ${s.nome}`,
      "",
      `URL: ${absoluteUrl(s.path)}`,
      "",
      s.resumo,
      "",
      s.paraQuem,
      "",
    ]),
    "## Onde atendemos",
    "",
    `### ${ONDE_ATENDEMOS.h1}`,
    "",
    `URL: ${absoluteUrl(ATENDIMENTO_PATH)}`,
    "",
    ...ONDE_ATENDEMOS.intro.flatMap((p) => [p, ""]),
    ...perguntas(ONDE_ATENDEMOS.perguntas),
    ...ESTADOS_ATENDIDOS.flatMap((estado) => [
      ...paginaRegional("###", estado, pathEstado(estado)),
      ...estado.cidades.flatMap((cidade) =>
        paginaRegional("####", cidade, pathCidade(estado, cidade)),
      ),
    ]),
    ...(PAGINAS_SERVICO_LOCAL.length > 0
      ? [
          "## Serviços no Litoral Norte (RS)",
          "",
          ...PAGINAS_SERVICO_LOCAL.flatMap(paginaServicoLocal),
        ]
      : []),
  ];
  return linhas.join("\n");
}

/** Resposta de texto puro, a mesma para as duas rotas. */
export function respostaDeTexto(corpo: string): Response {
  return new Response(corpo, {
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
}
