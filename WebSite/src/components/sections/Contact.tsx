"use client";

import { useState } from "react";
import Link from "next/link";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Container } from "@frontend/components/ui/Container";
import { Section } from "@frontend/components/ui/Section";
import { Card, CardContent, CardHeader } from "@frontend/components/ui/Card";
import { Button } from "@frontend/components/ui/Button";
import { MessageCircle, Mail, MapPin, Send, CheckCircle } from "lucide-react";
import { contactFormSchema, type ContactFormData } from "@/utils/validations";
import { maskPhone } from "@backend/lib/shared/masks";
import { EMPRESA } from "@backend/lib/site";
import { trackFbqEvent, trackGaLead } from "@backend/lib/tracking";
import { MetaContactLink } from "@website/components/shared/MetaContactLink";

export function Contact() {
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isSubmitted, setIsSubmitted] = useState(false);

  const {
    register,
    handleSubmit,
    formState: { errors },
    reset,
    setValue,
  } = useForm<ContactFormData>({
    resolver: zodResolver(contactFormSchema),
  });

  const telefoneReg = register("telefone");

  const onSubmit = async (data: ContactFormData) => {
    setIsSubmitting(true);
    const eventId = crypto.randomUUID();

    try {
      // Enviar e-mail através da API
      const response = await fetch("/api/email/send", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          type: "contact",
          eventId,
          pageUrl: window.location.href,
          data: {
            nome: data.nome,
            email: data.email,
            telefone: data.telefone,
            servico: data.servico,
            mensagem: data.mensagem,
          },
        }),
      });

      const result = await response.json();

      if (!response.ok || !result.success) {
        throw new Error(result.error || "Erro ao enviar mensagem");
      }

      trackFbqEvent(
        "Lead",
        { content_name: "orcamento", servico: data.servico },
        result.eventId ?? eventId,
      );
      trackGaLead("orcamento", {
        dedupKey: result.eventId ?? eventId,
        extra: { servico: data.servico },
      });
      setIsSubmitted(true);
      reset();

      // Resetar mensagem de sucesso após 5 segundos
      setTimeout(() => setIsSubmitted(false), 5000);
    } catch (error: unknown) {
      console.error("Erro ao enviar formulário:", error);
      const errorMessage =
        error instanceof Error
          ? error.message
          : "Erro ao enviar mensagem. Tente novamente ou entre em contato pelo WhatsApp.";
      alert(errorMessage);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Section id="contato" background="muted">
      <Container>
        <div className="text-center mb-16">
          <h2 className="text-3xl sm:text-4xl font-bold text-zinc-900 dark:text-white mb-4">
            Vamos trabalhar juntos?
          </h2>
          <p className="text-xl text-zinc-600 dark:text-zinc-400 max-w-3xl mx-auto">
            Entre em contato e vamos conversar sobre seu projeto
          </p>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-12">
          {/* Formulário */}
          <Card>
            <CardHeader>
              <h3 className="text-2xl font-bold text-zinc-900 dark:text-white">
                Solicitar Orçamento
              </h3>
              <p className="text-zinc-600 dark:text-zinc-400">
                Preencha o formulário e entraremos em contato em até 24h
              </p>
            </CardHeader>

            <CardContent>
              {isSubmitted && (
                <div className="mb-6 p-4 bg-cyan-50 dark:bg-cyan-900/20 border border-cyan-200 dark:border-cyan-800 rounded-lg flex items-center">
                  <CheckCircle className="h-5 w-5 text-cyan-600 dark:text-cyan-400 mr-3" />
                  <p className="text-cyan-800 dark:text-cyan-200 font-medium">
                    Mensagem enviada com sucesso! Entraremos em contato em
                    breve.
                  </p>
                </div>
              )}

              <form onSubmit={handleSubmit(onSubmit)} className="space-y-6">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label
                      htmlFor="nome"
                      className="block text-sm font-medium text-zinc-700 dark:text-zinc-300 mb-2"
                    >
                      Nome completo *
                    </label>
                    <input
                      type="text"
                      id="nome"
                      {...register("nome")}
                      className="w-full px-4 py-3 border border-zinc-300 dark:border-zinc-600 rounded-lg focus:ring-2 focus:ring-navy-500 focus:border-transparent bg-white dark:bg-zinc-800 text-zinc-900 dark:text-white"
                      placeholder="Seu nome completo"
                    />
                    {errors.nome && (
                      <p className="mt-1 text-sm text-red-600 dark:text-red-400">
                        {errors.nome.message}
                      </p>
                    )}
                  </div>

                  <div>
                    <label
                      htmlFor="email"
                      className="block text-sm font-medium text-zinc-700 dark:text-zinc-300 mb-2"
                    >
                      E-mail *
                    </label>
                    <input
                      type="email"
                      id="email"
                      {...register("email")}
                      className="w-full px-4 py-3 border border-zinc-300 dark:border-zinc-600 rounded-lg focus:ring-2 focus:ring-navy-500 focus:border-transparent bg-white dark:bg-zinc-800 text-zinc-900 dark:text-white"
                      placeholder="seu@email.com"
                    />
                    {errors.email && (
                      <p className="mt-1 text-sm text-red-600 dark:text-red-400">
                        {errors.email.message}
                      </p>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label
                      htmlFor="telefone"
                      className="block text-sm font-medium text-zinc-700 dark:text-zinc-300 mb-2"
                    >
                      Telefone
                    </label>
                    <input
                      type="tel"
                      id="telefone"
                      {...telefoneReg}
                      onChange={(e) => {
                        const masked = maskPhone(e.target.value);
                        setValue("telefone", masked);
                        e.target.value = masked;
                        telefoneReg.onChange(e);
                      }}
                      className="w-full px-4 py-3 border border-zinc-300 dark:border-zinc-600 rounded-lg focus:ring-2 focus:ring-navy-500 focus:border-transparent bg-white dark:bg-zinc-800 text-zinc-900 dark:text-white"
                      placeholder="(xx) xxxxx-xxxx"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="servico"
                      className="block text-sm font-medium text-zinc-700 dark:text-zinc-300 mb-2"
                    >
                      Tipo de serviço *
                    </label>
                    <select
                      id="servico"
                      {...register("servico")}
                      className="w-full px-4 py-3 border border-zinc-300 dark:border-zinc-600 rounded-lg focus:ring-2 focus:ring-navy-500 focus:border-transparent bg-white dark:bg-zinc-800 text-zinc-900 dark:text-white"
                    >
                      <option value="">Selecione um serviço</option>
                      <option value="diagnostico">Diagnóstico Digital</option>
                      <option value="marketing-mensal">
                        Gestão de Marketing Mensal
                      </option>
                      <option value="trafego-pago">Tráfego Pago</option>
                      <option value="site-landing">Site / Landing Page</option>
                      <option value="automacao">
                        Automação de Atendimento
                      </option>
                      <option value="crm">CRM / Organização Comercial</option>
                      <option value="seo-local">
                        Google Meu Negócio / SEO Local
                      </option>
                      <option value="outros">Outros</option>
                    </select>
                    {errors.servico && (
                      <p className="mt-1 text-sm text-red-600 dark:text-red-400">
                        {errors.servico.message}
                      </p>
                    )}
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="mensagem"
                    className="block text-sm font-medium text-zinc-700 dark:text-zinc-300 mb-2"
                  >
                    Mensagem *
                  </label>
                  <textarea
                    id="mensagem"
                    rows={5}
                    {...register("mensagem")}
                    className="w-full px-4 py-3 border border-zinc-300 dark:border-zinc-600 rounded-lg focus:ring-2 focus:ring-navy-500 focus:border-transparent bg-white dark:bg-zinc-800 text-zinc-900 dark:text-white resize-none"
                    placeholder="Conte-me mais sobre seu projeto..."
                  />
                  {errors.mensagem && (
                    <p className="mt-1 text-sm text-red-600 dark:text-red-400">
                      {errors.mensagem.message}
                    </p>
                  )}
                </div>

                <Button
                  type="submit"
                  variant="gradient"
                  size="lg"
                  className="w-full"
                  disabled={isSubmitting}
                >
                  {isSubmitting ? (
                    <>
                      <div className="animate-spin rounded-full h-5 w-5 border-b-2 border-white mr-2" />
                      Enviando...
                    </>
                  ) : (
                    <>
                      <Send className="h-5 w-5 mr-2" />
                      Enviar Mensagem
                    </>
                  )}
                </Button>
                <p className="text-center text-xs text-zinc-500 dark:text-zinc-400">
                  Os dados enviados são tratados conforme a nossa{" "}
                  <Link
                    href="/politicas/privacidade"
                    className="font-medium underline hover:text-zinc-700 dark:hover:text-zinc-200"
                  >
                    Política de Privacidade
                  </Link>
                  .
                </p>
              </form>
            </CardContent>
          </Card>

          {/* Informações de contato */}
          <div className="space-y-8">
            <Card>
              <CardHeader>
                <h3 className="text-2xl font-bold text-zinc-900 dark:text-white">
                  Informações de Contato
                </h3>
                <p className="text-zinc-600 dark:text-zinc-400">
                  Outras formas de entrar em contato
                </p>
              </CardHeader>

              <CardContent className="space-y-6">
                <div className="flex items-start space-x-4">
                  <div className="flex-shrink-0">
                    <div className="w-12 h-12 bg-green-100 dark:bg-green-900 rounded-lg flex items-center justify-center">
                      <MessageCircle className="h-6 w-6 text-green-600 dark:text-green-400" />
                    </div>
                  </div>
                  <div>
                    <h4 className="font-semibold text-zinc-900 dark:text-white">
                      WhatsApp
                    </h4>
                    <p className="text-zinc-600 dark:text-zinc-400">
                      Resposta rápida
                    </p>
                    <MetaContactLink
                      source="contact_info"
                      href={`https://wa.me/${EMPRESA.whatsapp}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-navy-600 dark:text-navy-400 hover:underline"
                    >
                      {EMPRESA.telefoneExibicao}
                    </MetaContactLink>
                  </div>
                </div>

                <div className="flex items-start space-x-4">
                  <div className="flex-shrink-0">
                    <div className="w-12 h-12 bg-blue-100 dark:bg-blue-900 rounded-lg flex items-center justify-center">
                      <Mail className="h-6 w-6 text-blue-600 dark:text-blue-400" />
                    </div>
                  </div>
                  <div>
                    <h4 className="font-semibold text-zinc-900 dark:text-white">
                      E-mail
                    </h4>
                    <p className="text-zinc-600 dark:text-zinc-400">
                      Resposta em até 24h
                    </p>
                    <a
                      href={`mailto:${EMPRESA.email}`}
                      className="text-navy-600 dark:text-navy-400 hover:underline"
                    >
                      {EMPRESA.email}
                    </a>
                  </div>
                </div>

                <div className="flex items-start space-x-4">
                  <div className="flex-shrink-0">
                    <div className="w-12 h-12 bg-cyan-100 dark:bg-cyan-900 rounded-lg flex items-center justify-center">
                      <MapPin className="h-6 w-6 text-cyan-600 dark:text-cyan-400" />
                    </div>
                  </div>
                  <div>
                    <h4 className="font-semibold text-zinc-900 dark:text-white">
                      Localização
                    </h4>
                    <p className="text-zinc-600 dark:text-zinc-400">
                      {EMPRESA.enderecoExibicao}
                    </p>
                  </div>
                </div>
              </CardContent>
            </Card>

            {/* CTA direto */}
            <Card className="gradient-brand text-white">
              <CardContent className="p-6 text-center">
                <h3 className="text-xl font-bold mb-2">
                  Precisa de uma resposta mais rápida?
                </h3>
                <p className="mb-4 opacity-90">
                  Chame no WhatsApp para conversarmos agora mesmo
                </p>
                <Button
                  variant="outline"
                  size="lg"
                  className="border-white text-white hover:bg-white hover:text-navy-600"
                  asChild
                >
                  <MetaContactLink
                    source="contact_cta"
                    href={`https://wa.me/${EMPRESA.whatsapp}`}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    <MessageCircle className="h-5 w-5 mr-2" />
                    Chamar no WhatsApp
                  </MetaContactLink>
                </Button>
              </CardContent>
            </Card>
          </div>
        </div>
      </Container>
    </Section>
  );
}
