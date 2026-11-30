"use client";

import { Suspense, useEffect, useRef, useState, useCallback } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import {
  Radio,
  Volume2,
  VolumeX,
  LogOut,
  ArrowLeft,
  Play,
  PhoneOff,
  AlertTriangle,
} from "lucide-react";
import {
  supabase,
  SesionSinPantallas,
  getLocalSession,
  updateLocalSession,
  isSessionExpired,
  purgeExpiredSessions,
  getCutoffIso,
} from "@/lib/supabase";
import { ICE_SERVERS, SignalMessage } from "@/lib/webrtc";

const SILENT_WAV =
  "data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA";

function formatClock(totalSeconds: number) {
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${String(mins).padStart(2, "0")} : ${String(secs).padStart(2, "0")}`;
}

function base64Pcm16ToFloat32(b64: string): Float32Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const pcm = new Int16Array(bytes.buffer);
  const out = new Float32Array(pcm.length);
  for (let i = 0; i < pcm.length; i++) {
    out[i] = pcm[i] / 32768;
  }
  return out;
}

function PistaContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const sessionId =
    searchParams.get("id") ||
    (typeof window !== "undefined" ? sessionStorage.getItem("sp_session_id") : null);

  const [sesion, setSesion] = useState<SesionSinPantallas | null>(null);
  const [audioUnlocked, setAudioUnlocked] = useState(false);
  const [djStatus, setDjStatus] = useState<"esperando" | "conectado" | "backup">("esperando");
  const [muted, setMuted] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [pinInput, setPinInput] = useState("");
  const [loading, setLoading] = useState(true);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const pendingCandidatesRef = useRef<RTCIceCandidateInit[]>([]);
  const listenerIdRef = useRef<string>(`L-${Math.random().toString(36).slice(2, 9)}`);
  const backupIntervalRef = useRef<NodeJS.Timeout | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const relayCtxRef = useRef<AudioContext | null>(null);
  const nextRelayTimeRef = useRef<number>(0);
  const webrtcConnectedRef = useRef(false);
  const wakeLockRef = useRef<{ release: () => Promise<void> } | null>(null);

  const mutedRef = useRef(muted);
  const audioUnlockedRef = useRef(audioUnlocked);
  const sesionRef = useRef(sesion);

  useEffect(() => {
    mutedRef.current = muted;
  }, [muted]);

  useEffect(() => {
    audioUnlockedRef.current = audioUnlocked;
  }, [audioUnlocked]);

  useEffect(() => {
    sesionRef.current = sesion;
  }, [sesion]);

  const stopBackupBeat = useCallback(() => {
    if (backupIntervalRef.current) {
      clearInterval(backupIntervalRef.current);
      backupIntervalRef.current = null;
    }
    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
  }, []);

  const stopRelayAudio = useCallback(() => {
    nextRelayTimeRef.current = 0;
    if (relayCtxRef.current) {
      relayCtxRef.current.close().catch(() => {});
      relayCtxRef.current = null;
    }
  }, []);

  const stopAllAudio = useCallback(() => {
    stopBackupBeat();
    stopRelayAudio();
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.srcObject = null;
      audioRef.current.removeAttribute("src");
    }
    webrtcConnectedRef.current = false;
  }, [stopBackupBeat, stopRelayAudio]);

  const startBackupBeat = useCallback(() => {
    if (backupIntervalRef.current || audioCtxRef.current) return;
    const AudioContextClass =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioContextClass) return;

    const ctx = new AudioContextClass();
    audioCtxRef.current = ctx;
    let step = 0;

    const playStep = () => {
      if (ctx.state === "suspended") ctx.resume().catch(() => {});
      const now = ctx.currentTime;

      if (step % 2 === 0) {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "sine";
        osc.frequency.setValueAtTime(125, now);
        osc.frequency.exponentialRampToValueAtTime(42, now + 0.14);
        gain.gain.setValueAtTime(0.45, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now);
        osc.stop(now + 0.19);
      }

      if (step % 4 === 1) {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "triangle";
        osc.frequency.setValueAtTime(step % 8 === 1 ? 220 : 261.63, now);
        gain.gain.setValueAtTime(0.09, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.25);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now);
        osc.stop(now + 0.26);
      }
      step = (step + 1) % 8;
    };

    playStep();
    backupIntervalRef.current = setInterval(playStep, 250);
  }, []);

  useEffect(() => {
    return () => {
      stopAllAudio();
      pcRef.current?.close();
      pcRef.current = null;
      wakeLockRef.current?.release().catch(() => {});
      wakeLockRef.current = null;
    };
  }, [stopAllAudio]);

  useEffect(() => {
    if (!sessionId) {
      setLoading(false);
      return;
    }

    purgeExpiredSessions();

    if (!supabase || sessionId.startsWith("loc-")) {
      const local = getLocalSession(sessionId);
      if (local && !isSessionExpired(local)) {
        setSesion(local);
        setSeconds(local.tiempo_activo_seg);
      }
      setLoading(false);
      return;
    }

    supabase
      .from("sesiones_sin_pantallas")
      .select("*")
      .eq("id", sessionId)
      .gte("updated_at", getCutoffIso())
      .single()
      .then(({ data }) => {
        if (data) {
          const s = data as SesionSinPantallas;
          setSesion(s);
          setSeconds(s.tiempo_activo_seg);
        }
        setLoading(false);
      });

    const dbChannel = supabase
      .channel(`sesion-${sessionId}`)
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "sesiones_sin_pantallas",
          filter: `id=eq.${sessionId}`,
        },
        (payload) => {
          const updated = payload.new as SesionSinPantallas;
          setSesion(updated);
          if (updated.estado === "activo" && audioUnlockedRef.current) {
            audioRef.current?.play().catch(() => {});
            if (relayCtxRef.current?.state === "suspended") {
              relayCtxRef.current.resume().catch(() => {});
            }
          }
          if (updated.estado === "bloqueado") {
            audioRef.current?.pause();
            stopBackupBeat();
            if (relayCtxRef.current?.state === "running") {
              relayCtxRef.current.suspend().catch(() => {});
            }
          }
        }
      )
      .subscribe();

    return () => {
      supabase?.removeChannel(dbChannel);
    };
  }, [sessionId, stopBackupBeat]);

  useEffect(() => {
    if (!sesion || sesion.estado !== "activo" || !audioUnlocked) return;

    const timer = setInterval(() => {
      setSeconds((prev) => {
        const next = prev + 1;
        if (next % 5 === 0) {
          if (supabase && !sesion.id.startsWith("loc-")) {
            supabase
              .from("sesiones_sin_pantallas")
              .update({ tiempo_activo_seg: next, updated_at: new Date().toISOString() })
              .eq("id", sesion.id)
              .then(() => {});
          } else {
            updateLocalSession(sesion.id, { tiempo_activo_seg: next });
          }
        }
        return next;
      });
    }, 1000);

    return () => clearInterval(timer);
  }, [sesion, audioUnlocked]);

  useEffect(() => {
    if (!sesion || !audioUnlocked) return;

    const handleVisibility = async () => {
      if (document.hidden && sesion.estado === "activo") {
        audioRef.current?.pause();
        stopBackupBeat();
        if (relayCtxRef.current?.state === "running") {
          relayCtxRef.current.suspend().catch(() => {});
        }
        const nuevasFaltas = sesion.faltas + 1;

        setSesion((prev) =>
          prev ? { ...prev, estado: "bloqueado", faltas: nuevasFaltas } : prev
        );

        if (supabase && !sesion.id.startsWith("loc-")) {
          await supabase
            .from("sesiones_sin_pantallas")
            .update({
              estado: "bloqueado",
              faltas: nuevasFaltas,
              tiempo_activo_seg: seconds,
              updated_at: new Date().toISOString(),
            })
            .eq("id", sesion.id);
        } else {
          updateLocalSession(sesion.id, {
            estado: "bloqueado",
            faltas: nuevasFaltas,
            tiempo_activo_seg: seconds,
          });
        }
      }
    };

    document.addEventListener("visibilitychange", handleVisibility);
    return () => document.removeEventListener("visibilitychange", handleVisibility);
  }, [sesion, audioUnlocked, seconds, stopBackupBeat]);

  useEffect(() => {
    if (!audioUnlocked || !sesion || sesion.canal === "CANAL-BACKUP" || !supabase) {
      if (audioUnlocked && sesion && sesion.estado === "activo") {
        if (sesion.canal === "CANAL-BACKUP" || !supabase) {
          setDjStatus("backup");
          if (!mutedRef.current) startBackupBeat();
        }
      }
      return () => {
        stopBackupBeat();
      };
    }

    const roomName = `webrtc-sp-${sesion.codigo_evento.trim().toUpperCase()}`;
    const signalChannel = supabase.channel(roomName, {
      config: { broadcast: { self: false } },
    });
    const listenerId = listenerIdRef.current;
    let relayTimer: NodeJS.Timeout | null = null;

    const requestRelay = () => {
      if (webrtcConnectedRef.current) return;
      signalChannel.send({
        type: "broadcast",
        event: "signal",
        payload: { type: "need-relay", listenerId } satisfies SignalMessage,
      });
    };

    const scheduleRelayFallback = () => {
      if (relayTimer) clearTimeout(relayTimer);
      relayTimer = setTimeout(requestRelay, 2500);
    };

    const playRelayChunk = (sampleRate: number, pcm16B64: string) => {
      if (
        webrtcConnectedRef.current ||
        mutedRef.current ||
        sesionRef.current?.estado !== "activo"
      ) {
        return;
      }

      const AudioContextClass =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioContextClass) return;

      if (!relayCtxRef.current) {
        relayCtxRef.current = new AudioContextClass();
      }
      const ctx = relayCtxRef.current;
      if (ctx.state === "suspended") ctx.resume().catch(() => {});

      const samples = base64Pcm16ToFloat32(pcm16B64);
      const buffer = ctx.createBuffer(1, samples.length, sampleRate);
      buffer.getChannelData(0).set(samples);

      const src = ctx.createBufferSource();
      src.buffer = buffer;
      src.connect(ctx.destination);

      const now = ctx.currentTime;
      if (nextRelayTimeRef.current < now) {
        nextRelayTimeRef.current = now + 0.04;
      }
      src.start(nextRelayTimeRef.current);
      nextRelayTimeRef.current += buffer.duration;

      stopBackupBeat();
      setDjStatus("conectado");
    };

    const setupPeer = () => {
      pcRef.current?.close();
      pendingCandidatesRef.current = [];
      const pc = new RTCPeerConnection(ICE_SERVERS);
      pcRef.current = pc;

      pc.ontrack = (event) => {
        const remoteStream = event.streams[0] || new MediaStream([event.track]);
        if (audioRef.current) {
          audioRef.current.srcObject = remoteStream;
          audioRef.current.muted = mutedRef.current;
          audioRef.current.play().catch(() => {
            webrtcConnectedRef.current = false;
            requestRelay();
          });
        }
      };

      pc.oniceconnectionstatechange = () => {
        const st = pc.iceConnectionState;
        if (st === "connected" || st === "completed") {
          webrtcConnectedRef.current = true;
          if (relayTimer) clearTimeout(relayTimer);
          stopBackupBeat();
          stopRelayAudio();
          setDjStatus("conectado");
        } else if (st === "failed" || st === "disconnected" || st === "closed") {
          webrtcConnectedRef.current = false;
          requestRelay();
        }
      };

      pc.onicecandidate = (event) => {
        if (event.candidate) {
          signalChannel.send({
            type: "broadcast",
            event: "signal",
            payload: {
              type: "ice-candidate",
              listenerId,
              from: "listener",
              candidate: event.candidate.toJSON(),
            } satisfies SignalMessage,
          });
        }
      };

      return pc;
    };

    signalChannel
      .on("broadcast", { event: "signal" }, async ({ payload }) => {
        const msg = payload as SignalMessage;
        if (msg.type === "dj-ready") {
          webrtcConnectedRef.current = false;
          signalChannel.send({
            type: "broadcast",
            event: "signal",
            payload: { type: "listener-join", listenerId } satisfies SignalMessage,
          });
          scheduleRelayFallback();
        } else if (msg.type === "offer" && msg.listenerId === listenerId) {
          const pc = setupPeer();
          await pc.setRemoteDescription(new RTCSessionDescription(msg.sdp));
          const queued = pendingCandidatesRef.current;
          pendingCandidatesRef.current = [];
          for (const cand of queued) {
            await pc.addIceCandidate(new RTCIceCandidate(cand)).catch(() => {});
          }
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          signalChannel.send({
            type: "broadcast",
            event: "signal",
            payload: {
              type: "answer",
              listenerId,
              sdp: { type: answer.type, sdp: answer.sdp },
            } satisfies SignalMessage,
          });
        } else if (
          msg.type === "ice-candidate" &&
          msg.listenerId === listenerId &&
          msg.from === "dj"
        ) {
          if (pcRef.current && pcRef.current.remoteDescription) {
            await pcRef.current
              .addIceCandidate(new RTCIceCandidate(msg.candidate))
              .catch(() => {});
          } else {
            pendingCandidatesRef.current.push(msg.candidate);
          }
        } else if (msg.type === "relay-audio") {
          playRelayChunk(msg.sampleRate, msg.pcm16);
        } else if (msg.type === "dj-stop") {
          webrtcConnectedRef.current = false;
          stopRelayAudio();
          setDjStatus("esperando");
        }
      })
      .subscribe((status) => {
        if (status === "SUBSCRIBED") {
          signalChannel.send({
            type: "broadcast",
            event: "signal",
            payload: { type: "listener-join", listenerId } satisfies SignalMessage,
          });
          scheduleRelayFallback();
        }
      });

    return () => {
      if (relayTimer) clearTimeout(relayTimer);
      pcRef.current?.close();
      pcRef.current = null;
      supabase?.removeChannel(signalChannel);
      stopAllAudio();
    };
  }, [audioUnlocked, sesion?.codigo_evento, sesion?.canal, startBackupBeat, stopBackupBeat, stopRelayAudio, stopAllAudio]);

  async function handleUnlockAudio() {
    setAudioUnlocked(true);
    if (audioRef.current) {
      audioRef.current.src = SILENT_WAV;
      audioRef.current.muted = muted;
      audioRef.current.play().catch(() => {});
    }
    try {
      const AudioContextClass =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (AudioContextClass && !relayCtxRef.current) {
        const ctx = new AudioContextClass();
        if (ctx.state === "suspended") await ctx.resume();
        relayCtxRef.current = ctx;
      }
    } catch {
      // Opcional
    }
    try {
      const nav = navigator as Navigator & {
        wakeLock?: { request: (type: "screen") => Promise<{ release: () => Promise<void> }> };
      };
      if (nav.wakeLock) {
        wakeLockRef.current = await nav.wakeLock.request("screen");
      }
    } catch {
      // WakeLock opcional
    }
  }

  function toggleMute() {
    const next = !muted;
    setMuted(next);
    if (audioRef.current) audioRef.current.muted = next;
    if (next) {
      stopBackupBeat();
      if (relayCtxRef.current?.state === "running") {
        relayCtxRef.current.suspend().catch(() => {});
      }
    } else {
      if (relayCtxRef.current?.state === "suspended") {
        relayCtxRef.current.resume().catch(() => {});
      }
      if (djStatus === "backup" && sesion?.estado === "activo") {
        startBackupBeat();
      }
    }
  }

  async function handleLocalPinUnlock(e: React.FormEvent) {
    e.preventDefault();
    if (pinInput.trim() !== "2026" || !sesion) return;

    if (supabase && !sesion.id.startsWith("loc-")) {
      await supabase
        .from("sesiones_sin_pantallas")
        .update({ estado: "activo", updated_at: new Date().toISOString() })
        .eq("id", sesion.id);
    } else {
      const updated = updateLocalSession(sesion.id, { estado: "activo" });
      if (updated) setSesion(updated);
      if (djStatus === "backup" && !muted) startBackupBeat();
    }
    setPinInput("");
  }

  async function handleFinish() {
    stopAllAudio();
    pcRef.current?.close();
    pcRef.current = null;
    wakeLockRef.current?.release().catch(() => {});
    if (sesion) {
      if (supabase && !sesion.id.startsWith("loc-")) {
        await supabase
          .from("sesiones_sin_pantallas")
          .update({
            estado: "finalizado",
            tiempo_activo_seg: seconds,
            updated_at: new Date().toISOString(),
          })
          .eq("id", sesion.id);
      } else {
        updateLocalSession(sesion.id, { estado: "finalizado", tiempo_activo_seg: seconds });
      }
      router.push(`/folio?id=${sesion.id}`);
    } else {
      router.push("/");
    }
  }


  async function handleSimulateExit() {
    if (!sesion || sesion.estado === "bloqueado") return;
    stopAllAudio();
    const nuevasFaltas = sesion.faltas + 1;
    setSesion((prev) =>
      prev ? { ...prev, estado: "bloqueado", faltas: nuevasFaltas } : prev
    );
    if (supabase && !sesion.id.startsWith("loc-")) {
      await supabase
        .from("sesiones_sin_pantallas")
        .update({
          estado: "bloqueado",
          faltas: nuevasFaltas,
          tiempo_activo_seg: seconds,
          updated_at: new Date().toISOString(),
        })
        .eq("id", sesion.id);
    } else {
      updateLocalSession(sesion.id, {
        estado: "bloqueado",
        faltas: nuevasFaltas,
        tiempo_activo_seg: seconds,
      });
    }
  }

  if (loading) {
    return <p className="py-12 text-center text-sm text-zinc-400">Cargando pista...</p>;
  }

  if (!sesion) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-4 text-center">
        <p className="text-sm text-zinc-300">No hay una sesión activa registrada o tu folio expiró.</p>
        <Link
          href="/"
          className="inline-flex items-center gap-2 rounded-full bg-[#C9F72D] px-5 py-3 text-sm font-extrabold text-[#0b0d10]"
        >
          <ArrowLeft className="h-4 w-4" />
          Ir al Check-in
        </Link>
      </div>
    );
  }

  const litDots = Math.min(24, Math.floor(seconds / 15));


  return (
    <div className="space-y-6">
      <audio ref={audioRef} autoPlay playsInline className="hidden" />

      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight text-[#F3F5F7] sm:text-3xl">
            Modo Enfoque en pista
          </h1>
          <p className="mt-1 text-sm text-[#939CA8]">
            {sesion.estado === "bloqueado"
              ? "Audio detenido hasta reactivación en Cabina DJ o con PIN."
              : audioUnlocked
              ? djStatus === "conectado"
                ? "Audio en vivo conectado desde Cabina DJ. Guarda tu teléfono."
                : djStatus === "backup"
                ? "Beat de respaldo activo. Guarda tu teléfono."
                : "Esperando señal de la Cabina DJ."
              : "Toca Conectar audífonos para desbloquear el audio y empezar."}
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <span
            className={`rounded-full px-3.5 py-1.5 text-xs font-bold ${
              sesion.estado === "bloqueado"
                ? "border border-[#FF4D2E] bg-[#2B1512] text-[#FF8770]"
                : audioUnlocked
                ? "bg-[#C9F72D] text-[#0B0D10]"
                : "border border-[#2A313E] bg-[#1A1F27] text-[#C9F72D]"
            }`}
          >
            {sesion.estado === "bloqueado"
              ? "Pausado por redes"
              : audioUnlocked
              ? "Modo Enfoque activo"
              : "Listo para conectar"}
          </span>
        </div>
      </div>

      {sesion.estado === "bloqueado" && (
        <div className="flex flex-col justify-between gap-4 rounded-2xl border border-[#FF4D2E] bg-[#241311] p-5 sm:flex-row sm:items-center">
          <div className="flex items-start gap-3">
            <AlertTriangle className="mt-0.5 h-6 w-6 shrink-0 text-[#FF4D2E]" />
            <div>
              <h2 className="text-base font-bold text-[#FFD5CE]">
                Música pausada por salida a otra app
              </h2>
              <p className="mt-0.5 text-sm text-[#E4B4AC]">
                Saliste de Sin Pantallas ({sesion.faltas} falta(s)). Pide reactivación en Cabina DJ
                o ingresa el PIN de cabina.
              </p>
            </div>
          </div>

          <form onSubmit={handleLocalPinUnlock} className="flex flex-wrap items-center gap-2">
            <input
              type="password"
              inputMode="numeric"
              placeholder="PIN (2026)"
              value={pinInput}
              onChange={(e) => setPinInput(e.target.value)}
              className="field-input w-28 px-3 py-2 text-center font-mono text-xs font-bold"
            />
            <button
              type="submit"
              className="whitespace-nowrap rounded-full bg-[#C9F72D] px-4 py-2 text-xs font-bold text-[#0B0D10]"
            >
              Reactivar
            </button>
          </form>
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="surface-card flex flex-col justify-between gap-6 p-6 sm:p-8 lg:col-span-7">
          <div className="flex items-center justify-between gap-4">
            <div>
              <span className="text-xs font-semibold uppercase tracking-[0.14em] text-[#939CA8]">
                Tiempo enfocado
              </span>
              <div className="mt-1 font-mono text-5xl font-bold tabular-nums tracking-tight text-[#F3F5F7] sm:text-7xl">
                {formatClock(seconds)}
              </div>
            </div>
            <div className="text-right">
              <span className="block text-xs text-[#939CA8]">Salidas detectadas</span>
              <span className="font-mono text-3xl font-bold tabular-nums text-[#C9F72D]">
                {sesion.faltas}
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#252B36] bg-[#0E1116] px-4 py-3 text-xs">
            <div className="flex items-center gap-2 font-semibold text-[#F3F5F7]">
              <Radio className="h-4 w-4 text-[#C9F72D]" />
              <span>
                {djStatus === "conectado"
                  ? "DJ en vivo conectado"
                  : djStatus === "backup"
                  ? "Beat de respaldo activo"
                  : "Esperando señal del DJ"}
              </span>
            </div>
            {audioUnlocked && djStatus === "esperando" && sesion.estado === "activo" && (
              <button
                type="button"
                onClick={() => {
                  setDjStatus("backup");
                  if (!muted) startBackupBeat();
                }}
                className="rounded-full bg-[#C9F72D] px-3.5 py-1.5 text-xs font-bold text-[#0B0D10]"
              >
                Activar beat de respaldo
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {!audioUnlocked ? (
              <button
                type="button"
                onClick={handleUnlockAudio}
                className="inline-flex items-center gap-2 whitespace-nowrap rounded-full bg-[#C9F72D] px-6 py-3 text-sm font-bold text-[#0B0D10] transition hover:brightness-105 active:scale-[0.98]"
              >
                <Play className="h-4 w-4" />
                <span>Conectar audífonos</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={toggleMute}
                className="inline-flex items-center gap-2 whitespace-nowrap rounded-full border border-[#252B36] bg-[#1A1F27] px-5 py-3 text-sm font-semibold text-[#F3F5F7] transition hover:border-[#3B4454]"
              >
                {muted ? (
                  <VolumeX className="h-4 w-4 text-[#FF4D2E]" />
                ) : (
                  <Volume2 className="h-4 w-4 text-[#C9F72D]" />
                )}
                <span>{muted ? "Activar sonido" : "Silenciar"}</span>
              </button>
            )}

            {sesion.estado === "activo" && (
              <button
                type="button"
                onClick={handleSimulateExit}
                className="inline-flex items-center gap-2 whitespace-nowrap rounded-full border border-[#FF4D2E]/45 bg-[#FF4D2E]/15 px-4 py-3 text-sm font-semibold text-[#FF8770] transition hover:bg-[#FF4D2E]/25"
              >
                <PhoneOff className="h-4 w-4" />
                <span>Simular salida a redes</span>
              </button>
            )}
          </div>
        </div>

        <div className="space-y-6 lg:col-span-5">
          <div className="surface-card space-y-4 p-6">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-[#F3F5F7]">Matriz de enfoque (24 bloques)</h2>
              <span className="font-mono text-xs tabular-nums text-[#C9F72D]">{litDots} / 24</span>
            </div>
            <p className="text-xs text-[#939CA8]">
              Cada bloque se ilumina cada 15 segundos continuos sin abandonar la pista.
            </p>
            <div className="grid grid-cols-6 gap-2">
              {Array.from({ length: 24 }).map((_, i) => (
                <div
                  key={i}
                  className={`h-7 rounded-md border transition-colors ${
                    i < litDots
                      ? sesion.estado === "bloqueado"
                        ? "border-[#FF4D2E] bg-[#FF4D2E]/30"
                        : "border-[#C9F72D] bg-[#C9F72D]"
                      : "border-[#252B36] bg-[#1A1F27]"
                  }`}
                />
              ))}
            </div>
          </div>

          <div className="surface-card space-y-3 p-6">
            <h2 className="text-base font-bold text-[#F3F5F7]">Datos de tu sesión</h2>
            <dl className="grid grid-cols-2 gap-y-2.5 text-sm">
              <dt className="text-[#939CA8]">Alias</dt>
              <dd className="text-right font-semibold text-[#F3F5F7]">{sesion.alias}</dd>
              <dt className="text-[#939CA8]">Evento</dt>
              <dd className="text-right font-mono text-[#F3F5F7]">{sesion.codigo_evento}</dd>
              <dt className="text-[#939CA8]">Canal</dt>
              <dd className="text-right font-semibold text-[#C9F72D]">{sesion.canal}</dd>
              <dt className="text-[#939CA8]">Folio</dt>
              <dd className="text-right font-mono text-[#F3F5F7]">{sesion.folio}</dd>
            </dl>
            <div className="border-t border-[#252B36] pt-3">
              <button
                type="button"
                onClick={handleFinish}
                className="flex w-full items-center justify-between rounded-full border border-[#252B36] bg-[#1A1F27] px-5 py-2.5 text-xs font-bold text-[#F3F5F7] transition hover:border-[#C9F72D]"
              >
                <span>Terminar sesión y ver mi folio</span>
                <LogOut className="h-4 w-4 text-[#C9F72D]" />
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export default function PistaPage() {
  return (
    <Suspense fallback={<p className="py-12 text-center text-sm text-[#939CA8]">Cargando pista...</p>}>
      <PistaContent />
    </Suspense>
  );
}
