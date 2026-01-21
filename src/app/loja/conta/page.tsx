"use client";

import { useState, useEffect } from "react";
import { Container } from "@/components/ui/Container";
import { Section } from "@/components/ui/Section";
import { Card, CardContent, CardHeader } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { HeaderLoja } from "@/app/loja/components/HeaderLoja";
import { User, MapPin, ShoppingBag } from "lucide-react";

export default function MinhaContaPage() {
  const [activeTab, setActiveTab] = useState<"pedidos" | "enderecos" | "dados">(
    "pedidos",
  );
  const [userEmail, setUserEmail] = useState<string>("");
  const [wcUrl, setWcUrl] = useState<string>("");

  useEffect(() => {
    // Buscar email do localStorage ou cookie
    const email = localStorage.getItem("customer_email") || "";
    setUserEmail(email);

    // Buscar URL do WooCommerce das variáveis de ambiente
    const url =
      process.env.NEXT_PUBLIC_WC_URL || "https://word.ismaelcode.dev.br";
    setWcUrl(url);
  }, []);

  return (
    <div className="min-h-screen bg-white">
      <HeaderLoja />
      <Section className="pt-24 !bg-transparent pb-20">
        <Container>
          <div className="max-w-6xl mx-auto">
            <h1 className="text-3xl font-bold text-zinc-900 mb-8">
              Minha Conta
            </h1>

            <div className="grid lg:grid-cols-4 gap-8">
              {/* Menu Lateral */}
              <div className="lg:col-span-1">
                <Card className="shadow-lg border-2 border-zinc-300">
                  <CardContent className="p-4 bg-white">
                    <div className="space-y-2">
                      <button
                        onClick={() => setActiveTab("pedidos")}
                        className={`w-full text-left px-4 py-3 rounded-lg flex items-center gap-3 transition-colors font-medium ${
                          activeTab === "pedidos"
                            ? "bg-orange-500 text-white font-bold shadow-md"
                            : "text-zinc-800 hover:bg-zinc-100 border border-zinc-200"
                        }`}
                      >
                        <ShoppingBag className="h-5 w-5" />
                        Meus Pedidos
                      </button>
                      <button
                        onClick={() => setActiveTab("enderecos")}
                        className={`w-full text-left px-4 py-3 rounded-lg flex items-center gap-3 transition-colors font-medium ${
                          activeTab === "enderecos"
                            ? "bg-orange-500 text-white font-bold shadow-md"
                            : "text-zinc-800 hover:bg-zinc-100 border border-zinc-200"
                        }`}
                      >
                        <MapPin className="h-5 w-5" />
                        Endereços
                      </button>
                      <button
                        onClick={() => setActiveTab("dados")}
                        className={`w-full text-left px-4 py-3 rounded-lg flex items-center gap-3 transition-colors font-medium ${
                          activeTab === "dados"
                            ? "bg-orange-500 text-white font-bold shadow-md"
                            : "text-zinc-800 hover:bg-zinc-100 border border-zinc-200"
                        }`}
                      >
                        <User className="h-5 w-5" />
                        Dados Pessoais
                      </button>
                    </div>
                  </CardContent>
                </Card>
              </div>

              {/* Conteúdo */}
              <div className="lg:col-span-3">
                {activeTab === "pedidos" && (
                  <Card className="shadow-xl border-2 border-zinc-300">
                    <CardHeader className="bg-zinc-50 border-b-2 border-zinc-200">
                      <h2 className="text-2xl font-bold text-zinc-900">
                        Meus Pedidos
                      </h2>
                    </CardHeader>
                    <CardContent className="p-6 bg-white">
                      <p className="text-zinc-700 font-medium mb-6">
                        Seus pedidos serão exibidos aqui. Faça login no
                        WooCommerce para ver seus pedidos.
                      </p>
                      <div className="mt-6">
                        <Button variant="gradient" asChild>
                          <a
                            href={`${wcUrl}/minha-conta`}
                            target="_blank"
                            rel="noopener noreferrer"
                          >
                            Acessar Minha Conta no WooCommerce
                          </a>
                        </Button>
                      </div>
                    </CardContent>
                  </Card>
                )}

                {activeTab === "enderecos" && (
                  <Card className="shadow-xl border-2 border-zinc-300">
                    <CardHeader className="bg-zinc-50 border-b-2 border-zinc-200">
                      <h2 className="text-2xl font-bold text-zinc-900">
                        Endereços
                      </h2>
                    </CardHeader>
                    <CardContent className="p-6 bg-white">
                      <p className="text-zinc-700 font-medium mb-6">
                        Gerencie seus endereços de entrega e cobrança.
                      </p>
                      <Button variant="gradient" asChild>
                        <a
                          href={`${wcUrl}/minha-conta/edit-address`}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          Gerenciar Endereços no WooCommerce
                        </a>
                      </Button>
                    </CardContent>
                  </Card>
                )}

                {activeTab === "dados" && (
                  <Card className="shadow-xl border-2 border-zinc-300">
                    <CardHeader className="bg-zinc-50 border-b-2 border-zinc-200">
                      <h2 className="text-2xl font-bold text-zinc-900">
                        Dados Pessoais
                      </h2>
                    </CardHeader>
                    <CardContent className="p-6 bg-white">
                      <div className="space-y-4">
                        <div>
                          <label className="block text-sm font-bold text-zinc-900 mb-2">
                            Email
                          </label>
                          <input
                            type="email"
                            value={userEmail}
                            readOnly
                            className="w-full px-4 py-2 border-2 border-zinc-400 rounded-lg bg-zinc-100 text-zinc-900 font-medium"
                          />
                        </div>
                        <p className="text-sm text-zinc-700 font-medium">
                          Para alterar seus dados, acesse sua conta no
                          WooCommerce.
                        </p>
                        <Button variant="gradient" asChild>
                          <a
                            href={`${wcUrl}/minha-conta/edit-account`}
                            target="_blank"
                            rel="noopener noreferrer"
                          >
                            Editar Dados no WooCommerce
                          </a>
                        </Button>
                      </div>
                    </CardContent>
                  </Card>
                )}
              </div>
            </div>
          </div>
        </Container>
      </Section>
    </div>
  );
}
