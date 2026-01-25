import { HeaderLoja } from "./components/HeaderLoja";
import { Footer } from "@/components/layout/Footer";
import { CouponPopupManager } from "@/components/shared/CouponPopupManager";
import { MainWithSpacing } from "./components/MainWithSpacing";

export default function LojaLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <>
      <HeaderLoja />
      <MainWithSpacing>{children}</MainWithSpacing>
      <Footer />
      <CouponPopupManager />
    </>
  );
}
