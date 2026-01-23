"use client";

import { useState, useEffect } from "react";
import { Container } from "@/components/ui/Container";
import { Section } from "@/components/ui/Section";
import { Card, CardContent, CardHeader } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { HeaderLoja } from "@/app/loja/components/HeaderLoja";
import { UserPlus, Mail, Lock, Phone, MapPin, ArrowLeft } from "lucide-react";
import Link from "next/link";
import { useUserAuth } from "@/hooks/useUserAuth";

export default function CriarContaPage() {
  const [formData, setFormData] = useState({
    firstName: "",
    lastName: "",
    email: "",
    password: "",
    confirmPassword: "",
    phone: "",
    address_1: "",
    city: "",
    state: "",
    postcode: "",
  });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState(false);
  const [wcUrl, setWcUrl] = useState<string>("");
  const { login } = useUserAuth();

  useEffect(() => {
    // Buscar URL do WooCommerce das variáveis de ambiente
    const url =
      process.env.NEXT_PUBLIC_WC_URL || "https://word.ismaelcode.dev.br";
    setWcUrl(url);
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setSuccess(false);

    // Validações
    if (
      !formData.firstName ||
      !formData.lastName ||
      !formData.email ||
      !formData.password
    ) {
      setError("Preencha todos os campos obrigatórios");
      return;
    }

    if (formData.password !== formData.confirmPassword) {
      setError("As senhas não coincidem");
      return;
    }

    if (formData.password.length < 6) {
      setError("A senha deve ter no mínimo 6 caracteres");
      return;
    }

    setLoading(true);

    try {
      const response = await fetch("/api/woocommerce/customers", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          email: formData.email,
          firstName: formData.firstName,
          lastName: formData.lastName,
          password: formData.password,
          phone: formData.phone,
          address: {
            address_1: formData.address_1,
            city: formData.city,
            state: formData.state,
            postcode: formData.postcode,
            country: "BR",
          },
        }),
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || "Erro ao criar conta");
      }

      // Salvar dados do usuário no localStorage
      const userData = {
        id: data.customer.id,
        email: data.customer.email,
        firstName: formData.firstName,
        lastName: formData.lastName,
        name: `${formData.firstName} ${formData.lastName}`,
      };

      login(userData);
      localStorage.setItem("customer_email", formData.email);

      setSuccess(true);
      setFormData({
        firstName: "",
        lastName: "",
        email: "",
        password: "",
        confirmPassword: "",
        phone: "",
        address_1: "",
        city: "",
        state: "",
        postcode: "",
      });

      // Redirecionar para página de login do WordPress após 2 segundos
      setTimeout(() => {
        window.location.href = `${wcUrl}/minha-conta`;
      }, 2000);
    } catch (err) {
      const errorMessage =
        err instanceof Error
          ? err.message
          : "Erro ao criar conta. Tente novamente.";
      setError(errorMessage);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-zinc-50 to-zinc-100">
      <HeaderLoja />
      <Section className="pt-24 !bg-transparent pb-20">
        <Container>
          <div className="max-w-2xl mx-auto">
            {/* Botão Voltar */}
            <div className="mb-6">
              <Button variant="outline" asChild>
                <Link href="/loja">
                  <ArrowLeft className="h-4 w-4 mr-2" />
                  Voltar para Loja
                </Link>
              </Button>
            </div>

            <div className="text-center mb-8">
              <UserPlus className="h-16 w-16 text-orange-500 mx-auto mb-4" />
              <h1 className="text-3xl font-bold text-zinc-900 mb-2">
                Criar Conta
              </h1>
              <p className="text-zinc-700 font-medium">
                Preencha os dados abaixo para criar sua conta
              </p>
            </div>

            <Card className="shadow-xl border-2 border-zinc-300">
              <CardHeader className="bg-zinc-50 border-b-2 border-zinc-200">
                <h2 className="text-xl font-bold text-zinc-900">
                  Dados da Conta
                </h2>
              </CardHeader>
              <CardContent className="p-6 bg-white">
                {error && (
                  <div className="mb-4 p-4 bg-red-50 border-2 border-red-300 rounded-lg">
                    <p className="text-red-700 font-semibold">{error}</p>
                  </div>
                )}

                {success && (
                  <div className="mb-4 p-4 bg-green-50 border-2 border-green-300 rounded-lg">
                    <p className="text-green-700 font-semibold">
                      Conta criada com sucesso! Redirecionando para login...
                    </p>
                  </div>
                )}

                <form onSubmit={handleSubmit} className="space-y-4">
                  <div className="grid sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-sm font-bold text-zinc-900 mb-2">
                        Nome *
                      </label>
                      <input
                        type="text"
                        value={formData.firstName}
                        onChange={(e) =>
                          setFormData({
                            ...formData,
                            firstName: e.target.value,
                          })
                        }
                        className="w-full px-4 py-3 border-2 border-zinc-400 rounded-lg bg-white text-zinc-900 focus:outline-none focus:ring-2 focus:ring-orange-500 focus:border-orange-500"
                        required
                      />
                    </div>
                    <div>
                      <label className="block text-sm font-bold text-zinc-900 mb-2">
                        Sobrenome *
                      </label>
                      <input
                        type="text"
                        value={formData.lastName}
                        onChange={(e) =>
                          setFormData({ ...formData, lastName: e.target.value })
                        }
                        className="w-full px-4 py-3 border-2 border-zinc-400 rounded-lg bg-white text-zinc-900 focus:outline-none focus:ring-2 focus:ring-orange-500 focus:border-orange-500"
                        required
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-sm font-bold text-zinc-900 mb-2">
                      <Mail className="inline h-4 w-4 mr-1" />
                      Email *
                    </label>
                    <input
                      type="email"
                      value={formData.email}
                      onChange={(e) =>
                        setFormData({ ...formData, email: e.target.value })
                      }
                      className="w-full px-4 py-3 border-2 border-zinc-400 rounded-lg bg-white text-zinc-900 focus:outline-none focus:ring-2 focus:ring-orange-500 focus:border-orange-500"
                      required
                    />
                  </div>

                  <div className="grid sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-sm font-bold text-zinc-900 mb-2">
                        <Lock className="inline h-4 w-4 mr-1" />
                        Senha *
                      </label>
                      <input
                        type="password"
                        value={formData.password}
                        onChange={(e) =>
                          setFormData({ ...formData, password: e.target.value })
                        }
                        className="w-full px-4 py-3 border-2 border-zinc-400 rounded-lg bg-white text-zinc-900 focus:outline-none focus:ring-2 focus:ring-orange-500 focus:border-orange-500"
                        required
                        minLength={6}
                      />
                    </div>
                    <div>
                      <label className="block text-sm font-bold text-zinc-900 mb-2">
                        Confirmar Senha *
                      </label>
                      <input
                        type="password"
                        value={formData.confirmPassword}
                        onChange={(e) =>
                          setFormData({
                            ...formData,
                            confirmPassword: e.target.value,
                          })
                        }
                        className="w-full px-4 py-3 border-2 border-zinc-400 rounded-lg bg-white text-zinc-900 focus:outline-none focus:ring-2 focus:ring-orange-500 focus:border-orange-500"
                        required
                        minLength={6}
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-sm font-bold text-zinc-900 mb-2">
                      <Phone className="inline h-4 w-4 mr-1" />
                      Telefone
                    </label>
                    <input
                      type="tel"
                      value={formData.phone}
                      onChange={(e) =>
                        setFormData({ ...formData, phone: e.target.value })
                      }
                      className="w-full px-4 py-3 border-2 border-zinc-400 rounded-lg bg-white text-zinc-900 focus:outline-none focus:ring-2 focus:ring-orange-500 focus:border-orange-500"
                    />
                  </div>

                  <div className="pt-4 border-t-2 border-zinc-200">
                    <h3 className="text-lg font-bold text-zinc-900 mb-4">
                      Endereço (Opcional)
                    </h3>
                    <div className="space-y-4">
                      <div>
                        <label className="block text-sm font-bold text-zinc-900 mb-2">
                          <MapPin className="inline h-4 w-4 mr-1" />
                          Endereço
                        </label>
                        <input
                          type="text"
                          value={formData.address_1}
                          onChange={(e) =>
                            setFormData({
                              ...formData,
                              address_1: e.target.value,
                            })
                          }
                          className="w-full px-4 py-3 border-2 border-zinc-400 rounded-lg bg-white text-zinc-900 focus:outline-none focus:ring-2 focus:ring-orange-500 focus:border-orange-500"
                        />
                      </div>
                      <div className="grid sm:grid-cols-3 gap-4">
                        <div>
                          <label className="block text-sm font-bold text-zinc-900 mb-2">
                            Cidade
                          </label>
                          <input
                            type="text"
                            value={formData.city}
                            onChange={(e) =>
                              setFormData({ ...formData, city: e.target.value })
                            }
                            className="w-full px-4 py-3 border-2 border-zinc-400 rounded-lg bg-white text-zinc-900 focus:outline-none focus:ring-2 focus:ring-orange-500 focus:border-orange-500"
                          />
                        </div>
                        <div>
                          <label className="block text-sm font-bold text-zinc-900 mb-2">
                            Estado
                          </label>
                          <input
                            type="text"
                            value={formData.state}
                            onChange={(e) =>
                              setFormData({
                                ...formData,
                                state: e.target.value,
                              })
                            }
                            className="w-full px-4 py-3 border-2 border-zinc-400 rounded-lg bg-white text-zinc-900 focus:outline-none focus:ring-2 focus:ring-orange-500 focus:border-orange-500"
                          />
                        </div>
                        <div>
                          <label className="block text-sm font-bold text-zinc-900 mb-2">
                            CEP
                          </label>
                          <input
                            type="text"
                            value={formData.postcode}
                            onChange={(e) =>
                              setFormData({
                                ...formData,
                                postcode: e.target.value,
                              })
                            }
                            className="w-full px-4 py-3 border-2 border-zinc-400 rounded-lg bg-white text-zinc-900 focus:outline-none focus:ring-2 focus:ring-orange-500 focus:border-orange-500"
                          />
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="pt-4">
                    <Button
                      type="submit"
                      variant="gradient"
                      className="w-full"
                      disabled={loading}
                    >
                      {loading ? "Criando conta..." : "Criar Conta"}
                    </Button>
                  </div>

                  <p className="text-center text-sm text-zinc-700 font-medium">
                    Já tem uma conta?{" "}
                    <a
                      href={`${wcUrl}/minha-conta`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-orange-600 font-semibold hover:text-orange-700 inline-flex items-center gap-1"
                    >
                      Fazer login no WordPress
                    </a>
                  </p>
                </form>
              </CardContent>
            </Card>
          </div>
        </Container>
      </Section>
    </div>
  );
}
