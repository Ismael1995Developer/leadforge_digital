import Image from "next/image";
import { KanbanSquare, CheckSquare, MessagesSquare, Check } from "lucide-react";
import { InlineVideoCard } from "./InlineVideoCard";

/**
 * Demonstrações reais da plataforma (gravações de tela, não mockups
 * ilustrativos) alternando texto/mídia e mídia/texto — cada bloco mostra uma
 * função específica em vez de uma galeria solta. Vídeos usam <InlineVideoCard
 * /> (clique para carregar, nunca baixa sozinho — ver o componente).
 *
 * `videoFunilUrl`/`videoTarefasUrl` vêm de Comercial > Website — vazio usa a
 * gravação local empacotada no repo, preenchido troca a demonstração sem
 * precisar de deploy (ex.: quando um vídeo melhor for hospedado externamente).
 */
export function PlataformaEmAcao({
  videoFunilUrl,
  videoTarefasUrl,
}: {
  videoFunilUrl: string;
  videoTarefasUrl: string;
}) {
  return (
    <div className="space-y-20">
      <div className="mb-14 text-center">
        <h2 className="mb-4 text-3xl font-bold text-navy-900 sm:text-4xl">
          A plataforma funcionando de verdade
        </h2>
        <p className="mx-auto max-w-2xl text-lg text-gray-600">
          Sem mockup ilustrativo: telas e gravações reais de quem já usa a
          plataforma no dia a dia.
        </p>
      </div>

      {/* Funil de vendas — texto → vídeo */}
      <div className="grid items-center gap-10 lg:grid-cols-2">
        <div>
          <span className="mb-4 inline-flex h-12 w-12 items-center justify-center rounded-xl bg-gradient-to-br from-cyan-500 to-blue-500">
            <KanbanSquare className="h-6 w-6 text-white" />
          </span>
          <h3 className="mb-3 text-2xl font-bold text-navy-900">
            Funil de vendas visual
          </h3>
          <p className="leading-relaxed text-gray-600">
            Cada lead vira um card que você arrasta entre as etapas do funil —
            do primeiro contato até o fechamento. Sem planilha, sem caderno, sem
            perder de vista quem está esperando resposta.
          </p>
          <ul className="mt-5 space-y-2">
            {[
              "Etapas personalizáveis por tipo de negócio",
              "Valor de cada oportunidade sempre visível",
              "Relatórios do funil com um clique",
            ].map((item) => (
              <li
                key={item}
                className="flex items-start gap-2 text-sm text-gray-600"
              >
                <Check className="mt-0.5 h-4 w-4 flex-shrink-0 text-cyan-500" />
                {item}
              </li>
            ))}
          </ul>
        </div>
        <InlineVideoCard
          videoSrc={
            videoFunilUrl || "/imgs/crm-whatsapp-ia/demo-funil-vendas.mp4"
          }
          posterSrc="/imgs/crm-whatsapp-ia/poster-funil.png"
          alt="Demonstração real do funil de vendas (CRM) da plataforma"
        />
      </div>

      {/* Tarefas — vídeo → texto (invertido no desktop) */}
      <div className="grid items-center gap-10 lg:grid-cols-2">
        <div className="lg:order-2">
          <span className="mb-4 inline-flex h-12 w-12 items-center justify-center rounded-xl bg-gradient-to-br from-orange-500 to-orange-400">
            <CheckSquare className="h-6 w-6 text-white" />
          </span>
          <h3 className="mb-3 text-2xl font-bold text-navy-900">
            Tarefas e organização da equipe
          </h3>
          <p className="leading-relaxed text-gray-600">
            Cada follow-up vira uma tarefa com responsável e prazo — nada fica
            só na cabeça de alguém. A equipe sabe exatamente o que fazer a
            seguir com cada contato.
          </p>
          <ul className="mt-5 space-y-2">
            {[
              "Atribuição de responsável por tarefa",
              "Prazos e status sempre visíveis",
              "Menos tarefas manuais esquecidas",
            ].map((item) => (
              <li
                key={item}
                className="flex items-start gap-2 text-sm text-gray-600"
              >
                <Check className="mt-0.5 h-4 w-4 flex-shrink-0 text-orange-500" />
                {item}
              </li>
            ))}
          </ul>
        </div>
        <div className="lg:order-1">
          <InlineVideoCard
            videoSrc={
              videoTarefasUrl || "/imgs/crm-whatsapp-ia/demo-tarefas.mp4"
            }
            posterSrc="/imgs/crm-whatsapp-ia/poster-tarefas.png"
            alt="Demonstração real da gestão de tarefas da plataforma"
          />
        </div>
      </div>

      {/* Atendimento real — texto → imagem */}
      <div className="grid items-center gap-10 lg:grid-cols-2">
        <div>
          <span className="mb-4 inline-flex h-12 w-12 items-center justify-center rounded-xl bg-gradient-to-br from-green-500 to-cyan-500">
            <MessagesSquare className="h-6 w-6 text-white" />
          </span>
          <h3 className="mb-3 text-2xl font-bold text-navy-900">
            IA respondendo no WhatsApp, com CRM ao lado
          </h3>
          <p className="leading-relaxed text-gray-600">
            A IA conversa com o lead no mesmo WhatsApp de sempre enquanto o
            painel &quot;Leads de hoje&quot; mostra em tempo real quem já foi
            respondido, quem está em atendimento e o tempo médio de resposta.
          </p>
          <ul className="mt-5 space-y-2">
            {[
              "Respostas em segundos, qualquer hora do dia",
              "Cada conversa some direto no CRM",
              "Equipe assume a conversa quando quiser",
            ].map((item) => (
              <li
                key={item}
                className="flex items-start gap-2 text-sm text-gray-600"
              >
                <Check className="mt-0.5 h-4 w-4 flex-shrink-0 text-green-500" />
                {item}
              </li>
            ))}
          </ul>
        </div>
        <div className="relative mx-auto aspect-[4/3] w-full max-w-lg overflow-hidden rounded-2xl border border-gray-200 shadow-xl">
          <Image
            src="/imgs/crm-whatsapp-ia/mockup-whatsapp-advogados.png"
            alt="IA respondendo pelo WhatsApp com o painel de leads do CRM ao lado, em tempo real"
            fill
            sizes="(max-width: 768px) 100vw, 32rem"
            className="object-cover"
          />
        </div>
      </div>
    </div>
  );
}
