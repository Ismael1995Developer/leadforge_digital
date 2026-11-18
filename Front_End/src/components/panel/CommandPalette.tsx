"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Building2,
  CornerDownLeft,
  FileText,
  LayoutDashboard,
  ListTodo,
  MessageSquare,
  Package,
  Plus,
  Target,
  UserPlus,
  Users,
  Wallet,
  ShoppingCart,
  Wrench,
  Zap,
} from "lucide-react";
import { toast } from "sonner";
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@frontend/components/ui/Command";
import {
  SEARCH_DEBOUNCE_MS,
  isAbortError,
  useLatestRequest,
} from "@frontend/hooks/useLatestRequest";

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

export function CommandPalette({
  boardLabel,
  boardHref = "/dashboard/tarefas",
  showClients,
  showCommercial,
  showCrm,
  showFinance,
  showAutomations,
  showVariableExpenses = false,
}: {
  boardLabel: string;
  boardHref?: string;
  showClients: boolean;
  showCommercial: boolean;
  showCrm: boolean;
  showFinance: boolean;
  showAutomations: boolean;
  showVariableExpenses?: boolean;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [clients, setClients] = useState<ClientHit[]>([]);
  const [tasks, setTasks] = useState<TaskHit[]>([]);
  const [busy, setBusy] = useState(false);

  const navigation = useMemo(
    () => [
      { label: "Dashboard", href: "/dashboard", icon: LayoutDashboard },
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
            ...(showVariableExpenses
              ? [
                  {
                    label: "Gastos Variáveis",
                    href: "/dashboard/gastos-variaveis",
                    icon: ShoppingCart,
                  },
                ]
              : []),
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
      boardHref,
      boardLabel,
      showAutomations,
      showClients,
      showCommercial,
      showCrm,
      showFinance,
      showVariableExpenses,
    ],
  );

  const close = useCallback(() => {
    setOpen(false);
    setQuery("");
    setClients([]);
    setTasks([]);
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setOpen((current) => !current);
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

  const nextSignal = useLatestRequest();
  useEffect(() => {
    if (!open) return;
    const search = query.trim();
    if (!search) {
      setClients([]);
      setTasks([]);
      return;
    }

    // Feature-045.3: tarefas e clientes em paralelo; a busca anterior é
    // cancelada para a resposta velha nunca sobrescrever a nova.
    const timeout = window.setTimeout(async () => {
      const signal = nextSignal();
      const q = encodeURIComponent(search);
      try {
        const [taskResponse, clientResponse] = await Promise.all([
          fetch(`/api/painel/tarefas?q=${q}`, { signal }),
          showClients
            ? fetch(`/api/painel/clientes?q=${q}`, { signal })
            : Promise.resolve(null),
        ]);
        if (taskResponse.ok) {
          const payload = await taskResponse.json();
          const flattened = Object.values(
            payload.board ?? {},
          ).flat() as TaskHit[];
          setTasks(flattened.slice(0, 4));
        }
        if (clientResponse?.ok) {
          const payload = await clientResponse.json();
          setClients((payload.clients ?? []).slice(0, 4));
        }
      } catch (error) {
        if (isAbortError(error)) return;
        setClients([]);
        setTasks([]);
      }
    }, SEARCH_DEBOUNCE_MS);

    return () => window.clearTimeout(timeout);
  }, [open, query, showClients, nextSignal]);

  const createTask = useCallback(
    async (title: string) => {
      setBusy(true);
      try {
        const response = await fetch("/api/painel/tarefas", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          // PR12: quick-add nunca tem contexto de Cliente/Negócio — sempre
          // INTERNAL, pra nunca ficar bloqueado pela exigência de Client
          // em espaços com a política ligada.
          body: JSON.stringify({ title, workContext: "INTERNAL" }),
        });
        if (!response.ok) throw new Error("Não foi possível criar a tarefa.");
        close();
        toast.success("Tarefa criada com sucesso.");
        router.push("/dashboard/tarefas");
      } catch (error) {
        toast.error(
          error instanceof Error ? error.message : "Erro ao criar tarefa.",
        );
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
        const response = await fetch("/api/painel/clientes", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ companyName }),
        });
        const payload = await response.json();
        if (!response.ok || !payload.client?.id) {
          throw new Error(payload.error || "Não foi possível criar o cliente.");
        }
        close();
        toast.success("Cliente criado com sucesso.");
        router.push(`/dashboard/clientes/${payload.client.id}`);
      } catch (error) {
        toast.error(
          error instanceof Error ? error.message : "Erro ao criar cliente.",
        );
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

  const items = useMemo<PaletteItem[]>(() => {
    const search = query.trim();
    const result: PaletteItem[] = [];

    if (search) {
      result.push({
        id: "create-task",
        label: `Criar tarefa: “${search}”`,
        hint: "Enter",
        icon: Plus,
        onSelect: () => createTask(search),
      });
      if (showClients) {
        result.push({
          id: "create-client",
          label: `Criar cliente: “${search}”`,
          icon: UserPlus,
          onSelect: () => createClient(search),
        });
      }
    }

    navigation
      .filter(
        (item) =>
          !search || item.label.toLowerCase().includes(search.toLowerCase()),
      )
      .forEach((item) =>
        result.push({
          id: `nav-${item.href}`,
          label: item.label,
          hint: "Ir para",
          icon: item.icon,
          onSelect: () => go(item.href),
        }),
      );

    clients.forEach((client) =>
      result.push({
        id: `client-${client.id}`,
        label: client.companyName,
        hint: "Cliente",
        icon: Building2,
        onSelect: () => go(`/dashboard/clientes/${client.id}`),
      }),
    );

    tasks.forEach((task) =>
      result.push({
        id: `task-${task.id}`,
        label: task.title,
        hint: "Tarefa",
        icon: ListTodo,
        onSelect: () => go("/dashboard/tarefas"),
      }),
    );

    return result;
  }, [
    clients,
    createClient,
    createTask,
    go,
    navigation,
    query,
    showClients,
    tasks,
  ]);

  return (
    <CommandDialog
      open={open}
      onOpenChange={(next) => (next ? setOpen(true) : close())}
    >
      <CommandInput
        value={query}
        onValueChange={setQuery}
        disabled={busy}
        placeholder="Buscar ou criar — tarefa, cliente, ir para..."
      />
      <CommandList>
        <CommandEmpty>Digite para buscar ou criar.</CommandEmpty>
        <CommandGroup>
          {items.map((item) => {
            const Icon = item.icon;
            return (
              <CommandItem
                key={item.id}
                value={item.id}
                disabled={busy}
                onSelect={() => void item.onSelect()}
              >
                <Icon className="h-4 w-4 text-orange-400" aria-hidden="true" />
                <span className="flex-1 truncate">{item.label}</span>
                {item.hint && (
                  <span className="text-[11px] text-muted-foreground">
                    {item.hint}
                  </span>
                )}
                <CornerDownLeft className="h-3.5 w-3.5 text-muted-foreground" />
              </CommandItem>
            );
          })}
        </CommandGroup>
      </CommandList>
      <div className="flex items-center justify-between border-t border-border px-4 py-2 text-[11px] text-muted-foreground">
        <span>↑↓ navegar · Enter selecionar · Esc fechar</span>
        <span>Cmd/Ctrl + K</span>
      </div>
    </CommandDialog>
  );
}
