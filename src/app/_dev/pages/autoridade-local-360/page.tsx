"use client";

import { useState, useMemo } from "react";
import Link from "next/link";
import { Container } from "../../../components/ui/Container";
import { Section } from "../../../components/ui/Section";
import { Button } from "../../../components/ui/Button";
import { Card, CardContent, CardHeader } from "../../../components/ui/Card";
import { Badge } from "../../../components/ui/Badge";
import {
  Check,
  MapPin,
  Target,
  TrendingUp,
  BarChart3,
  Users,
  Zap,
  Shield,
  Search,
  MessageCircle,
  Sparkles,
  Star,
  Monitor,
  Facebook,
  Bot,
  Image as ImageIcon,
} from "lucide-react";

// Função para gerar número pseudoaleatório com seed (garante consistência SSR/CSR)
function seededRandom(seed: number) {
  const x = Math.sin(seed) * 10000;
  return x - Math.floor(x);
}

// Componente de estrelas animadas
function AnimatedStars() {
  const stars = useMemo(() => {
    return Array.from({ length: 80 }).map((_, i) => {
      const seed = i * 0.1;
      const leftVal = seededRandom(seed) * 100;
      const topVal = seededRandom(seed + 1) * 100;
      const widthVal = seededRandom(seed + 2) * 2 + 1;
      const heightVal = seededRandom(seed + 3) * 2 + 1;
      const opacityVal = seededRandom(seed + 4) * 0.5 + 0.2;
      const delayVal = seededRandom(seed + 5) * 3;
      const durationVal = seededRandom(seed + 6) * 2 + 1;

      return {
        left: `${Number(leftVal.toFixed(4))}%`,
        top: `${Number(topVal.toFixed(4))}%`,
        width: `${Number(widthVal.toFixed(4))}px`,
        height: `${Number(heightVal.toFixed(4))}px`,
        opacity: Number(opacityVal.toFixed(6)),
        animationDelay: `${Number(delayVal.toFixed(4))}s`,
        animationDuration: `${Number(durationVal.toFixed(4))}s`,
      };
    });
  }, []);

  return (
    <div className="absolute inset-0 overflow-hidden">
      {stars.map((star, i) => (
        <div
          key={i}
          className="absolute rounded-full bg-indigo-400/30 dark:bg-cyan-400/40 animate-pulse"
          style={star}
        />
      ))}
    </div>
  );
}

// Componente de linhas de código animadas
function AnimatedCodeLines() {
  const codeLines = [
    { text: "const sistemaLeads = await build();", delay: 0 },
    { text: "function gerarLeads() { return 'clientes'; }", delay: 0.5 },
    { text: "const seoLocal = { geo: true, otimizado: true };", delay: 1 },
    { text: "export default AutoridadeLocal360;", delay: 1.5 },
    { text: "async function monitorar() { return 'resultados'; }", delay: 2 },
    { text: "const analytics = { leads: 72, conversao: '15%' };", delay: 2.5 },
  ];

  return (
    <div className="absolute inset-0 overflow-hidden pointer-events-none opacity-15 dark:opacity-20">
      {codeLines.map((line, i) => (
        <div
          key={i}
          className="absolute font-mono text-xs text-indigo-500 dark:text-cyan-400 whitespace-nowrap animate-scroll-code"
          style={{
            top: `${10 + i * 14}%`,
            animationDelay: `${line.delay}s`,
            animationDuration: `${18 + i * 2}s`,
          }}
        >
          {line.text}
        </div>
      ))}
    </div>
  );
}

export default function AutoridadeLocal360Page() {
  const [selectedExtras, setSelectedExtras] = useState<Set<string>>(new Set());
  const [hasDomain, setHasDomain] = useState(false);
  const [hasHosting, setHasHosting] = useState(false);
  const [paymentType, setPaymentType] = useState<"parcelado" | "avista">(
    "parcelado",
  );

  const basePrice = 450.0;
  const parceladoPrice = 49.9;
  const domainPrice = 50.0;
  const hostingPrice = 40.0;
  const creativePrice = 50.0;

  const extras = [
    {
      id: "facebook-ads",
      name: "Facebook Ads",
      description: "Campanhas pagas no Facebook e Instagram",
      price: 0, // PIX separado
      icon: Facebook,
      isPix: true,
    },
    {
      id: "assistente-virtual",
      name: "Assistente Virtual",
      description: "Fluxo automatizado até 5 etapas",
      price: 0, // PIX separado
      icon: Bot,
      isPix: true,
    },
    {
      id: "criativos",
      name: "Criativos Profissionais",
      description: "Artes de divulgação (por unidade)",
      price: creativePrice,
      icon: ImageIcon,
      isPix: false,
    },
  ];

  const toggleExtra = (id: string) => {
    setSelectedExtras((prev) => {
      const newSet = new Set(prev);
      if (newSet.has(id)) {
        newSet.delete(id);
      } else {
        newSet.add(id);
      }
      return newSet;
    });
  };

  const calculateTotal = () => {
    let total = paymentType === "parcelado" ? 0 : basePrice;
    if (hasDomain) total += domainPrice;
    if (hasHosting) total += hostingPrice;
    selectedExtras.forEach((id) => {
      const extra = extras.find((e) => e.id === id);
      if (extra && !extra.isPix) {
        total += extra.price;
      }
    });
    return total;
  };

  const getCheckoutUrl = () => {
    const params = new URLSearchParams();
    params.set("item", "autoridade-local-360");
    params.set(
      "name",
      "Autoridade Local 360 - Sistema Completo de Geração de Clientes",
    );
    params.set(
      "description",
      "Sistema estruturado para gerar e medir clientes na sua região",
    );
    params.set("price", calculateTotal().toString());
    params.set("type", "service");
    params.set("paymentType", paymentType);
    if (paymentType === "parcelado") {
      params.set("installments", "12");
      params.set("installmentValue", parceladoPrice.toString());
    }
    return `/servicos-dev/checkout?${params.toString()}`;
  };

  return (
    <div className="min-h-screen">
      <main>
        {/* Hero Section */}
        <Section className="relative !bg-transparent pt-20 pb-16 overflow-hidden">
          {/* Background animado */}
          <div className="absolute inset-0 -z-10">
            <div className="absolute inset-0 bg-gradient-to-br from-indigo-50 via-purple-50/50 to-blue-50 dark:from-indigo-950/80 dark:via-purple-950/60 dark:to-zinc-900" />
            <AnimatedStars />
            <AnimatedCodeLines />
            <div className="absolute top-0 left-1/4 w-[500px] h-[500px] bg-indigo-400/10 dark:bg-indigo-500/5 rounded-full blur-[80px] animate-pulse" />
            <div
              className="absolute top-1/3 right-1/4 w-[400px] h-[400px] bg-purple-400/10 dark:bg-purple-500/5 rounded-full blur-[100px] animate-pulse"
              style={{ animationDelay: "1s" }}
            />
          </div>

          <Container>
            <div className="text-center max-w-4xl mx-auto relative z-10">
              <div className="inline-flex items-center justify-center w-20 h-20 bg-gradient-to-r from-indigo-600 to-blue-600 rounded-2xl mb-8 shadow-lg">
                <Target className="h-10 w-10 text-white" />
              </div>
              <h1 className="text-4xl sm:text-5xl lg:text-6xl font-bold text-zinc-900 dark:text-white mb-6 animate-fade-in-up">
                Autoridade Local 360
                <span className="block text-transparent bg-clip-text bg-gradient-to-r from-indigo-600 to-blue-600">
                  Sistema Completo de Geração de Clientes
                </span>
              </h1>
              <p
                className="text-xl text-zinc-600 dark:text-zinc-400 mb-8 max-w-3xl mx-auto leading-relaxed animate-fade-in-up"
                style={{ animationDelay: "0.2s" }}
              >
                Não vendemos apenas site. Entregamos um{" "}
                <strong className="text-zinc-900 dark:text-white">
                  sistema estruturado para gerar e medir clientes na sua região
                </strong>
                .
              </p>
              <div
                className="flex flex-wrap items-center justify-center gap-4 mb-8 animate-fade-in-up"
                style={{ animationDelay: "0.4s" }}
              >
                <Badge className="px-4 py-2 bg-emerald-500/20 border border-emerald-500/30 text-emerald-400">
                  <Users className="h-4 w-4 mr-2 inline" />
                  Para Profissionais Locais
                </Badge>
                <Badge className="px-4 py-2 bg-blue-500/20 border border-blue-500/30 text-blue-400">
                  <MapPin className="h-4 w-4 mr-2 inline" />
                  SEO + GEO Regional
                </Badge>
                <Badge className="px-4 py-2 bg-purple-500/20 border border-purple-500/30 text-purple-400">
                  <BarChart3 className="h-4 w-4 mr-2 inline" />
                  Relatórios Mensais
                </Badge>
              </div>
              <div
                className="flex flex-col sm:flex-row gap-4 justify-center animate-fade-in-up"
                style={{ animationDelay: "0.6s" }}
              >
                <Button
                  variant="primary"
                  size="lg"
                  className="bg-gradient-to-r from-indigo-600 via-purple-600 to-pink-600 hover:from-indigo-700 hover:via-purple-700 hover:to-pink-700 shadow-lg shadow-indigo-500/20 hover:shadow-xl hover:shadow-indigo-500/30"
                  asChild
                >
                  <a
                    href="https://wa.me/5554991492210?text=Olá! Gostaria de saber mais sobre o Autoridade Local 360"
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    <MessageCircle className="h-5 w-5 mr-2" />
                    Falar no WhatsApp
                  </a>
                </Button>
                <Button
                  variant="outline"
                  size="lg"
                  className="border-2 border-indigo-500 text-indigo-600 dark:text-indigo-400"
                  onClick={() => {
                    document
                      .getElementById("precos")
                      ?.scrollIntoView({ behavior: "smooth" });
                  }}
                >
                  Ver Preços
                </Button>
              </div>
            </div>
          </Container>
        </Section>

        {/* Seção: Prova Real */}
        <Section className="py-20 bg-white dark:bg-zinc-900">
          <Container>
            <div className="text-center mb-16">
              <h2 className="text-3xl sm:text-4xl font-bold text-zinc-900 dark:text-white mb-4">
                Resultados Reais para{" "}
                <span className="text-transparent bg-clip-text bg-gradient-to-r from-indigo-600 to-blue-600">
                  Profissionais Locais
                </span>
              </h2>
              <p className="text-xl text-zinc-600 dark:text-zinc-400 max-w-3xl mx-auto">
                Sistema comprovado para advogados, eletricistas, prestadores de
                serviço e pequenas empresas locais
              </p>
            </div>

            <div className="grid md:grid-cols-3 gap-8 mb-12">
              <Card className="text-center">
                <CardContent className="p-6">
                  <div className="inline-flex items-center justify-center w-16 h-16 bg-indigo-100 dark:bg-indigo-900 rounded-full mb-4">
                    <Users className="h-8 w-8 text-indigo-600 dark:text-indigo-400" />
                  </div>
                  <h3 className="text-3xl font-bold text-indigo-600 dark:text-indigo-400 mb-2">
                    72
                  </h3>
                  <p className="text-zinc-600 dark:text-zinc-400">
                    Leads Totais no Mês
                  </p>
                </CardContent>
              </Card>
              <Card className="text-center">
                <CardContent className="p-6">
                  <div className="inline-flex items-center justify-center w-16 h-16 bg-emerald-100 dark:bg-emerald-900 rounded-full mb-4">
                    <MessageCircle className="h-8 w-8 text-emerald-600 dark:text-emerald-400" />
                  </div>
                  <h3 className="text-3xl font-bold text-emerald-600 dark:text-emerald-400 mb-2">
                    40
                  </h3>
                  <p className="text-zinc-600 dark:text-zinc-400">
                    Cliques no WhatsApp
                  </p>
                </CardContent>
              </Card>
              <Card className="text-center">
                <CardContent className="p-6">
                  <div className="inline-flex items-center justify-center w-16 h-16 bg-blue-100 dark:bg-blue-900 rounded-full mb-4">
                    <TrendingUp className="h-8 w-8 text-blue-600 dark:text-blue-400" />
                  </div>
                  <h3 className="text-3xl font-bold text-blue-600 dark:text-blue-400 mb-2">
                    15%
                  </h3>
                  <p className="text-zinc-600 dark:text-zinc-400">
                    Taxa de Conversão
                  </p>
                </CardContent>
              </Card>
            </div>

            <div className="grid md:grid-cols-2 gap-6">
              <Card>
                <CardContent className="p-6">
                  <div className="flex items-start gap-4">
                    <div className="flex-shrink-0">
                      <div className="w-12 h-12 bg-indigo-100 dark:bg-indigo-900 rounded-full flex items-center justify-center">
                        <Star className="h-6 w-6 text-indigo-600 dark:text-indigo-400" />
                      </div>
                    </div>
                    <div>
                      <h3 className="text-lg font-bold text-zinc-900 dark:text-white mb-2">
                        Origem Orgânica: 18 leads
                      </h3>
                      <p className="text-zinc-600 dark:text-zinc-400">
                        SEO local funcionando. Seu site aparece quando clientes
                        buscam na sua região.
                      </p>
                    </div>
                  </div>
                </CardContent>
              </Card>
              <Card>
                <CardContent className="p-6">
                  <div className="flex items-start gap-4">
                    <div className="flex-shrink-0">
                      <div className="w-12 h-12 bg-blue-100 dark:bg-blue-900 rounded-full flex items-center justify-center">
                        <Facebook className="h-6 w-6 text-blue-600 dark:text-blue-400" />
                      </div>
                    </div>
                    <div>
                      <h3 className="text-lg font-bold text-zinc-900 dark:text-white mb-2">
                        Origem Facebook: 15 leads
                      </h3>
                      <p className="text-zinc-600 dark:text-zinc-400">
                        Campanhas direcionadas gerando resultados reais para seu
                        negócio.
                      </p>
                    </div>
                  </div>
                </CardContent>
              </Card>
            </div>
          </Container>
        </Section>

        {/* Seção: O que está incluído */}
        <Section className="py-20 bg-zinc-50 dark:bg-zinc-800">
          <Container>
            <div className="text-center mb-16">
              <h2 className="text-3xl sm:text-4xl font-bold text-zinc-900 dark:text-white mb-4">
                O que está{" "}
                <span className="text-transparent bg-clip-text bg-gradient-to-r from-indigo-600 to-blue-600">
                  Incluído
                </span>
              </h2>
              <p className="text-xl text-zinc-600 dark:text-zinc-400 max-w-3xl mx-auto">
                Um sistema completo, não apenas um site
              </p>
            </div>

            <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-6 mb-12">
              {/* Landing Page Estratégica */}
              <Card className="hover:shadow-xl transition-shadow">
                <CardHeader>
                  <div className="inline-flex items-center justify-center w-12 h-12 bg-indigo-100 dark:bg-indigo-900 rounded-lg mb-4">
                    <Monitor className="h-6 w-6 text-indigo-600 dark:text-indigo-400" />
                  </div>
                  <h3 className="text-xl font-bold text-zinc-900 dark:text-white mb-2">
                    Landing Page Estratégica
                  </h3>
                  <p className="text-zinc-600 dark:text-zinc-400 text-sm">
                    4 seções otimizadas para conversão
                  </p>
                </CardHeader>
                <CardContent>
                  <ul className="space-y-2">
                    <li className="flex items-start gap-2">
                      <Check className="h-5 w-5 text-emerald-500 flex-shrink-0 mt-0.5" />
                      <span className="text-sm text-zinc-600 dark:text-zinc-400">
                        Hero com headline orientada a benefício
                      </span>
                    </li>
                    <li className="flex items-start gap-2">
                      <Check className="h-5 w-5 text-emerald-500 flex-shrink-0 mt-0.5" />
                      <span className="text-sm text-zinc-600 dark:text-zinc-400">
                        Seção de prova real e depoimentos
                      </span>
                    </li>
                    <li className="flex items-start gap-2">
                      <Check className="h-5 w-5 text-emerald-500 flex-shrink-0 mt-0.5" />
                      <span className="text-sm text-zinc-600 dark:text-zinc-400">
                        Serviços e benefícios
                      </span>
                    </li>
                    <li className="flex items-start gap-2">
                      <Check className="h-5 w-5 text-emerald-500 flex-shrink-0 mt-0.5" />
                      <span className="text-sm text-zinc-600 dark:text-zinc-400">
                        Mini funil de captura
                      </span>
                    </li>
                  </ul>
                </CardContent>
              </Card>

              {/* Sistema de Inteligência */}
              <Card className="hover:shadow-xl transition-shadow">
                <CardHeader>
                  <div className="inline-flex items-center justify-center w-12 h-12 bg-blue-100 dark:bg-blue-900 rounded-lg mb-4">
                    <BarChart3 className="h-6 w-6 text-blue-600 dark:text-blue-400" />
                  </div>
                  <h3 className="text-xl font-bold text-zinc-900 dark:text-white mb-2">
                    Sistema de Inteligência de Leads
                  </h3>
                  <p className="text-zinc-600 dark:text-zinc-400 text-sm">
                    Rastreamento completo e relatórios
                  </p>
                </CardHeader>
                <CardContent>
                  <ul className="space-y-2">
                    <li className="flex items-start gap-2">
                      <Check className="h-5 w-5 text-emerald-500 flex-shrink-0 mt-0.5" />
                      <span className="text-sm text-zinc-600 dark:text-zinc-400">
                        Google Analytics configurado
                      </span>
                    </li>
                    <li className="flex items-start gap-2">
                      <Check className="h-5 w-5 text-emerald-500 flex-shrink-0 mt-0.5" />
                      <span className="text-sm text-zinc-600 dark:text-zinc-400">
                        Google Search Console
                      </span>
                    </li>
                    <li className="flex items-start gap-2">
                      <Check className="h-5 w-5 text-emerald-500 flex-shrink-0 mt-0.5" />
                      <span className="text-sm text-zinc-600 dark:text-zinc-400">
                        Rastreamento de origem
                      </span>
                    </li>
                    <li className="flex items-start gap-2">
                      <Check className="h-5 w-5 text-emerald-500 flex-shrink-0 mt-0.5" />
                      <span className="text-sm text-zinc-600 dark:text-zinc-400">
                        Relatório mensal por e-mail
                      </span>
                    </li>
                  </ul>
                </CardContent>
              </Card>

              {/* SEO + GEO */}
              <Card className="hover:shadow-xl transition-shadow">
                <CardHeader>
                  <div className="inline-flex items-center justify-center w-12 h-12 bg-purple-100 dark:bg-purple-900 rounded-lg mb-4">
                    <Search className="h-6 w-6 text-purple-600 dark:text-purple-400" />
                  </div>
                  <h3 className="text-xl font-bold text-zinc-900 dark:text-white mb-2">
                    SEO + GEO Estratégico
                  </h3>
                  <p className="text-zinc-600 dark:text-zinc-400 text-sm">
                    Otimização para sua região
                  </p>
                </CardHeader>
                <CardContent>
                  <ul className="space-y-2">
                    <li className="flex items-start gap-2">
                      <Check className="h-5 w-5 text-emerald-500 flex-shrink-0 mt-0.5" />
                      <span className="text-sm text-zinc-600 dark:text-zinc-400">
                        SEO local otimizado
                      </span>
                    </li>
                    <li className="flex items-start gap-2">
                      <Check className="h-5 w-5 text-emerald-500 flex-shrink-0 mt-0.5" />
                      <span className="text-sm text-zinc-600 dark:text-zinc-400">
                        GEO direcionado (cidade/estado)
                      </span>
                    </li>
                    <li className="flex items-start gap-2">
                      <Check className="h-5 w-5 text-emerald-500 flex-shrink-0 mt-0.5" />
                      <span className="text-sm text-zinc-600 dark:text-zinc-400">
                        Google Meu Negócio configurado
                      </span>
                    </li>
                    <li className="flex items-start gap-2">
                      <Check className="h-5 w-5 text-emerald-500 flex-shrink-0 mt-0.5" />
                      <span className="text-sm text-zinc-600 dark:text-zinc-400">
                        Otimização para termos regionais
                      </span>
                    </li>
                  </ul>
                </CardContent>
              </Card>

              {/* Performance */}
              <Card className="hover:shadow-xl transition-shadow">
                <CardHeader>
                  <div className="inline-flex items-center justify-center w-12 h-12 bg-emerald-100 dark:bg-emerald-900 rounded-lg mb-4">
                    <Zap className="h-6 w-6 text-emerald-600 dark:text-emerald-400" />
                  </div>
                  <h3 className="text-xl font-bold text-zinc-900 dark:text-white mb-2">
                    Performance e Acessibilidade
                  </h3>
                  <p className="text-zinc-600 dark:text-zinc-400 text-sm">
                    Site rápido e acessível
                  </p>
                </CardHeader>
                <CardContent>
                  <ul className="space-y-2">
                    <li className="flex items-start gap-2">
                      <Check className="h-5 w-5 text-emerald-500 flex-shrink-0 mt-0.5" />
                      <span className="text-sm text-zinc-600 dark:text-zinc-400">
                        Pagespeed otimizado
                      </span>
                    </li>
                    <li className="flex items-start gap-2">
                      <Check className="h-5 w-5 text-emerald-500 flex-shrink-0 mt-0.5" />
                      <span className="text-sm text-zinc-600 dark:text-zinc-400">
                        Estrutura leve
                      </span>
                    </li>
                    <li className="flex items-start gap-2">
                      <Check className="h-5 w-5 text-emerald-500 flex-shrink-0 mt-0.5" />
                      <span className="text-sm text-zinc-600 dark:text-zinc-400">
                        Acessibilidade básica (AEO)
                      </span>
                    </li>
                    <li className="flex items-start gap-2">
                      <Check className="h-5 w-5 text-emerald-500 flex-shrink-0 mt-0.5" />
                      <span className="text-sm text-zinc-600 dark:text-zinc-400">
                        Design responsivo
                      </span>
                    </li>
                  </ul>
                </CardContent>
              </Card>

              {/* WhatsApp Rastreável */}
              <Card className="hover:shadow-xl transition-shadow">
                <CardHeader>
                  <div className="inline-flex items-center justify-center w-12 h-12 bg-green-100 dark:bg-green-900 rounded-lg mb-4">
                    <MessageCircle className="h-6 w-6 text-green-600 dark:text-green-400" />
                  </div>
                  <h3 className="text-xl font-bold text-zinc-900 dark:text-white mb-2">
                    WhatsApp Rastreável
                  </h3>
                  <p className="text-zinc-600 dark:text-zinc-400 text-sm">
                    Monitoramento de cliques
                  </p>
                </CardHeader>
                <CardContent>
                  <ul className="space-y-2">
                    <li className="flex items-start gap-2">
                      <Check className="h-5 w-5 text-emerald-500 flex-shrink-0 mt-0.5" />
                      <span className="text-sm text-zinc-600 dark:text-zinc-400">
                        Botão CTA integrado
                      </span>
                    </li>
                    <li className="flex items-start gap-2">
                      <Check className="h-5 w-5 text-emerald-500 flex-shrink-0 mt-0.5" />
                      <span className="text-sm text-zinc-600 dark:text-zinc-400">
                        Rastreamento de cliques
                      </span>
                    </li>
                    <li className="flex items-start gap-2">
                      <Check className="h-5 w-5 text-emerald-500 flex-shrink-0 mt-0.5" />
                      <span className="text-sm text-zinc-600 dark:text-zinc-400">
                        Relatórios de conversão
                      </span>
                    </li>
                  </ul>
                </CardContent>
              </Card>

              {/* Protótipo Inicial */}
              <Card className="hover:shadow-xl transition-shadow border-2 border-indigo-500">
                <CardHeader>
                  <div className="inline-flex items-center justify-center w-12 h-12 bg-indigo-100 dark:bg-indigo-900 rounded-lg mb-4">
                    <Sparkles className="h-6 w-6 text-indigo-600 dark:text-indigo-400" />
                  </div>
                  <h3 className="text-xl font-bold text-zinc-900 dark:text-white mb-2">
                    Protótipo Inicial Cortesia
                  </h3>
                  <p className="text-zinc-600 dark:text-zinc-400 text-sm">
                    Layout inicial sem custo adicional
                  </p>
                </CardHeader>
                <CardContent>
                  <ul className="space-y-2">
                    <li className="flex items-start gap-2">
                      <Check className="h-5 w-5 text-emerald-500 flex-shrink-0 mt-0.5" />
                      <span className="text-sm text-zinc-600 dark:text-zinc-400">
                        Estrutura base
                      </span>
                    </li>
                    <li className="flex items-start gap-2">
                      <Check className="h-5 w-5 text-emerald-500 flex-shrink-0 mt-0.5" />
                      <span className="text-sm text-zinc-600 dark:text-zinc-400">
                        Design inicial
                      </span>
                    </li>
                    <li className="flex items-start gap-2">
                      <Check className="h-5 w-5 text-emerald-500 flex-shrink-0 mt-0.5" />
                      <span className="text-sm text-zinc-600 dark:text-zinc-400">
                        Mockup simples
                      </span>
                    </li>
                  </ul>
                </CardContent>
              </Card>
            </div>
          </Container>
        </Section>

        {/* Seção: Estrutura de Preço */}
        <Section id="precos" className="py-20 bg-white dark:bg-zinc-900">
          <Container>
            <div className="text-center mb-16">
              <h2 className="text-3xl sm:text-4xl font-bold text-zinc-900 dark:text-white mb-4">
                Estrutura de{" "}
                <span className="text-transparent bg-clip-text bg-gradient-to-r from-indigo-600 to-blue-600">
                  Preço
                </span>
              </h2>
              <p className="text-xl text-zinc-600 dark:text-zinc-400 max-w-3xl mx-auto">
                Investimento acessível com resultados comprovados
              </p>
            </div>

            <div className="max-w-4xl mx-auto">
              {/* Plano Principal */}
              <Card className="mb-8 border-2 border-indigo-500 shadow-xl">
                <CardHeader className="text-center pb-4">
                  <Badge className="mb-4 bg-gradient-to-r from-indigo-500 to-purple-500 text-white">
                    Plano Autoridade Local 360
                  </Badge>
                  <div className="flex items-center justify-center gap-4 mb-4">
                    <button
                      onClick={() => setPaymentType("parcelado")}
                      className={`px-6 py-3 rounded-lg font-semibold transition-all ${
                        paymentType === "parcelado"
                          ? "bg-indigo-600 text-white shadow-lg"
                          : "bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-400"
                      }`}
                    >
                      Parcelado
                    </button>
                    <button
                      onClick={() => setPaymentType("avista")}
                      className={`px-6 py-3 rounded-lg font-semibold transition-all ${
                        paymentType === "avista"
                          ? "bg-indigo-600 text-white shadow-lg"
                          : "bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-400"
                      }`}
                    >
                      À Vista
                    </button>
                  </div>
                  {paymentType === "parcelado" ? (
                    <div>
                      <div className="text-4xl font-bold text-indigo-600 dark:text-indigo-400 mb-2">
                        R$ 49,90
                      </div>
                      <div className="text-zinc-600 dark:text-zinc-400">
                        em até 12x no cartão
                      </div>
                      <div className="text-sm text-zinc-500 dark:text-zinc-500 mt-2">
                        Total: R$ 598,80
                      </div>
                    </div>
                  ) : (
                    <div>
                      <div className="text-4xl font-bold text-indigo-600 dark:text-indigo-400 mb-2">
                        R$ 450,00
                      </div>
                      <div className="text-zinc-600 dark:text-zinc-400">
                        Pagamento único
                      </div>
                      <div className="text-sm text-emerald-600 dark:text-emerald-400 mt-2">
                        Economia de R$ 148,80
                      </div>
                    </div>
                  )}
                </CardHeader>
                <CardContent>
                  <div className="space-y-4">
                    <div className="flex items-center justify-between p-4 bg-zinc-50 dark:bg-zinc-800 rounded-lg">
                      <div className="flex items-center gap-3">
                        <input
                          type="checkbox"
                          id="domain"
                          checked={hasDomain}
                          onChange={(e) => setHasDomain(e.target.checked)}
                          className="w-5 h-5 text-indigo-600 rounded"
                        />
                        <label
                          htmlFor="domain"
                          className="font-medium text-zinc-900 dark:text-white cursor-pointer"
                        >
                          Domínio (R$ 50,00 anual)
                        </label>
                      </div>
                    </div>
                    <div className="flex items-center justify-between p-4 bg-zinc-50 dark:bg-zinc-800 rounded-lg">
                      <div className="flex items-center gap-3">
                        <input
                          type="checkbox"
                          id="hosting"
                          checked={hasHosting}
                          onChange={(e) => setHasHosting(e.target.checked)}
                          className="w-5 h-5 text-indigo-600 rounded"
                        />
                        <label
                          htmlFor="hosting"
                          className="font-medium text-zinc-900 dark:text-white cursor-pointer"
                        >
                          Hospedagem (R$ 40,00 mensal)
                        </label>
                      </div>
                    </div>
                  </div>

                  {/* Extras */}
                  <div className="mt-6">
                    <h3 className="text-lg font-bold text-zinc-900 dark:text-white mb-4">
                      Extras Opcionais
                    </h3>
                    <div className="space-y-3">
                      {extras.map((extra) => {
                        const Icon = extra.icon;
                        const isSelected = selectedExtras.has(extra.id);
                        return (
                          <div
                            key={extra.id}
                            className={`flex items-center justify-between p-4 rounded-lg border-2 cursor-pointer transition-all ${
                              isSelected
                                ? "border-indigo-500 bg-indigo-50 dark:bg-indigo-900/20"
                                : "border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-800"
                            }`}
                            onClick={() => toggleExtra(extra.id)}
                          >
                            <div className="flex items-center gap-3">
                              <input
                                type="checkbox"
                                checked={isSelected}
                                onChange={() => toggleExtra(extra.id)}
                                className="w-5 h-5 text-indigo-600 rounded"
                              />
                              <Icon className="h-5 w-5 text-indigo-600 dark:text-indigo-400" />
                              <div>
                                <div className="font-medium text-zinc-900 dark:text-white">
                                  {extra.name}
                                </div>
                                <div className="text-sm text-zinc-600 dark:text-zinc-400">
                                  {extra.description}
                                </div>
                              </div>
                            </div>
                            <div className="text-right">
                              {extra.isPix ? (
                                <Badge className="bg-purple-500 text-white">
                                  PIX separado
                                </Badge>
                              ) : (
                                <div className="font-bold text-indigo-600 dark:text-indigo-400">
                                  R$ {extra.price.toFixed(2)}
                                </div>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* Total */}
                  <div className="mt-8 p-6 bg-gradient-to-r from-indigo-50 to-purple-50 dark:from-indigo-900/20 dark:to-purple-900/20 rounded-lg">
                    <div className="flex items-center justify-between mb-4">
                      <span className="text-lg font-semibold text-zinc-900 dark:text-white">
                        Total:
                      </span>
                      <span className="text-3xl font-bold text-indigo-600 dark:text-indigo-400">
                        {paymentType === "parcelado" ? (
                          <>
                            R$ {parceladoPrice.toFixed(2)}/mês
                            <span className="text-lg text-zinc-600 dark:text-zinc-400 ml-2">
                              (12x)
                            </span>
                          </>
                        ) : (
                          `R$ ${calculateTotal().toFixed(2)}`
                        )}
                      </span>
                    </div>
                    <Button
                      variant="primary"
                      size="lg"
                      className="w-full bg-gradient-to-r from-indigo-600 via-purple-600 to-pink-600 hover:from-indigo-700 hover:via-purple-700 hover:to-pink-700 shadow-lg"
                      asChild
                    >
                      <Link href={getCheckoutUrl()}>
                        <Sparkles className="h-5 w-5 mr-2" />
                        Comprar Agora
                      </Link>
                    </Button>
                  </div>
                </CardContent>
              </Card>

              {/* Garantia */}
              <Card className="bg-zinc-50 dark:bg-zinc-800">
                <CardContent className="p-6">
                  <div className="flex items-start gap-4">
                    <Shield className="h-8 w-8 text-indigo-600 dark:text-indigo-400 flex-shrink-0" />
                    <div>
                      <h3 className="text-lg font-bold text-zinc-900 dark:text-white mb-2">
                        Garantia
                      </h3>
                      <p className="text-zinc-600 dark:text-zinc-400 mb-2">
                        Você tem direito à visualização do protótipo inicial.
                        Caso não aprove, pode solicitar cancelamento nessa fase.
                      </p>
                      <p className="text-zinc-600 dark:text-zinc-400">
                        Após aprovação e início do desenvolvimento final, não há
                        devolução.
                      </p>
                    </div>
                  </div>
                </CardContent>
              </Card>
            </div>
          </Container>
        </Section>

        {/* Seção: Processo de Compra */}
        <Section className="py-20 bg-zinc-50 dark:bg-zinc-800">
          <Container>
            <div className="text-center mb-16">
              <h2 className="text-3xl sm:text-4xl font-bold text-zinc-900 dark:text-white mb-4">
                Processo de{" "}
                <span className="text-transparent bg-clip-text bg-gradient-to-r from-indigo-600 to-blue-600">
                  Compra
                </span>
              </h2>
            </div>

            <div className="max-w-4xl mx-auto grid md:grid-cols-3 gap-6">
              <Card className="text-center">
                <CardContent className="p-6">
                  <div className="inline-flex items-center justify-center w-16 h-16 bg-indigo-100 dark:bg-indigo-900 rounded-full mb-4">
                    <span className="text-2xl font-bold text-indigo-600 dark:text-indigo-400">
                      1
                    </span>
                  </div>
                  <h3 className="text-lg font-bold text-zinc-900 dark:text-white mb-2">
                    Pagamento Seguro
                  </h3>
                  <p className="text-zinc-600 dark:text-zinc-400 text-sm">
                    Pagamento via Stripe, ambiente 100% seguro
                  </p>
                </CardContent>
              </Card>
              <Card className="text-center">
                <CardContent className="p-6">
                  <div className="inline-flex items-center justify-center w-16 h-16 bg-indigo-100 dark:bg-indigo-900 rounded-full mb-4">
                    <span className="text-2xl font-bold text-indigo-600 dark:text-indigo-400">
                      2
                    </span>
                  </div>
                  <h3 className="text-lg font-bold text-zinc-900 dark:text-white mb-2">
                    Protótipo Inicial
                  </h3>
                  <p className="text-zinc-600 dark:text-zinc-400 text-sm">
                    Receba o layout inicial para aprovação
                  </p>
                </CardContent>
              </Card>
              <Card className="text-center">
                <CardContent className="p-6">
                  <div className="inline-flex items-center justify-center w-16 h-16 bg-indigo-100 dark:bg-indigo-900 rounded-full mb-4">
                    <span className="text-2xl font-bold text-indigo-600 dark:text-indigo-400">
                      3
                    </span>
                  </div>
                  <h3 className="text-lg font-bold text-zinc-900 dark:text-white mb-2">
                    Desenvolvimento
                  </h3>
                  <p className="text-zinc-600 dark:text-zinc-400 text-sm">
                    Após aprovação, desenvolvemos seu sistema completo
                  </p>
                </CardContent>
              </Card>
            </div>
          </Container>
        </Section>

        {/* CTA Final */}
        <Section className="py-20 bg-gradient-to-r from-indigo-600 via-purple-600 to-pink-600 text-white">
          <Container>
            <div className="text-center max-w-3xl mx-auto">
              <h2 className="text-3xl sm:text-4xl font-bold mb-6">
                Pronto para Gerar Clientes na Sua Região?
              </h2>
              <p className="text-xl mb-8 text-indigo-100">
                Transforme sua presença digital em uma máquina de geração de
                leads
              </p>
              <div className="flex flex-col sm:flex-row gap-4 justify-center">
                <Button
                  variant="outline"
                  size="lg"
                  className="bg-white text-indigo-600 hover:bg-indigo-50 border-white"
                  asChild
                >
                  <Link href={getCheckoutUrl()}>
                    <Sparkles className="h-5 w-5 mr-2" />
                    Comprar Agora
                  </Link>
                </Button>
                <Button
                  variant="outline"
                  size="lg"
                  className="bg-transparent text-white border-white hover:bg-white/10"
                  asChild
                >
                  <a
                    href="https://wa.me/5554991492210?text=Olá! Gostaria de saber mais sobre o Autoridade Local 360"
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    <MessageCircle className="h-5 w-5 mr-2" />
                    Falar no WhatsApp
                  </a>
                </Button>
              </div>
            </div>
          </Container>
        </Section>
      </main>
    </div>
  );
}
