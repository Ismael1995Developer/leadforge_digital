import Image from "next/image";
import { MessageCircle, Users2, History } from "lucide-react";

const BENEFICIOS = [
  {
    icon: MessageCircle,
    titulo: "Mesmo número, mesma conversa",
    descricao:
      "Seus clientes continuam falando com o WhatsApp que já conhecem — nada muda do lado deles.",
  },
  {
    icon: History,
    titulo: "Histórico preservado",
    descricao:
      "As conversas que já aconteciam no WhatsApp Business continuam acessíveis, sem perder contexto.",
  },
  {
    icon: Users2,
    titulo: "Equipe e IA lado a lado",
    descricao:
      "Sua equipe pode assumir qualquer conversa a qualquer momento — a IA nunca substitui, só ajuda.",
  },
];

/**
 * Explica Coexistência em linguagem comercial, sem jargão técnico: quando
 * disponível/compatível com a conta, a operação se integra à plataforma sem
 * abrir mão da experiência do WhatsApp Business que a equipe já usa.
 */
export function WhatsAppCoexistencia() {
  return (
    <div className="grid items-center gap-12 lg:grid-cols-2">
      <div className="relative mx-auto w-full max-w-md lg:order-1">
        <div className="relative aspect-[1003/1568] overflow-hidden rounded-3xl border border-white/10 shadow-2xl">
          <Image
            src="/imgs/crm-whatsapp-ia/mockup-whatsapp-clinica.png"
            alt="Atendimento real pelo WhatsApp, com a IA respondendo e o CRM organizando os leads ao lado"
            fill
            sizes="(max-width: 768px) 100vw, 28rem"
            className="object-contain"
          />
        </div>
      </div>

      <div className="lg:order-2">
        <span className="mb-5 inline-flex items-center gap-2 rounded-full border border-green-400/30 bg-green-400/10 px-4 py-2 text-sm font-semibold text-green-300">
          <MessageCircle className="h-4 w-4" />
          Coexistência
        </span>
        <h2 className="mb-4 text-3xl font-bold text-white sm:text-4xl">
          Seu WhatsApp continua sendo seu.
          <br />A tecnologia trabalha junto com ele.
        </h2>
        <p className="mb-8 text-lg leading-relaxed text-navy-100/80">
          Quando disponível e compatível com a sua conta, a Coexistência integra
          sua operação à plataforma mantendo uma experiência bem próxima do
          WhatsApp Business que a sua equipe já usa no dia a dia — sem trocar de
          número, sem reaprender do zero.
        </p>
        <div className="space-y-5">
          {BENEFICIOS.map((b) => {
            const Icon = b.icon;
            return (
              <div key={b.titulo} className="flex items-start gap-4">
                <span className="inline-flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-green-500/20 to-cyan-500/20">
                  <Icon className="h-5 w-5 text-green-300" />
                </span>
                <div>
                  <p className="font-semibold text-white">{b.titulo}</p>
                  <p className="mt-0.5 text-sm text-navy-100/70">
                    {b.descricao}
                  </p>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
