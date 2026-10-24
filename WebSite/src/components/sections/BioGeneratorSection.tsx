import { Sparkles, Zap, Target, ClipboardList } from "lucide-react";
import { Container } from "@frontend/components/ui/Container";
import { Section } from "@frontend/components/ui/Section";
import { BioGeneratorForm } from "../ferramentas/BioGeneratorForm";

const BENEFICIOS = [
  {
    icon: Zap,
    titulo: "Resultado em segundos",
    descricao: "Sem perder tempo tentando encontrar as palavras certas.",
  },
  {
    icon: Target,
    titulo: "Feita para o seu objetivo",
    descricao:
      "Escolha entre vender mais, gerar autoridade, conquistar seguidores ou receber contatos.",
  },
  {
    icon: ClipboardList,
    titulo: "5 versões personalizadas",
    descricao:
      "Receba diferentes estilos e escolha a bio que mais combina com você.",
  },
];

/**
 * Primeiro produto digital de compra imediata do site: gerador de bio para
 * Instagram com IA, com prévia grátis e desbloqueio pago (Mercado Pago).
 * Fica entre o LeadForge Flow e os serviços tradicionais — mostra que
 * também existem ferramentas prontas pra comprar e usar agora.
 */
export function BioGeneratorSection() {
  return (
    <Section background="muted" id="gerador-de-bio">
      <Container>
        <div className="grid items-center gap-12 lg:grid-cols-2">
          <div>
            {/* orange-800 no texto: sobre o fundo claro do badge, o orange-600
                dava 3,0:1 e reprovava no WCAG AA. A borda e o fundo laranja da
                marca ficam como estão — só o texto escurece. */}
            <span className="mb-5 inline-flex items-center gap-2 rounded-full border border-orange-400/30 bg-orange-400/10 px-4 py-2 text-sm font-semibold text-orange-800">
              <Sparkles className="h-4 w-4" />
              Ferramenta com Inteligência Artificial
            </span>

            <h2 className="mb-5 text-3xl font-extrabold leading-tight text-navy-900 sm:text-4xl">
              Sua bio está fazendo as pessoas seguirem ou irem embora?
            </h2>

            <p className="mb-8 text-lg leading-relaxed text-navy-800/80">
              Crie uma bio profissional para Instagram em segundos. Conte o que
              você faz, escolha seu objetivo e receba opções personalizadas para
              atrair seguidores, clientes e oportunidades.
            </p>

            <ul className="space-y-5">
              {BENEFICIOS.map((b) => (
                <li key={b.titulo} className="flex items-start gap-3.5">
                  <span className="mt-0.5 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-orange-500/15 to-cyan-500/15">
                    <b.icon className="h-4.5 w-4.5 text-orange-600" />
                  </span>
                  <div>
                    <p className="font-semibold text-navy-900">{b.titulo}</p>
                    <p className="text-sm text-navy-800/80">{b.descricao}</p>
                  </div>
                </li>
              ))}
            </ul>
          </div>

          <BioGeneratorForm />
        </div>
      </Container>
    </Section>
  );
}
