/**
 * Prévia ILUSTRATIVA da interface (HTML/CSS, sem imagem): mostra a ideia de
 * funil em colunas e de ficha de contato. Não é captura de tela e não traz dado
 * real, nome de cliente, valor ou métrica; os cartões são rótulos genéricos.
 * Sem imagem, não há CLS nem peso extra.
 */

const COLUNAS = [
  { nome: "Novo contato", cartoes: ["Contato A", "Contato B"] },
  { nome: "Em conversa", cartoes: ["Contato C"] },
  { nome: "Proposta", cartoes: ["Contato D"] },
] as const;

const MENU = ["Funil de vendas", "Contatos", "WhatsApp", "Tarefas"] as const;

export function FlowPreview() {
  return (
    <figure className="relative mx-auto w-full max-w-xl">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -inset-4 rounded-[2rem] bg-gradient-to-tr from-cyan-500/20 via-transparent to-orange-500/20 blur-2xl"
      />
      <div
        role="img"
        aria-label="Ilustração da interface do LeadForge Flow: menu lateral e funil de vendas em colunas com cartões de exemplo."
        className="relative overflow-hidden rounded-2xl border border-white/15 bg-white shadow-2xl shadow-black/40"
      >
        {/* barra da janela */}
        <div className="flex items-center gap-1.5 border-b border-slate-200 bg-slate-50 px-4 py-2.5">
          <span className="h-2.5 w-2.5 rounded-full bg-slate-300" />
          <span className="h-2.5 w-2.5 rounded-full bg-slate-300" />
          <span className="h-2.5 w-2.5 rounded-full bg-slate-300" />
          <span className="ml-3 h-2 w-28 rounded bg-slate-200" />
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-[9rem_1fr]">
          <div className="hidden space-y-1 border-r border-slate-200 bg-slate-50 p-3 sm:block">
            {MENU.map((item, i) => (
              <div
                key={item}
                className={
                  i === 0
                    ? "rounded-md bg-navy-900 px-2.5 py-1.5 text-[11px] font-semibold text-white"
                    : "rounded-md px-2.5 py-1.5 text-[11px] font-medium text-slate-600"
                }
              >
                {item}
              </div>
            ))}
          </div>
          <div className="grid grid-cols-3 gap-2 p-3">
            {COLUNAS.map((coluna) => (
              <div key={coluna.nome} className="rounded-lg bg-slate-100 p-2">
                <p className="mb-2 truncate text-[10px] font-bold uppercase tracking-wide text-slate-600">
                  {coluna.nome}
                </p>
                <div className="space-y-2">
                  {coluna.cartoes.map((cartao) => (
                    <div
                      key={cartao}
                      className="rounded-md border border-slate-200 bg-white p-2 shadow-sm"
                    >
                      <p className="text-[10px] font-semibold leading-tight text-slate-800">
                        {cartao}
                      </p>
                      <div className="mt-1.5 h-1.5 w-2/3 rounded bg-slate-200" />
                      <div className="mt-1 h-1.5 w-1/2 rounded bg-slate-100" />
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
      <figcaption className="mt-3 text-center text-xs text-navy-100/70">
        Ilustração da interface: não é uma captura de tela e não mostra dados
        reais.
      </figcaption>
    </figure>
  );
}
