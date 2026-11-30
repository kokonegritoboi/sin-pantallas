"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Menu, Radio, X } from "lucide-react";

const NAV_ITEMS = [
  { href: "/", label: "Inicio" },
  { href: "/pista", label: "Pista" },
  { href: "/folio", label: "Folio" },
  { href: "/dj", label: "Cabina DJ" },
];

export default function TopNav() {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);

  return (
    <header className="sticky top-0 z-40 h-[68px] border-b border-[#252B36] bg-[#0B0D10]/95 backdrop-blur">
      <div className="mx-auto flex h-full w-full max-w-7xl items-center justify-between gap-4 px-4 sm:px-6">
        <Link href="/" className="flex items-center gap-2.5">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#C9F72D] text-sm font-extrabold tracking-tight text-[#0B0D10]">
            SP
          </span>
          <span className="whitespace-nowrap text-base font-extrabold tracking-tight text-[#F3F5F7] sm:text-lg">
            SIN PANTALLAS
          </span>
        </Link>

        <nav
          aria-label="Navegación principal"
          className="hidden items-center gap-1.5 rounded-full border border-[#252B36] bg-[#13161B] p-1 md:flex"
        >
          {NAV_ITEMS.map((item) => {
            const active = pathname === item.href;
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`whitespace-nowrap rounded-full px-4 py-1.5 text-sm transition ${
                  active
                    ? "bg-[#C9F72D] font-bold text-[#0B0D10]"
                    : "text-[#939CA8] hover:bg-white/5 hover:text-[#F3F5F7]"
                }`}
              >
                {item.label}
              </Link>
            );
          })}
        </nav>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            aria-label="Abrir menú"
            className="inline-flex items-center gap-1.5 rounded-full border border-[#252B36] bg-[#1A1F27] px-3 py-2 text-sm font-semibold text-[#F3F5F7] md:hidden"
          >
            {open ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
            <span>Vistas</span>
          </button>

          <Link
            href="/dj"
            className="hidden items-center gap-2 whitespace-nowrap rounded-full border border-[#252B36] bg-[#1A1F27] px-4 py-2 text-xs font-semibold text-[#F3F5F7] transition hover:border-[#3B4454] hover:bg-[#202630] sm:inline-flex sm:text-sm"
          >
            <Radio className="h-4 w-4 text-[#C9F72D]" />
            <span>Cabina DJ</span>
          </Link>
        </div>
      </div>

      {open && (
        <div className="border-b border-[#252B36] bg-[#13161B] px-4 py-3 md:hidden">
          <div className="grid grid-cols-2 gap-2">
            {NAV_ITEMS.map((item) => {
              const active = pathname === item.href;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={() => setOpen(false)}
                  className={`rounded-full px-3 py-2 text-center text-sm transition ${
                    active
                      ? "bg-[#C9F72D] font-bold text-[#0B0D10]"
                      : "text-[#939CA8] hover:bg-white/5 hover:text-[#F3F5F7]"
                  }`}
                >
                  {item.label}
                </Link>
              );
            })}
          </div>
        </div>
      )}
    </header>
  );
}
