"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  Mic,
  MicOff,
  Music,
  RefreshCw,
  Unlock,
  Users,
} from "lucide-react";
import {
  supabase,
  isSupabaseConfigured,
  SesionSinPantallas,
  listLocalSessions,
  updateLocalSession,
  purgeExpiredSessions,
  getCutoffIso,
} from "@/lib/supabase";
import { ICE_SERVERS, SignalMessage } from "@/lib/webrtc";

function floatToPcm16Base64(input: Float32Array, inRate: number, outRate: number): string {
  const ratio = inRate / outRate;
  const outLen = Math.max(1, Math.floor(input.length / ratio));
  const pcm = new Int16Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const idx = Math.min(input.length - 1, Math.floor(i * ratio));
    const s = Math.max(-1, Math.min(1, input[idx]));
    pcm[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  const bytes = new Uint8Array(pcm.buffer);
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

export default function DjPanelPage() {
  const [codigoEvento, setCodigoEvento] = useState("BERLIN-UTVAM");
  const [sourceMode, setSourceMode] = useState<"mic" | "file">("mic");
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState("");
  const [audioFile, setAudioFile] = useState<File | null>(null);
  const [audioFileName, setAudioFileName] = useState("");
  const [isStreaming, setIsStreaming] = useState(false);
  const [audioLevel, setAudioLevel] = useState(0);
  const [sesiones, setSesiones] = useState<SesionSinPantallas[]>([]);
  const [error, setError] = useState("");

  const streamRef = useRef<MediaStream | null>(null);
  const bufferSourceRef = useRef<AudioBufferSourceNode | null>(null);
  const peersRef = useRef<Map<string, RTCPeerConnection>>(new Map());
  const pendingCandidatesRef = useRef<Map<string, RTCIceCandidateInit[]>>(new Map());
  const signalChannelRef = useRef<ReturnType<NonNullable<typeof supabase>["channel"]> | null>(null);
  const meterAnimRef = useRef<number | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const relayNodeRef = useRef<ScriptProcessorNode | null>(null);
  const relayGainRef = useRef<GainNode | null>(null);
  const relayEnabledRef = useRef(false);

  async function loadAudioInputs() {
    try {
      const list = await navigator.mediaDevices.enumerateDevices();
      const inputs = list.filter((d) => d.kind === "audioinput");
      setDevices(inputs);
      if (inputs[0] && !selectedDeviceId) setSelectedDeviceId(inputs[0].deviceId);
    } catch {
      // Permiso pendiente hasta activar micrófono
    }
  }

  async function fetchSesiones() {
    await purgeExpiredSessions();
    if (!supabase) {
      setSesiones(listLocalSessions());
      return;
    }
    const { data } = await supabase
      .from("sesiones_sin_pantallas")
      .select("*")
      .gte("updated_at", getCutoffIso())
      .order("created_at", { ascending: false })
      .limit(30);
    if (data) setSesiones(data as SesionSinPantallas[]);
  }

  function cleanupBroadcast() {
    if (meterAnimRef.current) {
      cancelAnimationFrame(meterAnimRef.current);
      meterAnimRef.current = null;
    }
    try {
      bufferSourceRef.current?.stop();
      bufferSourceRef.current?.disconnect();
    } catch {
      // ignore
    }
    bufferSourceRef.current = null;

    relayEnabledRef.current = false;
    try {
      relayNodeRef.current?.disconnect();
      relayGainRef.current?.disconnect();
    } catch {
      // ignore
    }
    relayNodeRef.current = null;
    relayGainRef.current = null;

    signalChannelRef.current?.send({
      type: "broadcast",
      event: "signal",
      payload: { type: "dj-stop" } satisfies SignalMessage,
    });
    if (signalChannelRef.current && supabase) {
      supabase.removeChannel(signalChannelRef.current);
    }
    signalChannelRef.current = null;

    peersRef.current.forEach((pc) => pc.close());
    peersRef.current.clear();
    pendingCandidatesRef.current.clear();

    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;

    audioCtxRef.current?.close().catch(() => {});
    audioCtxRef.current = null;
  }

  useEffect(() => {
    loadAudioInputs();
    fetchSesiones();

    const purgeInterval = setInterval(() => {
      fetchSesiones();
    }, 60000);

    let dbSub: ReturnType<NonNullable<typeof supabase>["channel"]> | null = null;
    if (supabase) {
      dbSub = supabase
        .channel("panel-organizador")
        .on(
          "postgres_changes",
          { event: "*", schema: "public", table: "sesiones_sin_pantallas" },
          () => {
            fetchSesiones();
          }
        )
        .subscribe();
    }

    return () => {
      clearInterval(purgeInterval);
      if (dbSub && supabase) supabase.removeChannel(dbSub);
      cleanupBroadcast();
    };
  }, []);

  function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setAudioFile(file);
    setAudioFileName(file.name);
    setError("");
  }

  async function startBroadcast() {
    setError("");
    cleanupBroadcast();

    try {
      let stream: MediaStream;
      let sourceNode: AudioNode;
      const AudioContextClass =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioContextClass();
      audioCtxRef.current = ctx;
      if (ctx.state === "suspended") await ctx.resume();

      if (sourceMode === "file") {
        if (!audioFile) {
          setError("Selecciona primero un archivo MP3 o WAV para transmitir.");
          ctx.close().catch(() => {});
          audioCtxRef.current = null;
          return;
        }
        const arrayBuf = await audioFile.arrayBuffer();
        const decoded = await ctx.decodeAudioData(arrayBuf);
        const bufferSource = ctx.createBufferSource();
        bufferSource.buffer = decoded;
        bufferSource.loop = true;
        bufferSourceRef.current = bufferSource;

        const dest = ctx.createMediaStreamDestination();
        bufferSource.connect(dest);
        bufferSource.connect(ctx.destination);
        bufferSource.start(0);
        stream = dest.stream;
        sourceNode = bufferSource;
      } else {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            deviceId: selectedDeviceId ? { exact: selectedDeviceId } : undefined,
            echoCancellation: false,
            noiseSuppression: false,
            autoGainControl: false,
          },
        });
        await loadAudioInputs();
        sourceNode = ctx.createMediaStreamSource(stream);
      }

      const analyser = ctx.createAnalyser();
      analyser.fftSize = 64;
      sourceNode.connect(analyser);
      const dataArray = new Uint8Array(analyser.frequencyBinCount);
      const updateMeter = () => {
        analyser.getByteFrequencyData(dataArray);
        const avg = dataArray.reduce((a, b) => a + b, 0) / dataArray.length;
        setAudioLevel(Math.min(100, Math.round((avg / 128) * 100)));
        meterAnimRef.current = requestAnimationFrame(updateMeter);
      };
      updateMeter();

      streamRef.current = stream;

      if (isSupabaseConfigured && supabase) {
        const roomName = `webrtc-sp-${codigoEvento.trim().toUpperCase()}`;
        const channel = supabase.channel(roomName, {
          config: { broadcast: { self: false } },
        });
        signalChannelRef.current = channel;

        const processor = ctx.createScriptProcessor(4096, 1, 1);
        const silentGain = ctx.createGain();
        silentGain.gain.value = 0;
        sourceNode.connect(processor);
        processor.connect(silentGain);
        silentGain.connect(ctx.destination);
        relayNodeRef.current = processor;
        relayGainRef.current = silentGain;

        processor.onaudioprocess = (ev) => {
          if (!relayEnabledRef.current) return;
          const input = ev.inputBuffer.getChannelData(0);
          const pcm16 = floatToPcm16Base64(input, ctx.sampleRate, 16000);
          channel.send({
            type: "broadcast",
            event: "signal",
            payload: {
              type: "relay-audio",
              sampleRate: 16000,
              pcm16,
            } satisfies SignalMessage,
          });
        };

        const connectToListener = async (listenerId: string) => {
          peersRef.current.get(listenerId)?.close();
          pendingCandidatesRef.current.set(listenerId, []);
          const pc = new RTCPeerConnection(ICE_SERVERS);
          peersRef.current.set(listenerId, pc);

          stream.getTracks().forEach((track) => pc.addTrack(track, stream));

          pc.onicecandidate = (event) => {
            if (event.candidate) {
              channel.send({
                type: "broadcast",
                event: "signal",
                payload: {
                  type: "ice-candidate",
                  listenerId,
                  from: "dj",
                  candidate: event.candidate.toJSON(),
                } satisfies SignalMessage,
              });
            }
          };

          const offer = await pc.createOffer();
          await pc.setLocalDescription(offer);
          channel.send({
            type: "broadcast",
            event: "signal",
            payload: {
              type: "offer",
              listenerId,
              sdp: { type: offer.type, sdp: offer.sdp },
            } satisfies SignalMessage,
          });
        };

        channel
          .on("broadcast", { event: "signal" }, async ({ payload }) => {
            const msg = payload as SignalMessage;
            if (msg.type === "listener-join") {
              await connectToListener(msg.listenerId);
            } else if (msg.type === "need-relay") {
              relayEnabledRef.current = true;
            } else if (msg.type === "answer") {
              const pc = peersRef.current.get(msg.listenerId);
              if (pc) {
                await pc.setRemoteDescription(new RTCSessionDescription(msg.sdp));
                const queued = pendingCandidatesRef.current.get(msg.listenerId) || [];
                pendingCandidatesRef.current.set(msg.listenerId, []);
                for (const cand of queued) {
                  await pc.addIceCandidate(new RTCIceCandidate(cand)).catch(() => {});
                }
              }
            } else if (msg.type === "ice-candidate" && msg.from === "listener") {
              const pc = peersRef.current.get(msg.listenerId);
              if (pc && pc.remoteDescription) {
                await pc.addIceCandidate(new RTCIceCandidate(msg.candidate)).catch(() => {});
              } else {
                const list = pendingCandidatesRef.current.get(msg.listenerId) || [];
                list.push(msg.candidate);
                pendingCandidatesRef.current.set(msg.listenerId, list);
              }
            }
          })
          .subscribe((status) => {
            if (status === "SUBSCRIBED") {
              channel.send({
                type: "broadcast",
                event: "signal",
                payload: { type: "dj-ready" } satisfies SignalMessage,
              });
            }
          });
      }

      setIsStreaming(true);
    } catch (err) {
      cleanupBroadcast();
      setError(
        err instanceof Error
          ? `No se pudo iniciar el audio: ${err.message}`
          : "Permiso de micrófono/interfaz denegado."
      );
    }
  }

  function stopBroadcast() {
    cleanupBroadcast();
    setAudioLevel(0);
    setIsStreaming(false);
  }

  async function handleReactivate(id: string) {
    if (!supabase || id.startsWith("loc-")) {
      updateLocalSession(id, { estado: "activo" });
      fetchSesiones();
      return;
    }
    await supabase
      .from("sesiones_sin_pantallas")
      .update({ estado: "activo", updated_at: new Date().toISOString() })
      .eq("id", id);
    fetchSesiones();
  }


  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight text-[#F3F5F7] sm:text-3xl">
            Cabina DJ y control de pista
          </h1>
          <p className="mt-1 text-sm text-[#939CA8]">
            Transmite desde micrófono o archivo MP3/WAV y reactiva asistentes en tiempo real.
          </p>
        </div>
        <span
          className={`rounded-full px-3.5 py-1.5 text-xs font-bold ${
            isStreaming
              ? "bg-[#C9F72D] text-[#0B0D10]"
              : "border border-[#2A313E] bg-[#1A1F27] text-[#939CA8]"
          }`}
        >
          {isStreaming ? "Al aire (WebRTC + Relay)" : "Cabina en espera"}
        </span>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <section className="surface-card flex flex-col justify-between space-y-5 p-6 lg:col-span-5">
          <div className="space-y-4">
            <h2 className="text-base font-bold text-[#F3F5F7]">Fuente de audio en vivo</h2>

            <div className="flex flex-col gap-1.5">
              <label className="text-xs font-semibold text-[#D6DCE3]">Código del evento</label>
              <input
                type="text"
                value={codigoEvento}
                onChange={(e) => setCodigoEvento(e.target.value)}
                disabled={isStreaming}
                className="field-input px-3.5 py-2.5 font-mono text-sm uppercase disabled:opacity-60"
              />
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                disabled={isStreaming}
                onClick={() => setSourceMode("mic")}
                className={`rounded-xl border p-3 text-left transition ${
                  sourceMode === "mic"
                    ? "border-[#C9F72D] bg-[#C9F72D]/10"
                    : "border-[#2A313E] bg-[#0E1116]"
                }`}
              >
                <span className="flex items-center gap-1.5 text-sm font-bold text-[#F3F5F7]">
                  <Mic className="h-4 w-4 text-[#C9F72D]" />
                  Mic / Interfaz
                </span>
                <span className="mt-0.5 block text-xs text-[#939CA8]">Entrada directa</span>
              </button>

              <button
                type="button"
                disabled={isStreaming}
                onClick={() => setSourceMode("file")}
                className={`rounded-xl border p-3 text-left transition ${
                  sourceMode === "file"
                    ? "border-[#C9F72D] bg-[#C9F72D]/10"
                    : "border-[#2A313E] bg-[#0E1116]"
                }`}
              >
                <span className="flex items-center gap-1.5 text-sm font-bold text-[#F3F5F7]">
                  <Music className="h-4 w-4 text-[#C9F72D]" />
                  MP3 / WAV
                </span>
                <span className="mt-0.5 block text-xs text-[#939CA8]">Web Audio decode</span>
              </button>
            </div>

            {sourceMode === "mic" ? (
              <div className="flex flex-col gap-1.5">
                <label className="text-xs font-semibold text-[#D6DCE3]">Entrada de audio</label>
                <select
                  value={selectedDeviceId}
                  onChange={(e) => setSelectedDeviceId(e.target.value)}
                  disabled={isStreaming}
                  className="field-input px-3.5 py-2.5 text-xs"
                >
                  {devices.length === 0 ? (
                    <option value="">Entrada predeterminada del dispositivo</option>
                  ) : (
                    devices.map((d, idx) => (
                      <option key={d.deviceId || idx} value={d.deviceId}>
                        {d.label || `Entrada de audio ${idx + 1}`}
                      </option>
                    ))
                  )}
                </select>
              </div>
            ) : (
              <div className="flex flex-col gap-1.5">
                <label className="text-xs font-semibold text-[#D6DCE3]">Archivo de audio local</label>
                <input
                  type="file"
                  accept="audio/*"
                  disabled={isStreaming}
                  onChange={handleFileChange}
                  className="field-input w-full px-3 py-2 text-xs file:mr-3 file:rounded-full file:border-0 file:bg-[#C9F72D] file:px-3 file:py-1 file:text-xs file:font-bold file:text-[#0B0D10]"
                />
                {audioFileName && (
                  <p className="truncate text-xs text-[#C9F72D]">{audioFileName}</p>
                )}
              </div>
            )}

            {isStreaming && (
              <div className="space-y-1.5 rounded-xl border border-[#252B36] bg-[#0E1116] p-3.5">
                <div className="flex justify-between text-xs text-[#939CA8]">
                  <span>
                    {isSupabaseConfigured
                      ? "Transmitiendo a invitados"
                      : "Cabina activa en modo local"}
                  </span>
                  <span className="font-mono tabular-nums text-[#C9F72D]">{audioLevel}%</span>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-[#1A1F27]">
                  <div
                    className="h-full rounded-full bg-[#C9F72D] transition-all duration-75"
                    style={{ width: `${audioLevel}%` }}
                  />
                </div>
              </div>
            )}

            {!isSupabaseConfigured && (
              <p className="rounded-xl border border-[#252B36] bg-[#0E1116] p-3 text-xs text-[#939CA8]">
                Modo local activo. Configura Supabase en Vercel para transmitir a otros teléfonos.
              </p>
            )}

            {error && <p className="text-xs font-medium text-[#FF8770]">{error}</p>}
          </div>

          {!isStreaming ? (
            <button
              type="button"
              onClick={startBroadcast}
              className="inline-flex w-full items-center justify-center gap-2 rounded-full bg-[#C9F72D] px-5 py-3 text-sm font-bold text-[#0B0D10] transition hover:brightness-105"
            >
              <Mic className="h-4 w-4" />
              <span>Transmitir audio en vivo</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={stopBroadcast}
              className="inline-flex w-full items-center justify-center gap-2 rounded-full border border-[#FF4D2E]/50 bg-[#FF4D2E] px-5 py-3 text-sm font-bold text-white"
            >
              <MicOff className="h-4 w-4" />
              <span>Detener transmisión</span>
            </button>
          )}
        </section>

        <section className="surface-card space-y-4 p-6 lg:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="inline-flex items-center gap-2 text-base font-bold text-[#F3F5F7]">
                <Users className="h-4 w-4 text-[#C9F72D]" />
                <span>Asistentes conectados ({sesiones.length})</span>
              </h2>
              <p className="mt-0.5 text-xs text-[#939CA8]">
                Folios con vigencia de 30 minutos sincronizados en tiempo real.
              </p>
            </div>
            <button
              type="button"
              onClick={fetchSesiones}
              className="inline-flex items-center gap-1.5 rounded-full border border-[#252B36] bg-[#1A1F27] px-3.5 py-1.5 text-xs font-semibold text-[#F3F5F7] hover:border-[#3B4454]"
            >
              <RefreshCw className="h-3.5 w-3.5 text-[#C9F72D]" />
              <span>Actualizar</span>
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-[#252B36] text-xs text-[#939CA8]">
                  <th className="py-2.5 pr-3 font-semibold">Alias</th>
                  <th className="py-2.5 pr-3 font-semibold">Folio</th>
                  <th className="py-2.5 pr-3 font-semibold">Estado</th>
                  <th className="py-2.5 pr-3 text-right font-semibold">Enfoque</th>
                  <th className="py-2.5 text-right font-semibold">Acción</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1D222B]">
                {sesiones.map((s) => (
                  <tr key={s.id}>
                    <td className="py-3 pr-3 font-semibold text-[#F3F5F7]">{s.alias}</td>
                    <td className="py-3 pr-3 font-mono text-xs text-[#939CA8]">{s.folio}</td>
                    <td className="py-3 pr-3">
                      <span
                        className={`rounded-full px-2.5 py-1 text-xs font-semibold capitalize ${
                          s.estado === "activo"
                            ? "bg-[#1A2410] text-[#C9F72D]"
                            : s.estado === "bloqueado"
                            ? "bg-[#2B1512] text-[#FF8770]"
                            : "bg-[#1E232C] text-[#D6DCE3]"
                        }`}
                      >
                        {s.estado}
                      </span>
                    </td>
                    <td className="py-3 pr-3 text-right font-mono text-xs tabular-nums text-[#D6DCE3]">
                      {s.tiempo_activo_seg}s ({s.faltas} f)
                    </td>
                    <td className="py-3 text-right">
                      {s.estado === "bloqueado" ? (
                        <button
                          type="button"
                          onClick={() => handleReactivate(s.id)}
                          className="inline-flex items-center gap-1 whitespace-nowrap rounded-full bg-[#C9F72D] px-3 py-1 text-xs font-bold text-[#0B0D10]"
                        >
                          <Unlock className="h-3 w-3" />
                          <span>Reactivar</span>
                        </button>
                      ) : (
                        <span className="text-xs text-[#6B7482]">Activo</span>
                      )}
                    </td>
                  </tr>
                ))}
                {sesiones.length === 0 && (
                  <tr>
                    <td colSpan={5} className="py-6 text-center text-xs text-[#939CA8]">
                      Aún no hay asistentes registrados en este evento.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </div>
  );
}
