"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  Headphones,
  ShieldAlert,
  SlidersHorizontal,
} from "lucide-react";
import {
  supabase,
  isSupabaseConfigured,
  saveLocalSession,
  SesionSinPantallas,
} from "@/lib/supabase";

export default function CheckInPage() {
  const router = useRouter();
  const [alias, setAlias] = useState("");
  const [codigoEvento, setCodigoEvento] = useState("BERLIN-UTVAM");
  const [canal, setCanal] = useState<"DJ-EN-VIVO" | "CANAL-BACKUP">("DJ-EN-VIVO");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  async function registerAndGo(targetAlias: string, targetCode: string) {
    setLoading(true);
    setError("");

    const folio = `SP-${Math.floor(1000 + Math.random() * 9000)}`;
    const now = new Date().toISOString();

    if (isSupabaseConfigured && supabase) {
      const { data, error: dbError } = await supabase
        .from("sesiones_sin_pantallas")
        .insert({
          folio,
          alias: targetAlias,
          codigo_evento: targetCode,
          canal,
          estado: "activo",
          tiempo_activo_seg: 0,
          faltas: 0,
        })
        .select("id")
        .single();

      if (dbError || !data) {
        setError(dbError?.message || "No se pudo registrar tu entrada. Revisa Supabase.");
        setLoading(false);
        return;
      }

      sessionStorage.setItem("sp_session_id", data.id);
      router.push(`/pista?id=${data.id}`);
      return;
    }

    const localId = `loc-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const localSesion: SesionSinPantallas = {
      id: localId,
      folio,
      alias: targetAlias,
      codigo_evento: targetCode,
      canal,
      estado: "activo",
      tiempo_activo_seg: 0,
      faltas: 0,
      created_at: now,
      updated_at: now,
    };
    saveLocalSession(localSesion);
    sessionStorage.setItem("sp_session_id", localId);
    router.push(`/pista?id=${localId}`);
  }

  async function handleCheckIn(e: React.FormEvent) {
    e.preventDefault();
    const cleanAlias = alias.trim();
    const cleanCode = codigoEvento.trim().toUpperCase() || "BERLIN-UTVAM";

    if (cleanAlias.length < 2) {
      setError("Escribe un alias de al menos 2 caracteres.");
      return;
    }

    await registerAndGo(cleanAlias, cleanCode);
  }

  async function handleFastDemo() {
    const cleanCode = codigoEvento.trim().toUpperCase() || "BERLIN-UTVAM";
    await registerAndGo(alias.trim() || "Invitado Demo", cleanCode);
  }

  return (
    <div className="space-y-14">
      <section className="grid grid-cols-1 items-start gap-8 lg:grid-cols-12 lg:gap-10">
        <div className="space-y-6 lg:col-span-6">
          <div className="space-y-3">
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-[#C9F72D]">
              Silent party con Modo Enfoque
            </p>
            <h1 className="text-4xl font-extrabold leading-[1.06] tracking-tight text-[#F3F5F7] sm:text-5xl">
              Menos redes sociales.
              <br />
              Más música en la pista.
            </h1>
            <p className="max-w-[48ch] text-base leading-relaxed text-[#939CA8]">
              Conecta tus audífonos, guarda el teléfono y sintoniza al DJ. Si abres otra app, el
              audio se pausa al instante.
            </p>
          </div>

          <form onSubmit={handleCheckIn} className="surface-card space-y-5 p-5 sm:p-6" noValidate>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="flex flex-col gap-1.5">
                <label htmlFor="alias" className="text-xs font-semibold text-[#D6DCE3]">
                  Tu alias en la pista
                </label>
                <input
                  id="alias"
                  type="text"
                  maxLength={30}
                  placeholder="Ej. Koko, Vale, Diego"
                  value={alias}
                  onChange={(e) => setAlias(e.target.value)}
                  className="field-input px-3.5 py-2.5 text-sm"
                />
              </div>

              <div className="flex flex-col gap-1.5">
                <label htmlFor="codigo" className="text-xs font-semibold text-[#D6DCE3]">
                  Código del evento
                </label>
                <input
                  id="codigo"
                  type="text"
                  maxLength={24}
                  value={codigoEvento}
                  onChange={(e) => setCodigoEvento(e.target.value)}
                  className="field-input px-3.5 py-2.5 font-mono text-sm uppercase"
                />
              </div>
            </div>

            <div className="space-y-2">
              <span className="block text-xs font-semibold text-[#D6DCE3]">Canal musical</span>
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <button
                  type="button"
                  onClick={() => setCanal("DJ-EN-VIVO")}
                  className={`rounded-xl border p-3.5 text-left transition ${
                    canal === "DJ-EN-VIVO"
                      ? "border-[#C9F72D] bg-[#C9F72D]/10"
                      : "border-[#2A313E] bg-[#0E1116] hover:border-[#3B4454]"
                  }`}
                >
                  <span className="block text-sm font-bold text-[#F3F5F7]">DJ en Vivo</span>
                  <span className="mt-0.5 block text-xs text-[#939CA8]">
                    Señal directa de cabina
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => setCanal("CANAL-BACKUP")}
                  className={`rounded-xl border p-3.5 text-left transition ${
                    canal === "CANAL-BACKUP"
                      ? "border-[#C9F72D] bg-[#C9F72D]/10"
                      : "border-[#2A313E] bg-[#0E1116] hover:border-[#3B4454]"
                  }`}
                >
                  <span className="block text-sm font-bold text-[#F3F5F7]">Canal Backup</span>
                  <span className="mt-0.5 block text-xs text-[#939CA8]">
                    Beat integrado 128 BPM
                  </span>
                </button>
              </div>
            </div>

            {error && (
              <div className="flex items-start gap-2 rounded-xl border border-[#FF4D2E]/40 bg-[#FF4D2E]/15 p-3 text-xs font-medium text-[#FF8770]">
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-3 pt-1">
              <button
                type="submit"
                disabled={loading}
                className="inline-flex items-center gap-2 whitespace-nowrap rounded-full bg-[#C9F72D] px-6 py-3 text-sm font-bold text-[#0B0D10] transition hover:brightness-105 active:scale-[0.98] disabled:opacity-50"
              >
                <span>{loading ? "Registrando acceso..." : "Entrar a la pista"}</span>
                <ArrowRight className="h-4 w-4" />
              </button>

              <button
                type="button"
                disabled={loading}
                onClick={handleFastDemo}
                className="inline-flex items-center gap-2 whitespace-nowrap rounded-full border border-[#252B36] bg-[#1A1F27] px-5 py-3 text-sm font-semibold text-[#F3F5F7] transition hover:border-[#3B4454] hover:bg-[#202630] active:scale-[0.98] disabled:opacity-50"
              >
                <Headphones className="h-4 w-4 text-[#C9F72D]" />
                <span>Demo rápida</span>
              </button>
            </div>
          </form>
        </div>

        <div className="space-y-4 lg:col-span-6">
          <div className="overflow-hidden rounded-2xl border border-[#252B36] bg-[#13161B]">
            <img
              src="/hero-club.jpg"
              alt="Asistentes bailando con audífonos en una fiesta silenciosa sin pantallas"
              className="block h-[260px] w-full object-cover sm:h-[360px] lg:h-[420px]"
            />
          </div>
          <p className="text-xs text-[#939CA8]">
            Tu teléfono funciona solo como receptor de audio. Sin descargar apps ni rentar diademas
            externas.
          </p>
        </div>
      </section>

      <section className="border-t border-[#1D222B] pt-10">
        <h2 className="mb-6 text-2xl font-extrabold tracking-tight text-[#F3F5F7] sm:text-3xl">
          Cómo funciona la regla en tres pasos
        </h2>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-12">
          <article className="flex min-h-[180px] flex-col justify-between rounded-2xl bg-[#C9F72D] p-6 text-[#0B0D10] md:col-span-5">
            <div className="flex h-10 w-10 items-center justify-center rounded-full bg-[#0B0D10] text-[#C9F72D]">
              <Headphones className="h-5 w-5" />
            </div>
            <div className="mt-6">
              <h3 className="text-lg font-extrabold tracking-tight">
                Tu celular es solo un reproductor
              </h3>
              <p className="mt-1.5 text-sm leading-relaxed text-[#1E2412]">
                Conectas tus audífonos, activas el audio y guardas el teléfono en tu bolsillo para
                disfrutar la noche.
              </p>
            </div>
          </article>

          <article className="surface-card flex min-h-[180px] flex-col justify-between p-6 md:col-span-4">
            <div className="flex h-10 w-10 items-center justify-center rounded-full border border-[#252B36] bg-[#1A1F27] text-[#C9F72D]">
              <ShieldAlert className="h-5 w-5" />
            </div>
            <div className="mt-6">
              <h3 className="text-lg font-bold tracking-tight text-[#F3F5F7]">
                Pausa automática al distraerte
              </h3>
              <p className="mt-1.5 text-sm leading-relaxed text-[#939CA8]">
                Si cambias de pestaña o abres redes sociales, la música se detiene de inmediato y
                registra la salida.
              </p>
            </div>
          </article>

          <article className="surface-card flex min-h-[180px] flex-col justify-between p-6 md:col-span-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-full border border-[#252B36] bg-[#1A1F27] text-[#C9F72D]">
              <SlidersHorizontal className="h-5 w-5" />
            </div>
            <div className="mt-6">
              <h3 className="text-lg font-bold tracking-tight text-[#F3F5F7]">
                Control desde cabina
              </h3>
              <p className="mt-1.5 text-sm leading-relaxed text-[#939CA8]">
                El DJ reactiva tu acceso con un toque o puedes usar el PIN de zona libre en cabina.
              </p>
            </div>
          </article>
        </div>
      </section>
    </div>
  );
}
