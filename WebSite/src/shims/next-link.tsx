/**
 * Shim de `next/link` para o site Astro — `<a>` com a mesma API mínima
 * usada pelos componentes de `@website`.
 */
import {
  forwardRef,
  type AnchorHTMLAttributes,
  type MouseEvent,
  type ReactNode,
} from "react";

type Props = AnchorHTMLAttributes<HTMLAnchorElement> & {
  href: string;
  children?: ReactNode;
  replace?: boolean;
  scroll?: boolean;
  prefetch?: boolean;
  locale?: string | false;
};

const Link = forwardRef<HTMLAnchorElement, Props>(function Link(
  {
    href,
    children,
    replace: _r,
    scroll: _s,
    prefetch: _p,
    locale: _l,
    onClick,
    ...rest
  },
  ref,
) {
  return (
    <a
      ref={ref}
      href={href}
      onClick={(e: MouseEvent<HTMLAnchorElement>) => {
        onClick?.(e);
      }}
      {...rest}
    >
      {children}
    </a>
  );
});

export default Link;
