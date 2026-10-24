import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AtendimentoRegionalTemplate } from "@website/components/templates/AtendimentoRegionalTemplate";
import {
  ATENDIMENTO_PATH,
  ESTADOS_ATENDIDOS,
  deNomeCidade,
  encontrarCidade,
  metadataRegional,
  pathCidade,
  pathEstado,
} from "@website/content/atendimento";
import { EMPRESA, servicoSchema } from "@backend/lib/site";

type Params = { params: Promise<{ uf: string; cidade: string }> };

/**
 * Só as cidades cadastradas — e só sob o próprio estado — viram página:
 * `/atendimento/sp/caxias-do-sul` ou uma cidade desconhecida é 404.
 */
export const dynamicParams = false;

/**
 * Gera os pares `{ uf, cidade }` aqui mesmo ("de baixo para cima"): o
 * `generateStaticParams` de `[uf]/page.tsx` NÃO é repassado a esta rota — o
 * Next só encadeia os de `layout` — e no build esta função é chamada com
 * `params: {}`. Se um dia existir layout em `[uf]`, o `uf` recebido filtra.
 */
export function generateStaticParams({
  params,
}: {
  params: { uf?: string };
}): { uf: string; cidade: string }[] {
  return ESTADOS_ATENDIDOS.filter(
    (e) => !params.uf || e.uf === params.uf,
  ).flatMap((estado) =>
    estado.cidades.map((cidade) => ({ uf: estado.uf, cidade: cidade.slug })),
  );
}

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { uf, cidade } = await params;
  const local = encontrarCidade(uf, cidade);
  if (!local) return {};
  return metadataRegional({
    titulo: local.cidade.titulo,
    descricao: local.cidade.descricao,
    path: pathCidade(local.estado, local.cidade),
  });
}

export default async function CidadePage({ params }: Params) {
  const { uf, cidade: slug } = await params;
  const local = encontrarCidade(uf, slug);
  if (!local) notFound();
  const { estado, cidade } = local;
  const path = pathCidade(estado, cidade);
  const deNome = deNomeCidade(cidade);

  const schema = servicoSchema({
    nome: `Marketing digital, sites e automação para empresas ${deNome}`,
    descricao: cidade.descricao,
    path,
    serviceType:
      "Criação de sites, gestão de tráfego pago e CRM com IA no WhatsApp",
    areaServed: [
      { "@type": "City", name: cidade.nome },
      { "@type": "State", name: estado.nome },
    ],
  });

  const vizinhas = estado.cidades.filter((c) => c.slug !== cidade.slug);
  // Só a mesma região do país (mais o índice): listar os 26 estados em toda
  // página alongava a página e virava bloco de links repetido.
  const mesmaRegiao = ESTADOS_ATENDIDOS.filter(
    (e) => e.regiao === estado.regiao && e.uf !== estado.uf,
  );

  return (
    <AtendimentoRegionalTemplate
      trilha={[
        { nome: "Início", path: "/" },
        { nome: "Onde atendemos", path: ATENDIMENTO_PATH },
        { nome: estado.nome, path: pathEstado(estado) },
        { nome: cidade.nome, path },
      ]}
      badge={
        cidade.base
          ? `Base da ${EMPRESA.nome} · atendimento a distância`
          : `Atendimento a distância em ${cidade.nome} (${estado.sigla})`
      }
      h1={cidade.h1}
      intro={cidade.intro}
      ctaSource={`atendimento_${estado.uf}_${cidade.slug.replace(/-/g, "_")}_hero`}
      whatsappMensagem={`Olá! Vim pela página de atendimento em ${cidade.nome} (${estado.sigla}) e quero um orçamento.`}
      contexto={cidade.contexto}
      tituloServicos={`Como cada serviço ajuda empresas ${deNome}`}
      aplicacoes={cidade.aplicacoes}
      localidades={[
        ...(vizinhas.length > 0
          ? [
              {
                titulo: `Outras cidades atendidas ${estado.deNome}`,
                itens: vizinhas.map((c) => ({
                  nome: c.nome,
                  path: pathCidade(estado, c),
                  descricao: c.resumo,
                })),
              },
            ]
          : []),
        {
          titulo: `Mais estados da Região ${estado.regiao}`,
          itens: [
            {
              nome: `Todo o estado ${estado.deNome}`,
              path: pathEstado(estado),
              descricao: estado.resumo,
            },
            ...mesmaRegiao.map((e) => ({
              nome: e.nome,
              path: pathEstado(e),
              descricao: e.resumo,
            })),
            {
              nome: "Todas as regiões atendidas",
              path: ATENDIMENTO_PATH,
              descricao: "Estados e capitais de todo o Brasil.",
            },
          ],
        },
      ]}
      deLocal={deNome}
      atendimento={cidade.atendimento}
      perguntas={cidade.perguntas}
      schema={schema}
    />
  );
}
