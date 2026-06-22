import { cn } from "../../../src/utils/utils";

interface SectionProps {
  children: React.ReactNode;
  className?: string;
  id?: string;
  background?:
    | "default"
    | "muted"
    | "dark"
    | "navy"
    | "gradient"
    | "gradient-about";
}

export function Section({
  children,
  className,
  id,
  background = "default",
}: SectionProps) {
  const backgroundClasses = {
    default:           "bg-white",
    muted:             "bg-[#F4F7FB]",
    dark:              "bg-navy-900",  // Azul Autoridade #123A63
    navy:              "bg-navy-950", // Muito escuro #0F172A — rodapé/accent
    gradient:          "gradient-hero",
    "gradient-about":  "gradient-about",
  };

  return (
    <section
      id={id}
      className={cn(
        background === "gradient-about"
          ? "pt-16 sm:pt-20 lg:pt-24 pb-0"
          : "py-16 sm:py-20 lg:py-24",
        backgroundClasses[background],
        className,
      )}
    >
      {children}
    </section>
  );
}
