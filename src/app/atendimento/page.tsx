import type { Metadata } from "next";
import { AtendimentoRegionalTemplate } from "@website/components/templates/AtendimentoRegionalTemplate";
import {
  ATENDIMENTO_PATH,
  ESTADOS_ATENDIDOS,
  ONDE_ATENDEMOS,
  estadosPorRegiao,
  metadataRegional,
  pathCidade,
  pathEstado,
} from "@website/content/atendimento";
import { EMPRESA, servicoSchema } from "@backend/lib/site";

export const metadata: Metadata = metadataRegional({
  titulo: ONDE_ATENDEMOS.titulo,
  descricao: ONDE_ATENDEMOS.descricao,
  path: ATENDIMENTO_PATH,
});

export default function OndeAtendemosPage() {
  const schema = servicoSchema({
    nome: "Marketing digital, sites e automação de atendimento",
    descricao: ONDE_ATENDEMOS.descricao,
    path: ATENDIMENTO_PATH,
    serviceType:
      "Criação de sites, gestão de tráfego pago e CRM com IA no WhatsApp",
    areaServed: [{ "@type": "Country", name: "Brasil" }],
  });

  return (
    <AtendimentoRegionalTemplate
      trilha={[
        { nome: "Início", path: "/" },
        { nome: "Onde atendemos", path: ATENDIMENTO_PATH },
      ]}
      badge={`Base em ${EMPRESA.endereco.cidade} · atendimento a distância`}
      h1={ONDE_ATENDEMOS.h1}
      intro={ONDE_ATENDEMOS.intro}
      ctaSource="atendimento_hero"
      whatsappMensagem="Olá! Vim pela página Onde atendemos e quero um orçamento."
      tituloServicos="O que a LeadForge faz"
      localidades={[
        ...estadosPorRegiao().map(({ regiao, estados }) => ({
          titulo: `Região ${regiao}`,
          itens: estados.map((estado) => ({
            nome: `${estado.nome} (${estado.sigla})`,
            path: pathEstado(estado),
            descricao: estado.resumo,
          })),
        })),
        {
          titulo: "Capitais e cidades com página própria",
          itens: ESTADOS_ATENDIDOS.flatMap((estado) =>
            estado.cidades.map((cidade) => ({
              nome: `${cidade.nome} (${estado.sigla})`,
              path: pathCidade(estado, cidade),
            })),
          ),
        },
      ]}
      deLocal="de cada região"
      atendimento="O atendimento é igual para qualquer região: reunião inicial por videochamada, conversas do dia a dia pelo WhatsApp e cada entrega enviada para a sua aprovação antes de ir ao ar."
      perguntas={ONDE_ATENDEMOS.perguntas}
      schema={schema}
    />
  );
}
