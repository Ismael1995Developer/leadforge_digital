"use client";

import { useState, useEffect } from "react";
import { Button } from "@/components/ui/Button";
import { Container } from "@/components/ui/Container";
import {
  ChevronLeft,
  ChevronRight,
  Globe,
  ShoppingBag,
  BookOpen,
  ArrowRight,
  User,
} from "lucide-react";
import Image from "next/image";

interface Slide {
  id: string;
  title: string;
  description: string;
  features: string[];
  cta: {
    text: string;
    href: string;
  };
  icon: React.ElementType;
  gradient: string;
}

const slides: Slide[] = [
  {
    id: "principal",
    title:
      "Soluções digitais e tecnológicas para transformar ideias em negócios reais",
    description:
      "Desenvolvimento web, e-commerce, automações e projetos técnicos com foco em resultado, escala e confiabilidade.",
    features: [
      "Desenvolvimento web profissional",
      "E-commerce e soluções digitais",
      "Projetos técnicos especializados",
      "Suporte e acompanhamento contínuo",
    ],
    cta: {
      text: "Conhecer Serviços",
      href: "/servicos",
    },
    icon: Globe,
    gradient: "from-indigo-600 via-purple-600 to-indigo-800",
  },
  {
    id: "pessoal",
    title: "Portfólio Pessoal",
    description:
      "Conheça meus projetos, experiência e habilidades como desenvolvedor front-end e analista de sistemas.",
    features: [
      "Projetos realizados",
      "Tecnologias dominadas",
      "Experiência profissional",
      "Casos de sucesso",
    ],
    cta: {
      text: "Ver Meu Portfólio",
      href: "/personal",
    },
    icon: User,
    gradient: "from-blue-600 via-cyan-600 to-blue-800",
  },
  {
    id: "sites",
    title: "Criação de Sites Profissionais",
    description:
      "Desenvolvo sites que geram resultados, com performance, segurança e infraestrutura escalável.",
    features: [
      "WordPress e Next.js",
      "Performance otimizada",
      "SEO técnico avançado",
      "Hospedagem VPS com Docker",
    ],
    cta: {
      text: "Ver Serviços de Sites",
      href: "/servicos/landing-page-personalizada",
    },
    icon: Globe,
    gradient: "from-indigo-600 via-purple-600 to-indigo-800",
  },
  {
    id: "ecommerce",
    title: "E-commerce e Dropshipping",
    description:
      "Lojas virtuais completas e otimizadas para conversão, integradas com as melhores plataformas.",
    features: [
      "WooCommerce integrado",
      "Checkout otimizado",
      "Gestão de produtos",
      "Relatórios e analytics",
    ],
    cta: {
      text: "Explorar Loja",
      href: "/loja",
    },
    icon: ShoppingBag,
    gradient: "from-emerald-600 via-teal-600 to-emerald-800",
  },
  {
    id: "produtos-digitais",
    title: "Produtos Digitais e Infoprodutos",
    description:
      "Plataforma completa para venda de cursos, e-books, templates e materiais digitais.",
    features: [
      "Integração Hotmart",
      "Entrega automática",
      "Área de membros",
      "Gestão de acesso",
    ],
    cta: {
      text: "Ver Produtos Digitais",
      href: "/produtos-digitais",
    },
    icon: BookOpen,
    gradient: "from-purple-600 via-pink-600 to-purple-800",
  },
];

export function HeroSlider() {
  const [currentSlide, setCurrentSlide] = useState(0);
  const [isAutoPlaying, setIsAutoPlaying] = useState(true);

  useEffect(() => {
    if (!isAutoPlaying) return;

    const interval = setInterval(() => {
      setCurrentSlide((prev) => (prev + 1) % slides.length);
    }, 6000); // Muda slide a cada 6 segundos

    return () => clearInterval(interval);
  }, [isAutoPlaying]);

  const nextSlide = () => {
    setCurrentSlide((prev) => (prev + 1) % slides.length);
    setIsAutoPlaying(false);
  };

  const prevSlide = () => {
    setCurrentSlide((prev) => (prev - 1 + slides.length) % slides.length);
    setIsAutoPlaying(false);
  };

  const goToSlide = (index: number) => {
    setCurrentSlide(index);
    setIsAutoPlaying(false);
  };

  const currentSlideData = slides[currentSlide];
  const Icon = currentSlideData.icon;

  return (
    <section
      id="inicio"
      className="relative min-h-screen flex items-center justify-center overflow-hidden"
    >
      {/* Background Gradient */}
      <div
        className={`absolute inset-0 bg-gradient-to-br ${currentSlideData.gradient} transition-all duration-1000`}
      />

      {/* Background Pattern */}
      <div
        className="absolute inset-0 opacity-20"
        style={{
          backgroundImage: `url("data:image/svg+xml,%3Csvg width='60' height='60' viewBox='0 0 60 60' xmlns='http://www.w3.org/2000/svg'%3E%3Cg fill='none' fill-rule='evenodd'%3E%3Cg fill='%23ffffff' fill-opacity='0.05'%3E%3Ccircle cx='30' cy='30' r='2'/%3E%3C/g%3E%3C/g%3E%3C/svg%3E")`,
        }}
      />

      <Container className="relative z-10 pt-20">
        <div className="max-w-6xl mx-auto">
          <div className="grid md:grid-cols-2 gap-12 items-center">
            {/* Left Side - Content */}
            <div className="text-white space-y-6">
              {/* Icon */}
              <div className="flex items-center space-x-4 mb-4">
                <div className="p-3 bg-white/20 rounded-lg backdrop-blur-sm">
                  <Icon className="h-8 w-8" />
                </div>
                <div className="h-1 w-20 bg-white/30 rounded" />
              </div>

              {/* Title */}
              <h1 className="text-4xl sm:text-5xl lg:text-6xl font-bold leading-tight">
                {currentSlideData.title}
              </h1>

              {/* Description */}
              <p className="text-xl text-white/90 leading-relaxed">
                {currentSlideData.description}
              </p>

              {/* Features */}
              <ul className="space-y-2">
                {currentSlideData.features.map((feature, index) => (
                  <li key={index} className="flex items-center space-x-3">
                    <div className="w-2 h-2 bg-white rounded-full" />
                    <span className="text-white/90">{feature}</span>
                  </li>
                ))}
              </ul>

              {/* CTA Button */}
              <div className="pt-4">
                <Button
                  variant="gradient"
                  size="lg"
                  asChild
                  className="bg-white text-indigo-600 hover:bg-white/90"
                >
                  <a href={currentSlideData.cta.href}>
                    {currentSlideData.cta.text}
                    <ArrowRight className="ml-2 h-5 w-5" />
                  </a>
                </Button>
              </div>
            </div>

            {/* Right Side - Visual/Image */}
            <div className="relative">
              <div className="relative aspect-square max-w-md mx-auto">
                <div className="absolute inset-0 bg-white/10 rounded-3xl backdrop-blur-sm border border-white/20 transform rotate-3" />
                <div className="relative bg-gradient-to-br from-white/20 to-white/5 rounded-3xl p-8 backdrop-blur-sm border border-white/20 flex items-center justify-center">
                  {currentSlideData.id === "principal" ? (
                    <Image
                      src="/tecnologia_hero.png"
                      alt="Soluções tecnológicas"
                      width={256}
                      height={256}
                      className="w-64 h-64 object-contain"
                    />
                  ) : currentSlideData.id === "pessoal" ? (
                    <Image
                      src="/Foto_perfil.jpg"
                      alt="José Ismael - Desenvolvedor Front-end"
                      width={256}
                      height={256}
                      className="w-64 h-64 object-cover rounded-2xl"
                    />
                  ) : currentSlideData.id === "sites" ? (
                    <Image
                      src="/website_hero.png"
                      alt="Criação de Sites Profissionais"
                      width={256}
                      height={256}
                      className="w-64 h-64 object-contain"
                    />
                  ) : currentSlideData.id === "ecommerce" ? (
                    <Image
                      src="/Online_shop.png"
                      alt="E-commerce e Dropshipping"
                      width={256}
                      height={256}
                      className="w-64 h-64 object-contain"
                    />
                  ) : currentSlideData.id === "produtos-digitais" ? (
                    <Image
                      src="/infoprodutos.png"
                      alt="Produtos Digitais e Infoprodutos"
                      width={256}
                      height={256}
                      className="w-64 h-64 object-contain"
                    />
                  ) : (
                    <Icon className="h-32 w-32 mx-auto text-white/80" />
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* Navigation Controls */}
          <div className="flex items-center justify-center space-x-4 mt-12">
            {/* Previous Button */}
            <button
              onClick={prevSlide}
              className="p-3 bg-white/20 hover:bg-white/30 rounded-full backdrop-blur-sm transition-all text-white"
              aria-label="Slide anterior"
            >
              <ChevronLeft className="h-6 w-6" />
            </button>

            {/* Dots Indicator */}
            <div className="flex space-x-2">
              {slides.map((_, index) => (
                <button
                  key={index}
                  onClick={() => goToSlide(index)}
                  className={`h-3 rounded-full transition-all ${
                    index === currentSlide
                      ? "w-8 bg-white"
                      : "w-3 bg-white/40 hover:bg-white/60"
                  }`}
                  aria-label={`Ir para slide ${index + 1}`}
                />
              ))}
            </div>

            {/* Next Button */}
            <button
              onClick={nextSlide}
              className="p-3 bg-white/20 hover:bg-white/30 rounded-full backdrop-blur-sm transition-all text-white"
              aria-label="Próximo slide"
            >
              <ChevronRight className="h-6 w-6" />
            </button>
          </div>
        </div>
      </Container>
    </section>
  );
}
