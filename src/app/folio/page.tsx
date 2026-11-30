"use client";

import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import { CheckCircle2, AlertTriangle, Copy, Search } from "lucide-react";
import {
  supabase,
  SesionSinPantallas,
  getLocalSession,
  getLocalSessionByFolio,
  isSessionExpired,
  purgeExpiredSessions,
  getCutoffIso,
} from "@/lib/supabase";

function formatTime(totalSeconds: number) {
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

function FolioContent() {
  const searchParams = useSearchParams();
  const idParam = searchParams.get("id");
  const [sesion, setSesion] = useState<SesionSinPantallas | null>(null);
  const [folioQuery, setFolioQuery] = useState("");
  const [loading, setLoading] = useState(Boolean(idParam));
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    purgeExpiredSessions();
    if (!idParam) {
      setLoading(false);
      return;
    }

    if (!supabase || idParam.startsWith("loc-")) {
      const local = getLocalSession(idParam);
      if (local && !isSessionExpired(local)) setSesion(local);
      else setError("Este folio no existe o expiró después de 30 minutos.");
      setLoading(false);
      return;
    }

    supabase
      .from("sesiones_sin_pantallas")
      .select("*")
      .eq("id", idParam)
      .gte("updated_at", getCutoffIso())
      .single()
      .then(({ data, error: err }) => {
        if (err || !data) {
          setError("Este folio no existe o expiró después de 30 minutos.");
        } else {
          setSesion(data as SesionSinPantallas);
        }
        setLoading(false);
      });
  }, [idParam]);

  async function handleSearch(e: React.FormEvent) {
    e.preventDefault();
    if (!folioQuery.trim()) return;
    setLoading(true);
    setError("");
    await purgeExpiredSessions();

    if (!supabase) {
      const local = getLocalSessionByFolio(folioQuery.trim());
      if (local && !isSessionExpired(local)) setSesion(local);
      else {
        setSesion(null);
        setError("No existe un folio activo con ese código (expiran tras 30 minutos).");
      }
      setLoading(false);
      return;
    }

    const { data, error: err } = await supabase
      .from("sesiones_sin_pantallas")
      .select("*")
      .eq("folio", folioQuery.trim().toUpperCase())
      .gte("updated_at", getCutoffIso())
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (err || !data) {
      setSesion(null);
      setError("No existe un folio activo con ese código (expiran tras 30 minutos).");
    } else {
      setSesion(data as SesionSinPantallas);
    }
    setLoading(false);
  }

  function handleCopy() {
    if (!sesion) return;
    const text = `${sesion.folio} | ${sesion.alias} | ${formatTime(sesion.tiempo_activo_seg)}`;
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  return (
    <div className="grid grid-cols-1 items-start gap-8 lg:grid-cols-12">
      <div className="surface-card space-y-6 p-6 sm:p-8 lg:col-span-7">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[#C9F72D]">
              Comprobante de sesión
            </p>
            <h1 className="mt-1 font-mono text-3xl font-bold tabular-nums text-[#F3F5F7] sm:text-4xl">
              {sesion ? sesion.folio : "Consulta tu folio"}
            </h1>
          </div>
          <span className="rounded-full border border-[#2A313E] bg-[#1A1F27] px-3 py-1.5 font-mono text-xs text-[#D6DCE3]">
            Vigencia 30 min
          </span>
        </div>

        <form onSubmit={handleSearch} className="flex flex-wrap gap-2">
          <input
            type="text"
            placeholder="Buscar folio (ej. SP-4821)"
            value={folioQuery}
            onChange={(e) => setFolioQuery(e.target.value)}
            className="field-input flex-1 px-4 py-2.5 font-mono text-sm uppercase"
          />
          <button
            type="submit"
            className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full bg-[#C9F72D] px-5 py-2.5 text-sm font-bold text-[#0B0D10] transition hover:brightness-105"
          >
            <Search className="h-4 w-4" />
            <span>Buscar</span>
          </button>
        </form>

        {loading && <p className="text-sm text-[#939CA8]">Consultando registro...</p>}

        {error && (
          <div className="rounded-xl border border-[#FF4D2E]/40 bg-[#FF4D2E]/15 p-4 text-xs font-medium text-[#FF8770]">
            {error}
          </div>
        )}

        {!loading && !sesion && !error && (
          <div className="space-y-3 rounded-xl border border-dashed border-[#2A313E] p-6 text-center">
            <p className="text-sm text-[#939CA8]">
              Ingresa tu código de folio o haz check-in en Inicio para generar uno nuevo.
            </p>
            <Link
              href="/"
              className="inline-flex rounded-full bg-[#C9F72D] px-5 py-2.5 text-sm font-bold text-[#0B0D10]"
            >
              Ir al check-in
            </Link>
          </div>
        )}

        {sesion && (
          <div className="space-y-5">
            <div className="grid grid-cols-2 gap-3">
              <div className="rounded-xl border border-[#252B36] bg-[#0E1116] p-4">
                <span className="block text-xs text-[#939CA8]">Tiempo enfocado</span>
                <span className="mt-1 block font-mono text-2xl font-bold tabular-nums text-[#C9F72D]">
                  {formatTime(sesion.tiempo_activo_seg)}
                </span>
              </div>
              <div className="rounded-xl border border-[#252B36] bg-[#0E1116] p-4">
                <span className="block text-xs text-[#939CA8]">Salidas registradas</span>
                <span className="mt-1 block font-mono text-2xl font-bold tabular-nums text-[#F3F5F7]">
                  {sesion.faltas}
                </span>
              </div>
            </div>

            <dl className="space-y-2.5 border-t border-[#252B36] pt-4 text-sm">
              <div className="flex justify-between">
                <dt className="text-[#939CA8]">Asistente</dt>
                <dd className="font-semibold text-[#F3F5F7]">{sesion.alias}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-[#939CA8]">Código de evento</dt>
                <dd className="font-mono text-[#F3F5F7]">{sesion.codigo_evento}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-[#939CA8]">Canal musical</dt>
                <dd className="text-[#F3F5F7]">{sesion.canal}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-[#939CA8]">Estado</dt>
                <dd className="font-semibold capitalize text-[#C9F72D]">{sesion.estado}</dd>
              </div>
            </dl>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
              {sesion.faltas === 0 ? (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-[#C9F72D] px-3.5 py-1.5 text-xs font-bold text-[#0B0D10]">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Pista Limpia (Recompensa)
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-[#2B1512] px-3.5 py-1.5 text-xs font-bold text-[#FF8770] border border-[#FF4D2E]">
                  <AlertTriangle className="h-3.5 w-3.5" />
                  Completado con faltas
                </span>
              )}

              <button
                type="button"
                onClick={handleCopy}
                className="inline-flex items-center gap-1.5 rounded-full border border-[#252B36] bg-[#1A1F27] px-4 py-2 text-xs font-semibold text-[#F3F5F7] hover:border-[#3B4454]"
              >
                <Copy className="h-3.5 w-3.5 text-[#C9F72D]" />
                <span>{copied ? "Copiado" : "Copiar folio"}</span>
              </button>
            </div>
          </div>
        )}
      </div>

      <div className="surface-card space-y-4 p-6 sm:p-8 lg:col-span-5">
        <h2 className="text-lg font-bold text-[#F3F5F7]">Cómo validar tu folio</h2>
        <p className="text-sm leading-relaxed text-[#939CA8]">
          Al terminar la fiesta, enseña tu folio en barra o en puerta. Los folios se purgan
          automáticamente después de 30 minutos de inactividad para proteger tu privacidad.
        </p>
        <div className="flex flex-wrap gap-3 pt-2">
          <Link
            href="/"
            className="rounded-full border border-[#252B36] bg-[#1A1F27] px-5 py-2.5 text-xs font-semibold text-[#F3F5F7] hover:border-[#3B4454]"
          >
            Nuevo check-in
          </Link>
          <Link
            href="/dj"
            className="rounded-full border border-[#252B36] bg-[#1A1F27] px-5 py-2.5 text-xs font-semibold text-[#F3F5F7] hover:border-[#3B4454]"
          >
            Abrir Cabina DJ
          </Link>
        </div>
      </div>
    </div>
  );
}

export default function FolioPage() {
  return (
    <Suspense fallback={<p className="py-12 text-center text-sm text-[#939CA8]">Cargando folio...</p>}>
      <FolioContent />
    </Suspense>
  );
}
