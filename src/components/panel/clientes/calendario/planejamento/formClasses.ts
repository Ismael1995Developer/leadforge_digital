/**
 * Classes Tailwind compartilhadas pelos steps do wizard e pré-visualização —
 * mesmo padrão de `inputCls`/`labelCls` local já usado em `PostFormModal.tsx`,
 * só que compartilhado entre os ~10 arquivos deste módulo (todos com o mesmo
 * visual) em vez de repetir a constante em cada um.
 */

export const inputCls =
  "w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white placeholder:text-navy-100/30 focus:border-emerald-400/60 focus:outline-none focus:ring-1 focus:ring-emerald-400/40";

export const labelCls = "mb-1 block text-xs font-medium text-navy-100/60";

export const checkboxCls = "h-4 w-4 accent-emerald-500";

export const chipButtonCls = (active: boolean) =>
  `rounded-full border px-3 py-1.5 text-xs font-medium transition-colors ${
    active
      ? "border-emerald-400/50 bg-emerald-400/10 text-emerald-200"
      : "border-white/10 bg-white/5 text-navy-100/60 hover:bg-white/10 hover:text-white"
  }`;
