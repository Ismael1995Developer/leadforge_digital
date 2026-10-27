/**
 * Shim de `next/image` para Astro — `<img>` com props compatíveis.
 */
import type { ImgHTMLAttributes } from "react";

type StaticImport = { src: string; height?: number; width?: number };

type Props = Omit<ImgHTMLAttributes<HTMLImageElement>, "src"> & {
  src: string | StaticImport;
  alt: string;
  width?: number | string;
  height?: number | string;
  fill?: boolean;
  priority?: boolean;
  quality?: number;
  placeholder?: string;
  blurDataURL?: string;
  unoptimized?: boolean;
  loader?: unknown;
  sizes?: string;
};

export default function Image({
  src,
  alt,
  width,
  height,
  fill,
  className,
  style,
  sizes: _sizes,
  priority: _p,
  quality: _q,
  placeholder: _ph,
  blurDataURL: _b,
  unoptimized: _u,
  loader: _l,
  ...rest
}: Props) {
  const resolved = typeof src === "string" ? src : src.src;
  return (
    <img
      src={resolved}
      alt={alt}
      width={fill ? undefined : width}
      height={fill ? undefined : height}
      className={className}
      style={
        fill
          ? {
              position: "absolute",
              inset: 0,
              width: "100%",
              height: "100%",
              objectFit: "cover",
              ...style,
            }
          : style
      }
      {...rest}
    />
  );
}
