import { AtendimentoRegionalTemplate } from "@website/components/templates/AtendimentoRegionalTemplate";
import {
  ATENDIMENTO_PATH,
  ESTADOS_ATENDIDOS,
  type EstadoAtendido,
  pathCidade,
  pathEstado,
} from "@website/content/atendimento";
import { servicoSchema } from "@backend/lib/site";

type Props = { estado: EstadoAtendido };

export function AtendimentoEstadoView({ estado }: Props) {
  const path = pathEstado(estado);
  const schema = servicoSchema({
    nome: `Marketing digital, sites e automação para empresas ${estado.deNome}`,
    descricao: estado.descricao,
    path,
    serviceType:
      "Criação de sites, gestão de tráfego pago e CRM com IA no WhatsApp",
    areaServed: [{ "@type": "State", name: estado.nome }],
  });
  const mesmaRegiao = ESTADOS_ATENDIDOS.filter(
    (e) => e.regiao === estado.regiao && e.uf !== estado.uf,
  );

  return (
    <AtendimentoRegionalTemplate
      trilha={[
        { nome: "Início", path: "/" },
        { nome: "Onde atendemos", path: ATENDIMENTO_PATH },
        { nome: estado.nome, path },
      ]}
      badge={`Atendimento personalizado em todo o estado (${estado.sigla})`}
      h1={estado.h1}
      intro={estado.intro}
      ctaSource={`atendimento_${estado.uf}_hero`}
      whatsappMensagem={`Olá! Vim pela página de atendimento em ${estado.nome} e quero um orçamento.`}
      contexto={estado.contexto}
      tituloServicos={`Como cada serviço ajuda empresas ${estado.deNome}`}
      aplicacoes={estado.aplicacoes}
      localidades={[
        {
          titulo: `Cidades ${estado.deNome} com página própria`,
          itens: estado.cidades.map((cidade) => ({
            nome: cidade.nome,
            path: pathCidade(estado, cidade),
            descricao: cidade.resumo,
          })),
        },
        {
          titulo: `Outros estados da Região ${estado.regiao}`,
          itens: [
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
      deLocal={estado.deNome}
      atendimento={estado.atendimento}
      perguntas={estado.perguntas}
      schema={schema}
    />
  );
}
