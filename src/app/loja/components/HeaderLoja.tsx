"use client";

import { useState, useEffect, useRef } from "react";
import Link from "next/link";
import Image from "next/image";
import {
  Menu,
  X,
  ShoppingCart,
  Search,
  User,
  Package,
  MapPin,
  LogIn,
  // Ícones para categorias
  Smartphone,
  Laptop,
  Shirt,
  Home,
  Dumbbell,
  Heart,
  Book,
  Car,
  Gamepad2,
  Watch,
  Headphones,
  Camera,
  Package2,
} from "lucide-react";
import { MiniCart } from "./MiniCart";
import { useUserAuth } from "@/hooks/useUserAuth";

const navigation = [
  { name: "Produtos", href: "/loja" },
  { name: "Ofertas", href: "/loja?ofertas=true" },
  { name: "InfoProdutos", href: "/produtos-digitais" },
  { name: "Rastrear", href: "/loja/rastrear" },
];

// Função para mapear slugs de categorias para ícones
function getCategoryIcon(slug: string) {
  const slugLower = slug.toLowerCase();

  // Mapeamento baseado em palavras-chave no slug
  if (
    slugLower.includes("eletronico") ||
    slugLower.includes("smartphone") ||
    slugLower.includes("celular")
  ) {
    return { icon: Smartphone, color: "text-blue-300 hover:text-blue-200" };
  }
  if (
    slugLower.includes("informatica") ||
    slugLower.includes("computador") ||
    slugLower.includes("notebook") ||
    slugLower.includes("laptop")
  ) {
    return { icon: Laptop, color: "text-purple-300 hover:text-purple-200" };
  }
  if (
    slugLower.includes("roupa") ||
    slugLower.includes("moda") ||
    slugLower.includes("vestuario")
  ) {
    return { icon: Shirt, color: "text-pink-300 hover:text-pink-200" };
  }
  if (
    slugLower.includes("casa") ||
    slugLower.includes("decoracao") ||
    slugLower.includes("moveis")
  ) {
    return { icon: Home, color: "text-green-300 hover:text-green-200" };
  }
  if (
    slugLower.includes("esporte") ||
    slugLower.includes("fitness") ||
    slugLower.includes("academia")
  ) {
    return { icon: Dumbbell, color: "text-red-300 hover:text-red-200" };
  }
  if (
    slugLower.includes("beleza") ||
    slugLower.includes("cosmetico") ||
    slugLower.includes("perfume")
  ) {
    return { icon: Heart, color: "text-rose-300 hover:text-rose-200" };
  }
  if (
    slugLower.includes("livro") ||
    slugLower.includes("leitura") ||
    slugLower.includes("educacao")
  ) {
    return { icon: Book, color: "text-amber-300 hover:text-amber-200" };
  }
  if (
    slugLower.includes("auto") ||
    slugLower.includes("carro") ||
    slugLower.includes("veiculo")
  ) {
    return { icon: Car, color: "text-cyan-300 hover:text-cyan-200" };
  }
  if (
    slugLower.includes("game") ||
    slugLower.includes("jogo") ||
    slugLower.includes("console")
  ) {
    return { icon: Gamepad2, color: "text-indigo-300 hover:text-indigo-200" };
  }
  if (slugLower.includes("relogio") || slugLower.includes("watch")) {
    return { icon: Watch, color: "text-teal-300 hover:text-teal-200" };
  }
  if (
    slugLower.includes("audio") ||
    slugLower.includes("som") ||
    slugLower.includes("fone")
  ) {
    return { icon: Headphones, color: "text-violet-300 hover:text-violet-200" };
  }
  if (
    slugLower.includes("foto") ||
    slugLower.includes("camera") ||
    slugLower.includes("imagem")
  ) {
    return { icon: Camera, color: "text-orange-300 hover:text-orange-200" };
  }

  // Ícone padrão
  return { icon: Package2, color: "text-white/70 hover:text-white" };
}

interface Category {
  id: number;
  name: string;
  slug: string;
  count: number;
}

export function HeaderLoja() {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [cartItemsCount, setCartItemsCount] = useState(0);
  const [cartTotal, setCartTotal] = useState(0);
  const [showCartTooltip, setShowCartTooltip] = useState(false);
  const [cartAnimation, setCartAnimation] = useState(false);
  const [miniCartOpen, setMiniCartOpen] = useState(false);
  const [wcUrl, setWcUrl] = useState<string>("");
  const [categories, setCategories] = useState<Category[]>([]);
  const [isLoadingCategories, setIsLoadingCategories] = useState(true);
  const { user, isLoggedIn, loading: userLoading } = useUserAuth();
  const headerRef = useRef<HTMLElement>(null);

  useEffect(() => {
    // Buscar URL do WooCommerce das variáveis de ambiente
    const url =
      process.env.NEXT_PUBLIC_WC_URL ||
      process.env.WC_API_URL ||
      "https://word.ismaelcode.dev.br";
    setWcUrl(url);

    // Carregar quantidade de itens do carrinho
    if (typeof window !== "undefined") {
      const updateCartCount = () => {
        const cart = localStorage.getItem("checkoutCart");
        if (cart) {
          try {
            const items = JSON.parse(cart);
            const newCount = items.length;
            // Calcular total
            interface CartItem {
              price: number;
              quantity?: number;
            }
            const total = items.reduce(
              (sum: number, item: CartItem) =>
                sum + item.price * (item.quantity || 1),
              0,
            );
            setCartTotal(total);
            if (newCount > cartItemsCount && cartItemsCount > 0) {
              // Animar quando adicionar item
              setCartAnimation(true);
              setShowCartTooltip(true);
              setTimeout(() => setShowCartTooltip(false), 2000);
              setTimeout(() => setCartAnimation(false), 600);
            }
            setCartItemsCount(newCount);
          } catch {
            setCartItemsCount(0);
            setCartTotal(0);
          }
        } else {
          setCartItemsCount(0);
          setCartTotal(0);
        }
      };
      updateCartCount();
      window.addEventListener("storage", updateCartCount);
      // Escutar mudanças no mesmo tab
      const interval = setInterval(updateCartCount, 500);
      return () => {
        window.removeEventListener("storage", updateCartCount);
        clearInterval(interval);
      };
    }
  }, [cartItemsCount]);

  // Buscar categorias do WordPress
  useEffect(() => {
    const fetchCategories = async () => {
      // #region agent log
      fetch(
        "http://127.0.0.1:7243/ingest/40b390d5-3ddb-4659-a756-e8ea464909b5",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            location: "HeaderLoja.tsx:161",
            message: "useEffect iniciado - buscando categorias",
            data: { isLoadingCategories },
            timestamp: Date.now(),
            sessionId: "debug-session",
            runId: "run1",
            hypothesisId: "A",
          }),
        },
      ).catch(() => {});
      // #endregion

      try {
        setIsLoadingCategories(true);
        console.log("[HeaderLoja] Iniciando busca de categorias...");

        // #region agent log
        fetch(
          "http://127.0.0.1:7243/ingest/40b390d5-3ddb-4659-a756-e8ea464909b5",
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              location: "HeaderLoja.tsx:167",
              message: "Antes de chamar API",
              data: { apiUrl: "/api/woocommerce/categories" },
              timestamp: Date.now(),
              sessionId: "debug-session",
              runId: "run1",
              hypothesisId: "B",
            }),
          },
        ).catch(() => {});
        // #endregion

        const response = await fetch("/api/woocommerce/categories", {
          cache: "no-store", // Forçar busca sempre
        });

        // #region agent log
        fetch(
          "http://127.0.0.1:7243/ingest/40b390d5-3ddb-4659-a756-e8ea464909b5",
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              location: "HeaderLoja.tsx:172",
              message: "Resposta recebida",
              data: {
                status: response.status,
                ok: response.ok,
                statusText: response.statusText,
              },
              timestamp: Date.now(),
              sessionId: "debug-session",
              runId: "run1",
              hypothesisId: "C",
            }),
          },
        ).catch(() => {});
        // #endregion

        console.log("[HeaderLoja] Status da resposta:", response.status);

        if (!response.ok) {
          const errorText = await response.text();
          console.error(
            "[HeaderLoja] Erro na resposta da API:",
            response.status,
            errorText,
          );

          // #region agent log
          fetch(
            "http://127.0.0.1:7243/ingest/40b390d5-3ddb-4659-a756-e8ea464909b5",
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                location: "HeaderLoja.tsx:178",
                message: "Erro na resposta",
                data: {
                  status: response.status,
                  errorText: errorText.substring(0, 200),
                },
                timestamp: Date.now(),
                sessionId: "debug-session",
                runId: "run1",
                hypothesisId: "D",
              }),
            },
          ).catch(() => {});
          // #endregion

          return;
        }

        const data = await response.json();

        // #region agent log
        fetch(
          "http://127.0.0.1:7243/ingest/40b390d5-3ddb-4659-a756-e8ea464909b5",
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              location: "HeaderLoja.tsx:186",
              message: "Dados parseados",
              data: {
                hasData: !!data,
                hasCategories: !!(data && data.categories),
                isArray: Array.isArray(data?.categories),
                categoriesLength: data?.categories?.length || 0,
                success: data?.success,
                firstCategory: data?.categories?.[0] || null,
              },
              timestamp: Date.now(),
              sessionId: "debug-session",
              runId: "run1",
              hypothesisId: "E",
            }),
          },
        ).catch(() => {});
        // #endregion

        console.log(
          "[HeaderLoja] Dados recebidos completos:",
          JSON.stringify(data, null, 2),
        );

        if (data && data.categories && Array.isArray(data.categories)) {
          // Filtrar categorias válidas com validação mais rigorosa
          const validCategories = data.categories.filter((cat: Category) => {
            const isValid =
              cat &&
              typeof cat.id === "number" &&
              typeof cat.name === "string" &&
              cat.name.trim() !== "" &&
              typeof cat.slug === "string" &&
              cat.slug.trim() !== "";

            if (!isValid) {
              console.warn("[HeaderLoja] Categoria inválida ignorada:", cat);
            }

            return isValid;
          });

          // #region agent log
          fetch(
            "http://127.0.0.1:7243/ingest/40b390d5-3ddb-4659-a756-e8ea464909b5",
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                location: "HeaderLoja.tsx:210",
                message: "Categorias validadas",
                data: {
                  validCount: validCategories.length,
                  originalCount: data.categories.length,
                  firstValid: validCategories[0] || null,
                },
                timestamp: Date.now(),
                sessionId: "debug-session",
                runId: "run1",
                hypothesisId: "F",
              }),
            },
          ).catch(() => {});
          // #endregion

          console.log(
            "[HeaderLoja] Categorias válidas encontradas:",
            validCategories.length,
            validCategories,
          );
          setCategories(validCategories);

          // #region agent log
          fetch(
            "http://127.0.0.1:7243/ingest/40b390d5-3ddb-4659-a756-e8ea464909b5",
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                location: "HeaderLoja.tsx:218",
                message: "setCategories chamado",
                data: { categoriesCount: validCategories.length },
                timestamp: Date.now(),
                sessionId: "debug-session",
                runId: "run1",
                hypothesisId: "G",
              }),
            },
          ).catch(() => {});
          // #endregion
        } else {
          console.warn(
            "[HeaderLoja] Formato de dados inválido ou sem categorias:",
            data,
          );

          // #region agent log
          fetch(
            "http://127.0.0.1:7243/ingest/40b390d5-3ddb-4659-a756-e8ea464909b5",
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                location: "HeaderLoja.tsx:222",
                message: "Dados inválidos",
                data: {
                  hasData: !!data,
                  hasCategories: !!(data && data.categories),
                  isArray: Array.isArray(data?.categories),
                  dataType: typeof data,
                },
                timestamp: Date.now(),
                sessionId: "debug-session",
                runId: "run1",
                hypothesisId: "H",
              }),
            },
          ).catch(() => {});
          // #endregion
        }
      } catch (error) {
        console.error("[HeaderLoja] Erro ao buscar categorias:", error);
        if (error instanceof Error) {
          console.error("[HeaderLoja] Mensagem de erro:", error.message);
          console.error("[HeaderLoja] Stack:", error.stack);

          // #region agent log
          fetch(
            "http://127.0.0.1:7243/ingest/40b390d5-3ddb-4659-a756-e8ea464909b5",
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                location: "HeaderLoja.tsx:232",
                message: "Erro capturado",
                data: {
                  errorMessage: error.message,
                  errorName: error.name,
                  errorStack: error.stack?.substring(0, 300),
                },
                timestamp: Date.now(),
                sessionId: "debug-session",
                runId: "run1",
                hypothesisId: "I",
              }),
            },
          ).catch(() => {});
          // #endregion
        }
      } finally {
        setIsLoadingCategories(false);

        // #region agent log
        fetch(
          "http://127.0.0.1:7243/ingest/40b390d5-3ddb-4659-a756-e8ea464909b5",
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              location: "HeaderLoja.tsx:248",
              message: "useEffect finalizado",
              data: { isLoadingCategories: false },
              timestamp: Date.now(),
              sessionId: "debug-session",
              runId: "run1",
              hypothesisId: "J",
            }),
          },
        ).catch(() => {});
        // #endregion
      }
    };

    fetchCategories();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Instrumentação para medir altura do header
  useEffect(() => {
    if (headerRef.current && typeof window !== "undefined") {
      const el = headerRef.current;
      const rect = el.getBoundingClientRect();
      const categoryBar = el.querySelector(".hidden.md\\:block");
      const categoryBarRect = categoryBar?.getBoundingClientRect();
      // #region agent log
      fetch(
        "http://127.0.0.1:7243/ingest/40b390d5-3ddb-4659-a756-e8ea464909b5",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            location: "HeaderLoja.tsx:useEffect",
            message: "Header rendered - measuring height",
            data: {
              headerHeight: rect.height,
              headerTop: rect.top,
              categoryBarHeight: categoryBarRect?.height || 0,
              totalHeaderHeight: rect.height + (categoryBarRect?.height || 0),
              viewportHeight: window.innerHeight,
              expectedTopForFilters: "7rem", // top-28
              expectedTopInPx: 112, // 7rem = 112px (assuming 16px base)
            },
            timestamp: Date.now(),
            sessionId: "debug-session",
            runId: "run1",
            hypothesisId: "C",
          }),
        },
      ).catch(() => {});
      // #endregion
    }
  }, [categories, isLoadingCategories]);

  return (
    <header
      className="fixed top-0 w-full bg-blue-900/95 backdrop-blur-md z-50 shadow-lg"
      ref={headerRef as React.RefObject<HTMLElement>}
    >
      <nav className="container mx-auto px-3 sm:px-4 lg:px-8">
        <div className="flex items-center justify-between h-14 sm:h-16">
          {/* Logo - Novo logo Online Shop */}
          <Link
            href="/loja"
            className="flex items-center space-x-2 group transition-transform duration-200 hover:scale-105"
          >
            <div className="relative h-10 w-10 sm:h-12 sm:w-12">
              <Image
                src="/Online_shop.png"
                alt="Online Shop"
                fill
                className="object-contain"
                sizes="(max-width: 640px) 40px, 48px"
                priority
                unoptimized={true}
              />
            </div>
          </Link>

          {/* Barra de Busca - Desktop - Maior */}
          <div className="hidden md:flex flex-1 max-w-lg mx-4">
            <div className="relative w-full">
              <Search className="absolute left-4 top-1/2 transform -translate-y-1/2 h-5 w-5 text-blue-300" />
              <input
                type="text"
                placeholder="Buscar produtos, marcas ou categorias..."
                className="w-full pl-12 pr-4 py-3 rounded-lg bg-blue-800/50 border-2 border-blue-700 text-white placeholder:text-blue-300 focus:outline-none focus:ring-2 focus:ring-orange-500 text-base"
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    const query = (e.target as HTMLInputElement).value;
                    if (query.trim()) {
                      window.location.href = `/loja?search=${encodeURIComponent(query.trim())}`;
                    }
                  }
                }}
              />
            </div>
          </div>

          {/* Desktop Navigation */}
          <div className="hidden lg:flex items-center space-x-4 xl:space-x-6">
            {navigation.map((item) => (
              <Link
                key={item.name}
                href={item.href}
                className="text-sm font-medium text-white/90 hover:text-white transition-colors duration-200"
              >
                {item.name}
              </Link>
            ))}
          </div>

          {/* Right Side: Account + Cart + Menu */}
          <div className="flex items-center gap-2 sm:gap-4">
            {/* Minha Conta / Criar Conta / Login - Desktop */}
            <div className="hidden md:flex items-center gap-2">
              {!userLoading && (
                <>
                  {isLoggedIn && user ? (
                    // Usuário logado - Mostrar nome e link para WordPress
                    <a
                      href={`${wcUrl}/minha-conta`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex items-center gap-2 px-3 py-2 rounded-lg text-white/90 hover:text-white hover:bg-blue-800/50 transition-all duration-200"
                      title={`Bem-vindo, ${user.name}`}
                    >
                      <User className="h-5 w-5" />
                      <span className="text-sm font-medium">
                        Bem-vindo, {user.firstName}
                      </span>
                    </a>
                  ) : (
                    // Usuário não logado - Mostrar Login e Criar Conta
                    <>
                      <a
                        href={`${wcUrl}/minha-conta`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex items-center gap-2 px-3 py-2 rounded-lg text-white/90 hover:text-white hover:bg-blue-800/50 transition-all duration-200"
                      >
                        <LogIn className="h-5 w-5" />
                        <span className="text-sm font-medium">Login</span>
                      </a>
                      <Link
                        href="/loja/criar-conta"
                        className="flex items-center gap-2 px-3 py-2 rounded-lg text-white/90 hover:text-white hover:bg-blue-800/50 transition-all duration-200"
                      >
                        <User className="h-5 w-5" />
                        <span className="text-sm font-medium">Criar Conta</span>
                      </Link>
                    </>
                  )}
                </>
              )}
            </div>

            {/* Carrinho - Sempre visível */}
            <button
              onClick={() => setMiniCartOpen(true)}
              className="relative p-2 rounded-lg hover:bg-blue-800/50 transition-all duration-200 group"
              onMouseEnter={() =>
                cartItemsCount > 0 && setShowCartTooltip(true)
              }
              onMouseLeave={() => setShowCartTooltip(false)}
              aria-label="Abrir carrinho"
            >
              <ShoppingCart className="h-5 w-5 sm:h-6 sm:w-6 text-white" />
              {cartItemsCount > 0 && (
                <>
                  <span
                    className={`absolute -top-1 -right-1 bg-orange-500 text-white text-xs font-bold rounded-full h-5 w-5 flex items-center justify-center shadow-lg transition-all duration-300 ${
                      cartAnimation ? "animate-bounce scale-125" : ""
                    }`}
                  >
                    {cartItemsCount}
                  </span>
                  {/* Tooltip melhorado com valor total */}
                  {showCartTooltip && (
                    <div className="absolute right-0 top-full mt-2 bg-zinc-900 text-white text-sm px-4 py-3 rounded-lg shadow-xl z-50 animate-fade-in-up min-w-[200px]">
                      <div className="font-semibold mb-1">
                        {cartItemsCount === 1
                          ? "1 produto"
                          : `${cartItemsCount} produtos`}
                      </div>
                      <div className="text-orange-400 font-bold">
                        Total: R${" "}
                        {cartTotal.toLocaleString("pt-BR", {
                          minimumFractionDigits: 2,
                          maximumFractionDigits: 2,
                        })}
                      </div>
                      <div className="absolute -top-1 right-4 w-2 h-2 bg-zinc-900 rotate-45"></div>
                    </div>
                  )}
                </>
              )}
            </button>

            {/* Mobile menu button */}
            <button
              type="button"
              className="md:hidden p-2 rounded-lg text-white hover:bg-blue-800/50 transition-colors duration-200"
              onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
              aria-label="Menu"
            >
              {mobileMenuOpen ? (
                <X className="h-6 w-6" />
              ) : (
                <Menu className="h-6 w-6" />
              )}
            </button>
          </div>
        </div>

        {/* Mobile Navigation */}
        {mobileMenuOpen && (
          <div className="md:hidden py-4 border-t border-blue-800 animate-fade-in-up">
            {/* Busca Mobile */}
            <div className="mb-4 px-3">
              <div className="relative">
                <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 h-4 w-4 text-blue-300" />
                <input
                  type="text"
                  placeholder="Buscar produtos, marcas ou categorias..."
                  className="w-full pl-10 pr-4 py-2 rounded-lg bg-blue-800/50 border border-blue-700 text-white placeholder:text-blue-300 focus:outline-none focus:ring-2 focus:ring-orange-500 text-sm"
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      const query = (e.target as HTMLInputElement).value;
                      if (query.trim()) {
                        window.location.href = `/loja?search=${encodeURIComponent(query.trim())}`;
                        setMobileMenuOpen(false);
                      }
                    }
                  }}
                />
              </div>
            </div>
            <div className="flex flex-col space-y-3">
              {navigation.map((item) => (
                <Link
                  key={item.name}
                  href={item.href}
                  className="text-base font-medium text-white/90 hover:text-white hover:bg-blue-800/30 px-3 py-2 rounded-lg transition-all duration-200 flex items-center justify-between"
                  onClick={() => setMobileMenuOpen(false)}
                >
                  <span className="flex items-center gap-2">
                    {item.name === "Rastrear" && <MapPin className="h-4 w-4" />}
                    {item.name === "InfoProdutos" && (
                      <Package className="h-4 w-4" />
                    )}
                    {item.name}
                  </span>
                  {item.name === "Carrinho" && cartItemsCount > 0 && (
                    <span className="bg-orange-500 text-white text-xs font-bold rounded-full h-5 w-5 flex items-center justify-center">
                      {cartItemsCount}
                    </span>
                  )}
                </Link>
              ))}
              {/* Minha Conta / Criar Conta / Login Mobile */}
              {!userLoading && (
                <>
                  {isLoggedIn && user ? (
                    <a
                      href={`${wcUrl}/minha-conta`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-base font-medium text-white/90 hover:text-white hover:bg-blue-800/30 px-3 py-2 rounded-lg transition-all duration-200 flex items-center gap-2"
                      onClick={() => setMobileMenuOpen(false)}
                    >
                      <User className="h-4 w-4" />
                      <span>Bem-vindo, {user.firstName}</span>
                    </a>
                  ) : (
                    <>
                      <a
                        href={`${wcUrl}/minha-conta`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-base font-medium text-white/90 hover:text-white hover:bg-blue-800/30 px-3 py-2 rounded-lg transition-all duration-200 flex items-center gap-2"
                        onClick={() => setMobileMenuOpen(false)}
                      >
                        <LogIn className="h-4 w-4" />
                        <span>Login</span>
                      </a>
                      <Link
                        href="/loja/criar-conta"
                        className="text-base font-medium text-white/90 hover:text-white hover:bg-blue-800/30 px-3 py-2 rounded-lg transition-all duration-200 flex items-center gap-2"
                        onClick={() => setMobileMenuOpen(false)}
                      >
                        <User className="h-4 w-4" />
                        <span>Criar Conta</span>
                      </Link>
                    </>
                  )}
                </>
              )}
            </div>

            {/* Categorias no Mobile */}
            {!isLoadingCategories && categories.length > 0 && (
              <div className="mt-4 pt-4 border-t border-blue-800">
                <h3 className="text-sm font-semibold text-white/90 mb-3 px-3">
                  Categorias
                </h3>
                <div className="grid grid-cols-3 gap-2 px-3">
                  {categories.map((category) => {
                    const { icon: IconComponent, color } = getCategoryIcon(
                      category.slug,
                    );
                    return (
                      <Link
                        key={category.id}
                        href={`/loja?categoria=${category.slug}`}
                        className="flex flex-col items-center gap-1.5 p-3 rounded-lg bg-blue-800/40 hover:bg-blue-800/60 transition-all duration-200"
                        onClick={() => setMobileMenuOpen(false)}
                      >
                        <IconComponent className={`h-7 w-7 ${color}`} />
                        <span className="text-xs font-medium text-white/90 text-center">
                          {category.name}
                        </span>
                      </Link>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}
      </nav>

      {/* Seção: Ícones de Categorias - Desktop com animação - FORA do container para ocupar toda largura */}
      {(() => {
        // #region agent log
        fetch(
          "http://127.0.0.1:7243/ingest/40b390d5-3ddb-4659-a756-e8ea464909b5",
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              location: "HeaderLoja.tsx:categories-section",
              message: "Renderizando seção de categorias",
              data: {
                isLoadingCategories,
                categoriesLength: categories.length,
                willShowLoading: isLoadingCategories,
                willShowCategories:
                  !isLoadingCategories && categories.length > 0,
                willShowEmpty: !isLoadingCategories && categories.length === 0,
              },
              timestamp: Date.now(),
              sessionId: "debug-session",
              runId: "run1",
              hypothesisId: "K",
            }),
          },
        ).catch(() => {});
        // #endregion

        return isLoadingCategories ? (
          <div className="hidden md:block py-4 border-t border-blue-800/50 bg-blue-900/80 w-full">
            <div className="text-center text-white/60 text-sm">
              Carregando categorias...
            </div>
          </div>
        ) : categories.length > 0 ? (
          <div className="hidden md:block py-3 border-t border-blue-800/50 bg-blue-900/80 w-full">
            {/* Container com overflow-hidden para criar borda infinita - ocupa toda a página */}
            <div className="relative w-full overflow-hidden">
              {/* Container com animação infinita - borda infinita perfeita ocupando toda a página */}
              <div
                className="flex items-center animate-scroll-slow"
                style={
                  {
                    "--duplication-count":
                      categories.length < 8
                        ? 10
                        : categories.length < 15
                          ? 8
                          : categories.length < 25
                            ? 6
                            : 4,
                  } as React.CSSProperties
                }
              >
                {/* Duplicar dinamicamente baseado no número de categorias - mais duplicações para ocupar toda a página */}
                {(() => {
                  // Calcular quantas vezes duplicar: aumentar duplicações para ocupar toda a página
                  const getDuplicationCount = (count: number) => {
                    if (count < 8) return 10; // Muito poucas: 10x para ocupar toda a página
                    if (count < 15) return 8; // Poucas: 8x
                    if (count < 25) return 6; // Médias: 6x
                    return 4; // Muitas: 4x
                  };

                  const dupCount = getDuplicationCount(categories.length);
                  // Criar múltiplas cópias para efeito infinito perfeito e ocupar toda a página
                  const duplicatedCategories = Array(dupCount)
                    .fill(categories)
                    .flat();

                  return duplicatedCategories.map((category, index) => {
                    const { icon: IconComponent, color } = getCategoryIcon(
                      category.slug,
                    );
                    return (
                      <Link
                        key={`${category.id}-${index}`}
                        href={`/loja?categoria=${category.slug}`}
                        className="flex flex-col items-center gap-1.5 px-3 py-2 rounded-lg hover:bg-blue-800/70 transition-all duration-300 group min-w-[85px] flex-shrink-0"
                        title={category.name}
                      >
                        <div
                          className={`p-2.5 rounded-full bg-blue-800/60 group-hover:bg-blue-700/80 transition-all duration-300 shadow-md ${color}`}
                        >
                          <IconComponent className="h-6 w-6" />
                        </div>
                        <span className="text-[11px] font-semibold text-white/90 group-hover:text-white transition-colors duration-300 text-center leading-tight max-w-[85px] truncate">
                          {category.name}
                        </span>
                        {category.count > 0 && (
                          <span className="text-[9px] text-white/50">
                            {category.count}
                          </span>
                        )}
                      </Link>
                    );
                  });
                })()}
              </div>
            </div>
          </div>
        ) : (
          <div className="hidden md:block py-4 border-t border-blue-800/50 bg-blue-900/80 w-full">
            <div className="text-center text-white/60 text-sm">
              Nenhuma categoria disponível
            </div>
          </div>
        );
      })()}

      {/* Mini Cart */}
      <MiniCart isOpen={miniCartOpen} onClose={() => setMiniCartOpen(false)} />
    </header>
  );
}
