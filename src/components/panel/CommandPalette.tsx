"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Search,
  Plus,
  UserPlus,
  Sun,
  LayoutDashboard,
  Users,
  ListTodo,
  CornerDownLeft,
  Building2,
  Package,
  Target,
  FileText,
  MessageSquare,
  Wallet,
  Wrench,
  Zap,
} from "lucide-react";

interface PaletteItem {
  id: string;
  label: string;
  hint?: string;
  icon: React.ElementType;
  onSelect: () => void | Promise<void>;
}

interface ClientHit {
  id: string;
  companyName: string;
}
interface TaskHit {
  id: string;
  title: string;
}

/**
 * Captura Rápida (Cmd/Ctrl+K): cria tarefa/cliente em segundos, busca registros
 * e navega — tudo pelo teclado. Montada no layout do painel (global). Os rótulos
 * de navegação acompanham o espaço de trabalho ativo.
 */
export function CommandPalette({
  homeLabel,
  boardLabel,
  boardHref = "/dashboard/tarefas",
  showClients,
  showCommercial,
  showCrm,
  showFinance,
  showAutomations,
}: {
  homeLabel: string;
  boardLabel: string;
  boardHref?: string;
  showClients: boolean;
  showCommercial: boolean;
  showCrm: boolean;
  showFinance: boolean;
  showAutomations: boolean;
}) {
  const router = useRouter();
  const NAV = useMemo(
    () => [
      { label: homeLabel, href: "/dashboard", icon: Sun },
      {
        label: "Dashboard",
        href: "/dashboard/visao-geral",
        icon: LayoutDashboard,
      },
      ...(showClients
        ? [{ label: "Clientes", href: "/dashboard/clientes", icon: Users }]
        : []),
      ...(showCommercial
        ? [
            { label: "Comercial", href: "/dashboard/comercial", icon: Package },
            {
              label: "Propostas",
              href: "/dashboard/propostas",
              icon: FileText,
            },
            {
              label: "Templates",
              href: "/dashboard/templates",
              icon: MessageSquare,
            },
          ]
        : []),
      ...(showCrm
        ? [{ label: "CRM", href: "/dashboard/crm", icon: Target }]
        : []),
      ...(showFinance
        ? [
            {
              label: "Financeiro",
              href: "/dashboard/financeiro",
              icon: Wallet,
            },
            {
              label: "Ferramentas",
              href: "/dashboard/ferramentas",
              icon: Wrench,
            },
          ]
        : []),
      ...(showAutomations
        ? [{ label: "Automações", href: "/dashboard/automacoes", icon: Zap }]
        : []),
      { label: boardLabel, href: boardHref, icon: ListTodo },
    ],
    [
      homeLabel,
      boardLabel,
      boardHref,
      showClients,
      showCommercial,
      showCrm,
      showFinance,
      showAutomations,
    ],
  );
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [clients, setClients] = useState<ClientHit[]>([]);
  const [tasks, setTasks] = useState<TaskHit[]>([]);
  const [active, setActive] = useState(0);
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const close = useCallback(() => {
    setOpen(false);
    setQuery("");
    setClients([]);
    setTasks([]);
    setActive(0);
  }, []);

  // Atalho global Cmd/Ctrl+K.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen((v) => !v);
      } else if (e.key === "Escape") {
        setOpen(false);
      }
    };
    const onOpen = () => setOpen(true);
    window.addEventListener("keydown", onKey);
    window.addEventListener("leadforge:open-palette", onOpen);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("leadforge:open-palette", onOpen);
    };
  }, []);

  useEffect(() => {
    if (open) setTimeout(() => inputRef.current?.focus(), 20);
  }, [open]);

  // Busca debounced de clientes + tarefas.
  useEffect(() => {
    if (!open) return;
    const q = query.trim();
    if (!q) {
      setClients([]);
      setTasks([]);
      return;
    }
    const t = setTimeout(async () => {
      try {
        const rt = await fetch(
          `/api/painel/tarefas?q=${encodeURIComponent(q)}`,
        );
        if (rt.ok) {
          const j = await rt.json();
          const flat: TaskHit[] = Object.values(
            j.board ?? {},
          ).flat() as TaskHit[];
          setTasks(flat.slice(0, 4).map((t) => ({ id: t.id, title: t.title })));
        }
        if (showClients) {
          const rc = await fetch(
            `/api/painel/clientes?q=${encodeURIComponent(q)}`,
          );
          if (rc.ok) {
            const j = await rc.json();
            setClients(
              (j.clients ?? []).slice(0, 4).map((c: ClientHit) => ({
                id: c.id,
                companyName: c.companyName,
              })),
            );
          }
        }
      } catch {
        /* silencioso */
      }
    }, 250);
    return () => clearTimeout(t);
  }, [query, open, showClients]);

  const createTask = useCallback(
    async (title: string) => {
      setBusy(true);
      try {
        const res = await fetch("/api/painel/tarefas", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ title }),
        });
        close();
        if (res.ok) router.push("/dashboard/tarefas");
      } finally {
        setBusy(false);
      }
    },
    [close, router],
  );

  const createClient = useCallback(
    async (companyName: string) => {
      setBusy(true);
      try {
        const res = await fetch("/api/painel/clientes", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ companyName }),
        });
        const j = await res.json();
        close();
        if (res.ok && j.client?.id)
          router.push(`/dashboard/clientes/${j.client.id}`);
      } finally {
        setBusy(false);
      }
    },
    [close, router],
  );

  const go = useCallback(
    (href: string) => {
      close();
      router.push(href);
    },
    [close, router],
  );

  // Monta a lista achatada de itens (ações + navegação + resultados).
  const items = useMemo<PaletteItem[]>(() => {
    const q = query.trim();
    const list: PaletteItem[] = [];

    if (q) {
      list.push({
        id: "create-task",
        label: `Criar tarefa: “${q}”`,
        hint: "Enter",
        icon: Plus,
        onSelect: () => createTask(q),
      });
      if (showClients) {
        list.push({
          id: "create-client",
          label: `Criar cliente: “${q}”`,
          icon: UserPlus,
          onSelect: () => createClient(q),
        });
      }
    }

    NAV.filter(
      (n) => !q || n.label.toLowerCase().includes(q.toLowerCase()),
    ).forEach((n) =>
      list.push({
        id: `nav-${n.href}`,
        label: n.label,
        hint: "Ir para",
        icon: n.icon,
        onSelect: () => go(n.href),
      }),
    );

    if (showClients) {
      clients.forEach((c) =>
        list.push({
          id: `client-${c.id}`,
          label: c.companyName,
          hint: "Cliente",
          icon: Building2,
          onSelect: () => go(`/dashboard/clientes/${c.id}`),
        }),
      );
    }

    tasks.forEach((t) =>
      list.push({
        id: `task-${t.id}`,
        label: t.title,
        hint: "Tarefa",
        icon: ListTodo,
        onSelect: () => go("/dashboard/tarefas"),
      }),
    );

    return list;
  }, [query, clients, tasks, createTask, createClient, go, NAV, showClients]);

  // Mantém o índice ativo dentro dos limites.
  useEffect(() => {
    setActive((a) => Math.min(a, Math.max(0, items.length - 1)));
  }, [items.length]);

  const onInputKey = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((a) => Math.min(a + 1, items.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => Math.max(a - 1, 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      items[active]?.onSelect();
    }
  };

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[60] flex items-start justify-center bg-black/60 p-4 pt-[12vh] backdrop-blur-sm"
      onClick={close}
    >
      <div
        className="w-full max-w-xl overflow-hidden rounded-2xl border border-white/10 bg-navy-900 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-3 border-b border-white/10 px-4">
          <Search className="h-4 w-4 shrink-0 text-navy-100/40" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={onInputKey}
            disabled={busy}
            placeholder="Buscar ou criar — tarefa, cliente, ir para..."
            className="w-full bg-transparent py-4 text-sm text-white placeholder:text-navy-100/30 focus:outline-none"
          />
        </div>

        <div className="max-h-[50vh] overflow-y-auto p-2">
          {items.length === 0 ? (
            <p className="px-3 py-6 text-center text-sm text-navy-100/40">
              Digite para buscar ou criar.
            </p>
          ) : (
            items.map((item, i) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  type="button"
                  onMouseEnter={() => setActive(i)}
                  onClick={() => item.onSelect()}
                  className={`flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-sm transition-colors ${
                    i === active
                      ? "bg-orange-500/15 text-white"
                      : "text-navy-100/70 hover:bg-white/5"
                  }`}
                >
                  <Icon className="h-4 w-4 shrink-0 text-orange-300/80" />
                  <span className="flex-1 truncate">{item.label}</span>
                  {item.hint && (
                    <span className="shrink-0 text-[11px] text-navy-100/30">
                      {item.hint}
                    </span>
                  )}
                  {i === active && (
                    <CornerDownLeft className="h-3.5 w-3.5 shrink-0 text-navy-100/40" />
                  )}
                </button>
              );
            })
          )}
        </div>

        <div className="flex items-center justify-between border-t border-white/10 px-4 py-2 text-[11px] text-navy-100/30">
          <span>↑↓ navegar · Enter selecionar · Esc fechar</span>
          <span>Cmd/Ctrl + K</span>
        </div>
      </div>
    </div>
  );
}
