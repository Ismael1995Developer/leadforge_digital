/**
 * Shim de `next/font/local` — devolve className/variable sem o loader do Next.
 */
type FontFile = { path: string; weight?: string; style?: string };

type Options = {
  src: FontFile[] | string;
  variable?: string;
  display?: string;
  style?: string;
  weight?: string;
};

export default function localFont(options: Options): {
  className: string;
  variable: string;
  style: { fontFamily: string };
} {
  const variable = options.variable ?? "--font-local";
  return {
    className: variable.replace(/^--/, ""),
    variable,
    style: { fontFamily: `var(${variable}), system-ui, sans-serif` },
  };
}
