"use client";

import { useState } from "react";
import { Container } from "@frontend/components/ui/Container";
import { Section } from "@frontend/components/ui/Section";
import { Card, CardContent } from "@frontend/components/ui/Card";
import { ChevronDown, ChevronUp } from "lucide-react";
import { cn } from "@/utils/utils";

const faqs = [
  {
    question: "Com o que a LeadForge Digital trabalha?",
    answer:
      "Somos uma agência de marketing, automação e tecnologia para pequenos negócios. Unimos tráfego pago, sites e landing pages, CRM, automação de atendimento e presença local (Google Meu Negócio e SEO) para gerar leads e organizar o comercial.",
  },
  {
    question: "Para que tipo de negócio vocês são indicados?",
    answer:
      "Pequenos negócios locais e prestadores de serviço — salões, barbearias e estética, clínicas e saúde, advocacia, pet shops, comércio local e profissionais que precisam atrair clientes e organizar o atendimento.",
  },
  {
    question: "O que é o diagnóstico digital?",
    answer:
      "É uma análise do seu momento digital: presença online, captação de leads, atendimento e processos comerciais. A partir dele indicamos o caminho mais eficiente para o seu negócio, sem compromisso.",
  },
  {
    question: "Como funciona a gestão de tráfego pago?",
    answer:
      "Cuidamos da configuração das contas, criação e otimização das campanhas no Google Ads e Meta Ads, e acompanhamento dos resultados com foco em leads qualificados e retorno — não em métricas de vaidade.",
  },
  {
    question: "Como a automação e o CRM ajudam meu atendimento?",
    answer:
      "Organizamos os contatos em um funil, automatizamos respostas e follow-ups e centralizamos as oportunidades. O resultado é menos retrabalho, nenhum lead esquecido e um comercial mais previsível.",
  },
  {
    question: "Vocês criam o site e as landing pages?",
    answer:
      "Sim. Desenvolvemos sites institucionais e landing pages rápidos, responsivos e otimizados para SEO e conversão — feitos para o cliente encontrar, chamar e comprar com mais facilidade.",
  },
  {
    question: "Trabalham com presença local (Google Meu Negócio)?",
    answer:
      "Sim. Estruturamos e otimizamos o perfil do Google Meu Negócio e o SEO local para o seu negócio aparecer quando as pessoas pesquisam por serviços na sua região.",
  },
  {
    question: "Como acompanho os resultados?",
    answer:
      "Você recebe relatórios periódicos e reuniões de acompanhamento com a leitura do que foi feito, dos resultados e dos próximos passos — em linguagem clara, sem jargão técnico.",
  },
  {
    question: "Preciso de contrato longo? Posso cancelar?",
    answer:
      "Os serviços recorrentes são mensais e podem ser encerrados com aviso prévio combinado em contrato. Trabalhamos para entregar resultado e manter a parceria pela entrega, não pela amarração.",
  },
  {
    question: "Posso contratar só um serviço, sem o pacote completo?",
    answer:
      "Sim. Além dos pacotes mensais, você pode contratar serviços avulsos como landing page, setup de anúncios, Google Meu Negócio ou automação de atendimento.",
  },
];

export function FAQ() {
  const [openItems, setOpenItems] = useState<number[]>([]);

  const toggleItem = (index: number) => {
    setOpenItems((prev) =>
      prev.includes(index)
        ? prev.filter((item) => item !== index)
        : [...prev, index],
    );
  };

  const structuredData = {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: faqs.map((faq) => ({
      "@type": "Question",
      name: faq.question,
      acceptedAnswer: {
        "@type": "Answer",
        text: faq.answer,
      },
    })),
  };

  const leftColumnFaqs = faqs.filter((_, index) => index % 2 === 0);
  const rightColumnFaqs = faqs.filter((_, index) => index % 2 === 1);

  const renderFAQColumn = (faqList: typeof faqs, startIndex: number) => (
    <div className="space-y-4">
      {faqList.map((faq, index) => {
        const globalIndex = startIndex + index * 2;
        return (
          <Card key={globalIndex} className="overflow-hidden">
            <button
              type="button"
              onClick={() => toggleItem(globalIndex)}
              aria-expanded={openItems.includes(globalIndex)}
              aria-controls={`faq-resposta-${globalIndex}`}
              className="w-full p-6 text-left hover:bg-zinc-50 dark:hover:bg-zinc-800 transition-colors"
            >
              <div className="flex items-center justify-between">
                <h3 className="text-lg font-semibold text-zinc-900 dark:text-white pr-4">
                  {faq.question}
                </h3>
                {openItems.includes(globalIndex) ? (
                  <ChevronUp className="h-5 w-5 text-zinc-500 flex-shrink-0" />
                ) : (
                  <ChevronDown className="h-5 w-5 text-zinc-500 flex-shrink-0" />
                )}
              </div>
            </button>

            <div
              id={`faq-resposta-${globalIndex}`}
              className={cn(
                "overflow-hidden transition-all duration-300",
                openItems.includes(globalIndex)
                  ? "max-h-96 opacity-100"
                  : "max-h-0 opacity-0",
              )}
            >
              <CardContent className="pt-0 pb-6">
                <p className="text-zinc-600 dark:text-zinc-400 leading-relaxed">
                  {faq.answer}
                </p>
              </CardContent>
            </div>
          </Card>
        );
      })}
    </div>
  );

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: JSON.stringify(structuredData),
        }}
      />

      <Section id="faq" background="default">
        <Container>
          <div className="text-center mb-16">
            <h2 className="text-3xl sm:text-4xl font-bold text-zinc-900 dark:text-white mb-4">
              Perguntas Frequentes
            </h2>
            <p className="text-xl text-zinc-600 dark:text-zinc-400 max-w-3xl mx-auto">
              Tire suas dúvidas sobre nossos serviços e processos
            </p>
          </div>

          <div className="max-w-7xl mx-auto">
            <div className="grid lg:grid-cols-2 gap-8">
              <div>{renderFAQColumn(leftColumnFaqs, 0)}</div>
              <div>{renderFAQColumn(rightColumnFaqs, 1)}</div>
            </div>
          </div>
        </Container>
      </Section>
    </>
  );
}
