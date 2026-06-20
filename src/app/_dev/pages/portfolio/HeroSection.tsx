"use client";

import { useState, useMemo } from "react";
import { Container } from "../../../../components/ui/Container";
import { Section } from "../../../../components/ui/Section";
import { Button } from "../../../../components/ui/Button";
import { Card, CardContent } from "../../../../components/ui/Card";
import {
  Zap,
  Globe,
  BarChart3,
  Search,
  MessageSquare,
  Workflow,
  Target,
  ArrowRight,
  Mail,
  Send,
  Gauge,
  TrendingUp,
  RefreshCw,
  Plug,
} from "lucide-react";
import { PersonalizedProjectPopup } from "../../components/sections/PersonalizedProjectPopup";

const languages = [
  { name: "TypeScript", color: "text-blue-500" },
  { name: "React", color: "text-cyan-500" },
  { name: "Next.js", color: "text-black dark:text-white" },
  { name: "Node.js", color: "text-green-500" },
  { name: "PHP", color: "text-indigo-500" },
  { name: "Python", color: "text-yellow-500" },
];

const integrations = [
  {
    icon: Globe,
    title: "PIX",
    description: "Integração de pagamentos",
    color: "from-green-500 to-emerald-600",
  },
  {
    icon: MessageSquare,
    title: "Facebook Pixel",
    description: "Rastreamento e conversões",
    color: "from-blue-500 to-blue-600",
  },
  {
    icon: BarChart3,
    title: "Google Analytics",
    description: "Análise de comportamento",
    color: "from-orange-500 to-orange-600",
  },
  {
    icon: Search,
    title: "Google Search",
    description: "Otimização e indexação",
    color: "from-blue-400 to-blue-500",
  },
];

const automations = [
  {
    icon: Workflow,
    title: "n8n",
    description: "Automações avançadas",
    color: "from-purple-500 to-purple-600",
  },
  {
    icon: MessageSquare,
    title: "ManyChat",
    description: "Chatbots inteligentes",
    color: "from-pink-500 to-pink-600",
  },
  {
    icon: Target,
    title: "RDstation",
    description: "Marketing automation",
    color: "from-red-500 to-red-600",
  },
  {
    icon: Mail,
    title: "Mailchimp",
    description: "E-mail marketing",
    color: "from-yellow-500 to-amber-600",
  },
  {
    icon: Send,
    title: "SendGrid",
    description: "Transacional e marketing",
    color: "from-blue-500 to-cyan-600",
  },
  {
    icon: Mail,
    title: "Brevo",
    description: "E-mail e SMS marketing",
    color: "from-indigo-500 to-blue-600",
  },
];

function seededRandom(seed: number) {
  const x = Math.sin(seed) * 10000;
  return x - Math.floor(x);
}

function AnimatedStars() {
  const stars = useMemo(() => {
    return Array.from({ length: 100 }).map((_, i) => {
      const seed = i * 0.1;
      const leftVal = seededRandom(seed) * 100;
      const topVal = seededRandom(seed + 1) * 100;
      const widthVal = seededRandom(seed + 2) * 3 + 1;
      const heightVal = seededRandom(seed + 3) * 3 + 1;
      const opacityVal = seededRandom(seed + 4) * 0.8 + 0.2;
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
          className="absolute rounded-full bg-white animate-pulse"
          style={star}
        />
      ))}
    </div>
  );
}

function AnimatedCodeLines() {
  const codeLines = [
    { text: "const future = await build();", delay: 0 },
    { text: "function innovate() { return 'success'; }", delay: 0.5 },
    { text: "const code = { clean: true, modern: true };", delay: 1 },
    { text: "export default NextGen;", delay: 1.5 },
    { text: "async function deploy() { return 'live'; }", delay: 2 },
  ];

  return (
    <div className="absolute inset-0 overflow-hidden pointer-events-none opacity-20">
      {codeLines.map((line, i) => (
        <div
          key={i}
          className="absolute font-mono text-xs text-cyan-400 whitespace-nowrap animate-scroll-code"
          style={{
            top: `${15 + i * 12}%`,
            animationDelay: `${line.delay}s`,
            animationDuration: `${15 + i * 2}s`,
          }}
        >
          {line.text}
        </div>
      ))}
    </div>
  );
}

export function HeroSection() {
  const [isPopupOpen, setIsPopupOpen] = useState(false);

  return (
    <>
      <Section className="relative !bg-transparent pt-32 pb-24 overflow-hidden">
        <div className="absolute inset-0 -z-10">
          <div className="absolute inset-0 bg-gradient-to-br from-zinc-950 via-zinc-900 to-black" />
          <AnimatedStars />
          <AnimatedCodeLines />
          <div className="absolute top-0 left-1/4 w-[600px] h-[600px] bg-indigo-500/5 rounded-full blur-[100px] animate-pulse" />
          <div
            className="absolute top-1/3 right-1/4 w-[500px] h-[500px] bg-purple-500/5 rounded-full blur-[120px] animate-pulse"
            style={{ animationDelay: "1s" }}
          />
          <div
            className="absolute bottom-1/4 left-1/3 w-[400px] h-[400px] bg-cyan-500/5 rounded-full blur-[80px] animate-pulse"
            style={{ animationDelay: "2s" }}
          />
          <div
            className="absolute inset-0 opacity-10"
            style={{
              backgroundImage: `
                 linear-gradient(rgba(255,255,255,0.1) 1px, transparent 1px),
                 linear-gradient(90deg, rgba(255,255,255,0.1) 1px, transparent 1px)
               `,
              backgroundSize: "50px 50px",
            }}
          />
        </div>

        <Container>
          <div className="max-w-7xl mx-auto relative z-10">
            <div className="text-center mb-16 animate-fade-in-up">
              <div className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-indigo-500/10 border border-indigo-500/20 mb-6 backdrop-blur-sm">
                <Gauge className="h-4 w-4 text-indigo-400 animate-pulse" />
                <span className="text-sm font-semibold text-indigo-400">
                  Sites rápidos que geram vendas
                </span>
              </div>

              <div className="mb-8 max-w-2xl mx-auto">
                <Card className="bg-zinc-800/50 backdrop-blur-xl border-zinc-700/50">
                  <CardContent className="p-6">
                    <div className="flex items-center gap-2 mb-4">
                      <div className="w-3 h-3 rounded-full bg-red-500" />
                      <div className="w-3 h-3 rounded-full bg-yellow-500" />
                      <div className="w-3 h-3 rounded-full bg-green-500" />
                      <span className="ml-4 text-xs text-zinc-400 font-mono">
                        desenvolvimento.tsx
                      </span>
                    </div>
                    <div className="font-mono text-sm text-left space-y-2">
                      <div>
                        <span className="text-purple-400">const</span>{" "}
                        <span className="text-blue-400">projeto</span>{" "}
                        <span className="text-zinc-400">=</span>{" "}
                        <span className="text-emerald-400">{"{"}</span>
                      </div>
                      <div className="pl-4">
                        <span className="text-blue-400">tecnologia</span>
                        <span className="text-zinc-400">:</span>{" "}
                        <span className="text-yellow-400">Next.js</span>
                        <span className="text-zinc-400">,</span>
                      </div>
                      <div className="pl-4">
                        <span className="text-blue-400">performance</span>
                        <span className="text-zinc-400">:</span>{" "}
                        <span className="text-cyan-400">100</span>
                        <span className="text-zinc-400">,</span>
                      </div>
                      <div>
                        <span className="text-emerald-400">{"}"}</span>
                        <span className="text-zinc-400">;</span>
                      </div>
                    </div>
                  </CardContent>
                </Card>
              </div>

              <h1
                className="text-5xl sm:text-6xl lg:text-7xl font-bold mb-6 bg-gradient-to-r from-white via-indigo-100 to-purple-100 bg-clip-text text-transparent leading-tight animate-fade-in-up"
                style={{ animationDelay: "0.1s" }}
              >
                Aplicações web de alta
                <br />
                <span className="bg-gradient-to-r from-indigo-300 via-purple-300 to-pink-300 bg-clip-text text-transparent">
                  performance e conversão
                </span>
              </h1>

              <p
                className="text-xl sm:text-2xl text-zinc-300 max-w-3xl mx-auto leading-relaxed mb-8 animate-fade-in-up"
                style={{ animationDelay: "0.2s" }}
              >
                Sistemas web sob medida para escalar seu negócio. Performance
                otimizada, SEO técnico e integrações que geram resultados reais.
              </p>

              <div
                className="flex flex-wrap items-center justify-center gap-4 mb-8 animate-fade-in-up"
                style={{ animationDelay: "0.3s" }}
              >
                <div className="flex items-center gap-2 px-4 py-2 rounded-full bg-emerald-500/10 border border-emerald-500/30 backdrop-blur-sm">
                  <Gauge className="h-4 w-4 text-emerald-400" />
                  <span className="text-sm font-semibold text-emerald-400">
                    Performance 100
                  </span>
                </div>
                <div className="flex items-center gap-2 px-4 py-2 rounded-full bg-blue-500/10 border border-blue-500/30 backdrop-blur-sm">
                  <Zap className="h-4 w-4 text-blue-400" />
                  <span className="text-sm font-semibold text-blue-400">
                    Carregamento &lt; 1s
                  </span>
                </div>
                <div className="flex items-center gap-2 px-4 py-2 rounded-full bg-purple-500/10 border border-purple-500/30 backdrop-blur-sm">
                  <TrendingUp className="h-4 w-4 text-purple-400" />
                  <span className="text-sm font-semibold text-purple-400">
                    SEO Otimizado
                  </span>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-center gap-4 mb-8">
                <span className="text-sm text-zinc-500">Linguagens:</span>
                {languages.map((lang) => (
                  <span
                    key={lang.name}
                    className={`px-3 py-1 rounded-full bg-zinc-800/50 border border-zinc-700/50 text-sm font-medium ${lang.color} backdrop-blur-sm`}
                  >
                    {lang.name}
                  </span>
                ))}
                <span className="px-3 py-1 rounded-full bg-indigo-500/20 border border-indigo-500/30 text-sm font-medium text-indigo-400 backdrop-blur-sm">
                  WordPress
                </span>
              </div>

              <Button
                variant="gradient"
                size="lg"
                className="text-lg px-8 py-6 bg-gradient-to-r from-indigo-600 via-purple-600 to-pink-600 hover:from-indigo-700 hover:via-purple-700 hover:to-pink-700 shadow-lg shadow-indigo-500/20 hover:shadow-xl hover:shadow-indigo-500/30 hover:scale-[1.02] transition-all duration-300 group animate-fade-in-up"
                style={{ animationDelay: "0.4s" }}
                onClick={() => setIsPopupOpen(true)}
              >
                <Target className="h-6 w-6 mr-2 group-hover:rotate-12 transition-transform duration-300" />
                Criar Projeto Personalizado
                <ArrowRight className="h-5 w-5 ml-2 group-hover:translate-x-1 transition-transform duration-300" />
              </Button>
            </div>

            <div className="grid md:grid-cols-2 lg:grid-cols-4 gap-6 mt-20">
              <div
                className="animate-fade-in-up"
                style={{ animationDelay: "0.1s" }}
              >
                <Card className="group relative overflow-hidden bg-white/5 dark:bg-zinc-900/50 backdrop-blur-xl border-zinc-700/50 hover:border-indigo-500/50 hover:bg-white/10 transition-all duration-500 hover:scale-[1.03] hover:shadow-xl hover:shadow-indigo-500/10">
                  <CardContent className="p-6 text-center">
                    <div className="inline-flex items-center justify-center w-16 h-16 rounded-2xl bg-gradient-to-br from-indigo-500/20 to-purple-500/20 mb-4 group-hover:scale-110 group-hover:rotate-3 transition-all duration-300">
                      <RefreshCw className="h-8 w-8 text-indigo-400" />
                    </div>
                    <h3 className="text-lg font-bold text-white mb-2">
                      Atualizações Seguras
                    </h3>
                    <p className="text-sm text-zinc-300 leading-relaxed">
                      Seu sistema evolui sem parar ou quebrar. Deploy contínuo e
                      versionamento profissional.
                    </p>
                  </CardContent>
                </Card>
              </div>

              <div
                className="animate-fade-in-up"
                style={{ animationDelay: "0.2s" }}
              >
                <Card className="group relative overflow-hidden bg-white/5 dark:bg-zinc-900/50 backdrop-blur-xl border-zinc-700/50 hover:border-purple-500/50 hover:bg-white/10 transition-all duration-500 hover:scale-[1.03] hover:shadow-xl hover:shadow-purple-500/10">
                  <CardContent className="p-6 text-center">
                    <div className="inline-flex items-center justify-center w-16 h-16 rounded-2xl bg-gradient-to-br from-purple-500/20 to-pink-500/20 mb-4 group-hover:scale-110 group-hover:rotate-3 transition-all duration-300">
                      <Globe className="h-8 w-8 text-purple-400" />
                    </div>
                    <h3 className="text-lg font-bold text-white mb-2">
                      Validação Completa
                    </h3>
                    <p className="text-sm text-zinc-300 leading-relaxed">
                      Teste tudo antes do lançamento. Domínio de teste para
                      validação sem riscos.
                    </p>
                  </CardContent>
                </Card>
              </div>

              <div
                className="animate-fade-in-up"
                style={{ animationDelay: "0.3s" }}
              >
                <Card className="group relative overflow-hidden bg-white/5 dark:bg-zinc-900/50 backdrop-blur-xl border-zinc-700/50 hover:border-orange-500/50 hover:bg-white/10 transition-all duration-500 hover:scale-[1.03] hover:shadow-xl hover:shadow-orange-500/10">
                  <CardContent className="p-6 text-center">
                    <div className="inline-flex items-center justify-center w-16 h-16 rounded-2xl bg-gradient-to-br from-orange-500/20 to-red-500/20 mb-4 group-hover:scale-110 group-hover:rotate-3 transition-all duration-300">
                      <Plug className="h-8 w-8 text-orange-400" />
                    </div>
                    <h3 className="text-lg font-bold text-white mb-2">
                      Conecte Ferramentas
                    </h3>
                    <p className="text-sm text-zinc-300 leading-relaxed">
                      PIX, Facebook Pixel, Google Analytics e muito mais.
                      Integrações que geram resultados.
                    </p>
                  </CardContent>
                </Card>
              </div>

              <div
                className="animate-fade-in-up"
                style={{ animationDelay: "0.4s" }}
              >
                <Card className="group relative overflow-hidden bg-white/5 dark:bg-zinc-900/50 backdrop-blur-xl border-zinc-700/50 hover:border-pink-500/50 hover:bg-white/10 transition-all duration-500 hover:scale-[1.03] hover:shadow-xl hover:shadow-pink-500/10">
                  <CardContent className="p-6 text-center">
                    <div className="inline-flex items-center justify-center w-16 h-16 rounded-2xl bg-gradient-to-br from-pink-500/20 to-rose-500/20 mb-4 group-hover:scale-110 group-hover:rotate-3 transition-all duration-300">
                      <Workflow className="h-8 w-8 text-pink-400" />
                    </div>
                    <h3 className="text-lg font-bold text-white mb-2">
                      Automatize Processos
                    </h3>
                    <p className="text-sm text-zinc-300 leading-relaxed">
                      Economize tempo com automações inteligentes. n8n,
                      ManyChat, RDstation e outros hubs.
                    </p>
                  </CardContent>
                </Card>
              </div>
            </div>

            <div className="mt-12 grid md:grid-cols-2 gap-8">
              <div>
                <h3 className="text-xl font-bold text-white mb-6 flex items-center gap-2">
                  <Zap className="h-5 w-5 text-orange-400" />
                  Integrações Disponíveis
                </h3>
                <div className="grid grid-cols-2 gap-4">
                  {integrations.map((integration, index) => {
                    const Icon = integration.icon;
                    return (
                      <Card
                        key={index}
                        className="bg-white/5 backdrop-blur-xl border-zinc-700/50 hover:border-orange-500/50 transition-all duration-300"
                      >
                        <CardContent className="p-4">
                          <div
                            className={`inline-flex items-center justify-center w-12 h-12 rounded-xl bg-gradient-to-br ${integration.color} mb-3`}
                          >
                            <Icon className="h-6 w-6 text-white" />
                          </div>
                          <h4 className="text-sm font-bold text-white mb-1">
                            {integration.title}
                          </h4>
                          <p className="text-xs text-zinc-400">
                            {integration.description}
                          </p>
                        </CardContent>
                      </Card>
                    );
                  })}
                </div>
              </div>

              <div>
                <h3 className="text-xl font-bold text-white mb-6 flex items-center gap-2">
                  <Workflow className="h-5 w-5 text-pink-400" />
                  Automações e Hubs
                </h3>
                <div className="grid grid-cols-2 gap-4">
                  {automations.map((automation, index) => {
                    const Icon = automation.icon;
                    return (
                      <Card
                        key={index}
                        className="bg-white/5 backdrop-blur-xl border-zinc-700/50 hover:border-pink-500/50 transition-all duration-300"
                      >
                        <CardContent className="p-4">
                          <div
                            className={`inline-flex items-center justify-center w-12 h-12 rounded-xl bg-gradient-to-br ${automation.color} mb-3`}
                          >
                            <Icon className="h-6 w-6 text-white" />
                          </div>
                          <h4 className="text-sm font-bold text-white mb-1">
                            {automation.title}
                          </h4>
                          <p className="text-xs text-zinc-400">
                            {automation.description}
                          </p>
                        </CardContent>
                      </Card>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>
        </Container>
      </Section>

      <PersonalizedProjectPopup
        isOpen={isPopupOpen}
        onClose={() => setIsPopupOpen(false)}
      />
    </>
  );
}
