import type { Metadata, Viewport } from "next";
import { Plus_Jakarta_Sans, JetBrains_Mono } from "next/font/google";
import TopNav from "@/components/TopNav";
import "./globals.css";

const jakarta = Plus_Jakarta_Sans({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700", "800"],
  variable: "--font-jakarta",
});

const jetbrains = JetBrains_Mono({
  subsets: ["latin"],
  weight: ["500", "600", "700"],
  variable: "--font-mono",
});

export const metadata: Metadata = {
  title: "Sin Pantallas - Silent Party con Modo Enfoque",
  description: "Experiencia de fiesta sin redes sociales con audio en vivo y Modo Enfoque.",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="es" className={`${jakarta.variable} ${jetbrains.variable}`}>
      <body
        className={`${jakarta.className} flex min-h-[100dvh] flex-col bg-[#0B0D10] text-[#F3F5F7] antialiased selection:bg-[#C9F72D] selection:text-[#0B0D10]`}
      >
        <TopNav />
        <main className="mx-auto flex w-full max-w-7xl flex-1 flex-col px-4 pb-16 pt-8 sm:px-6 sm:pt-12">
          {children}
        </main>
        <footer className="border-t border-[#1D222B] px-4 py-6 text-xs text-[#939CA8] sm:px-6">
          <div className="mx-auto flex w-full max-w-7xl flex-col items-center justify-between gap-2 sm:flex-row">
            <span>Sin Pantallas. Desarrollo de Nuevos Productos, UTVAM (Grupo LNM 701).</span>
            <span>Datos de prueba seguros. Sin contraseñas ni información sensible.</span>
          </div>
        </footer>
      </body>
    </html>
  );
}
