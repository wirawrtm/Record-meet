import React, { useEffect, useRef, useState } from "react";
import {
  Mic,
  Monitor,
  Pause,
  Play,
  Square,
  AlertCircle,
  Loader2,
  Users,
  Sparkles,
  RotateCcw,
  Check,
  Lock,
  ExternalLink,
} from "lucide-react";
import type {
  AudioSourceMode,
  LiveUtterance,
  MeetingSession,
} from "../types/meeting";
import {
  MeetingAudioController,
  listAudioInputDevices,
  type AudioInputDeviceInfo,
} from "../utils/audioRecorder";
import {
  SPEAKER_PALETTE,
  clearActiveLiveDraft,
  formatDuration,
  loadActiveLiveDraft,
  saveActiveLiveDraft,
} from "../utils/meetingStorage";

interface RecorderPanelProps {
  onSessionCompleted: (session: MeetingSession) => void;
  onRecordingStateChange: (recording: boolean) => void;
}

type RecorderPhase = "idle" | "recording" | "paused" | "ready" | "processing";

export const RecorderPanel: React.FC<RecorderPanelProps> = ({
  onSessionCompleted,
  onRecordingStateChange,
}) => {
  const [sourceMode, setSourceMode] = useState<AudioSourceMode>("mic");
  const [phase, setPhase] = useState<RecorderPhase>("idle");
  const [speakerHint, setSpeakerHint] = useState<number | null>(null);
  const [manualSpeakerOverride, setManualSpeakerOverride] = useState<
    string | null
  >(null);
  const [audioDevices, setAudioDevices] = useState<AudioInputDeviceInfo[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>("");
  const [ambientMic, setAmbientMic] = useState(false);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [liveUtterances, setLiveUtterances] = useState<LiveUtterance[]>([]);
  const [savedDraft, setSavedDraft] = useState(() => loadActiveLiveDraft());
  const [interimText, setInterimText] = useState("");
  const [wsConnected, setWsConnected] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [processingStatus, setProcessingStatus] = useState(
    "Memisahkan pembicara dengan akurasi tinggi & menyusun ringkasan..."
  );

  const isInIframe =
    typeof window !== "undefined" && window.self !== window.top;
  const isMobile =
    typeof navigator !== "undefined" &&
    /Android|iPhone|iPad|iPod/i.test(navigator.userAgent || "");
  const supportsDisplayCapture =
    typeof navigator !== "undefined" &&
    Boolean(navigator.mediaDevices?.getDisplayMedia);

  const controllerRef = useRef<MeetingAudioController | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimeoutRef = useRef<number | null>(null);
  const visibilityReconnectRef = useRef<(() => void) | null>(null);
  const flushResolverRef = useRef<(() => void) | null>(null);
  const shouldKeepSocketOpenRef = useRef(false);
  const timerRef = useRef<number | null>(null);
  const liveUtterancesRef = useRef<LiveUtterance[]>([]);
  const elapsedRef = useRef(0);
  const interimRef = useRef("");
  const speakerHintRef = useRef<number | null>(null);
  const manualSpeakerRef = useRef<string | null>(null);
  const transcriptEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    liveUtterancesRef.current = liveUtterances;
    transcriptEndRef.current?.scrollIntoView({ behavior: "smooth" });
    if (liveUtterances.length > 0) {
      saveActiveLiveDraft({
        sourceMode,
        durationSeconds: elapsedRef.current,
        liveUtterances,
        updatedAt: new Date().toISOString(),
      });
    }
  }, [liveUtterances, interimText, sourceMode]);

  useEffect(() => {
    interimRef.current = interimText;
  }, [interimText]);

  useEffect(() => {
    speakerHintRef.current = speakerHint;
  }, [speakerHint]);

  useEffect(() => {
    manualSpeakerRef.current = manualSpeakerOverride;
  }, [manualSpeakerOverride]);

  useEffect(() => {
    onRecordingStateChange(phase === "recording" || phase === "paused");
  }, [phase, onRecordingStateChange]);

  useEffect(() => {
    const refreshDevices = async () => {
      const list = await listAudioInputDevices();
      setAudioDevices(list);
    };
    void refreshDevices();
    navigator.mediaDevices?.addEventListener?.("devicechange", refreshDevices);
    return () => {
      navigator.mediaDevices?.removeEventListener?.(
        "devicechange",
        refreshDevices
      );
    };
  }, []);

  useEffect(() => {
    return () => {
      shouldKeepSocketOpenRef.current = false;
      if (reconnectTimeoutRef.current) {
        window.clearTimeout(reconnectTimeoutRef.current);
      }
      if (visibilityReconnectRef.current) {
        document.removeEventListener(
          "visibilitychange",
          visibilityReconnectRef.current
        );
        visibilityReconnectRef.current = null;
      }
      if (timerRef.current) window.clearInterval(timerRef.current);
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
      if (controllerRef.current) {
        controllerRef.current.cleanup();
        controllerRef.current = null;
      }
    };
  }, []);

  const stopTimer = () => {
    if (timerRef.current) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
  };

  const openTranscriptionSocket = (): WebSocket => {
    const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
    const ws = new WebSocket(`${protocol}//${window.location.host}/ws/transcribe`);

    ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(event.data as string) as {
          type?: string;
          text?: string;
          message?: string;
        };
        if (msg.type === "ready") {
          setWsConnected(true);
        } else if (msg.type === "interim" && typeof msg.text === "string") {
          setInterimText(msg.text);
        } else if (msg.type === "final" && typeof msg.text === "string") {
          const cleanText = msg.text.trim();
          if (cleanText) {
            const stamp = formatDuration(elapsedRef.current);
            const snapshot = controllerRef.current?.consumeVocalTurnSnapshot(
              speakerHintRef.current
            ) ?? {
              speakerLabel: "Pembicara 1",
              vocalHint: "Profil Vokal #1",
            };
            const chosenSpeaker =
              manualSpeakerRef.current || snapshot.speakerLabel;

            const nextEntry: LiveUtterance = {
              id: `live_${Date.now()}_${liveUtterancesRef.current.length}`,
              timestamp: stamp,
              text: cleanText,
              speakerLabel: chosenSpeaker,
              vocalHint: snapshot.vocalHint,
            };
            liveUtterancesRef.current = [...liveUtterancesRef.current, nextEntry];
            setLiveUtterances(liveUtterancesRef.current);
          }
          setInterimText("");
          interimRef.current = "";
          if (flushResolverRef.current) {
            flushResolverRef.current();
            flushResolverRef.current = null;
          }
        } else if (msg.type === "closed") {
          setWsConnected(false);
          if (wsRef.current === ws && shouldKeepSocketOpenRef.current) {
            ws.close();
          }
        } else if (msg.type === "error" && msg.message) {
          setErrorMessage(msg.message);
        }
      } catch {
        // Ignore non-JSON frames
      }
    };

    ws.onclose = () => {
      if (wsRef.current !== ws) return;
      setWsConnected(false);
      // Automatically reconnect while recording if the socket drops during screen lock or session rotation
      if (shouldKeepSocketOpenRef.current) {
        if (reconnectTimeoutRef.current) {
          window.clearTimeout(reconnectTimeoutRef.current);
        }
        reconnectTimeoutRef.current = window.setTimeout(() => {
          if (shouldKeepSocketOpenRef.current) {
            wsRef.current = openTranscriptionSocket();
          }
        }, 800);
      }
    };

    ws.onerror = () => {
      if (wsRef.current === ws) {
        setWsConnected(false);
      }
    };

    return ws;
  };

  const handleStartLiveTranscription = async (
    overrideMode?: AudioSourceMode
  ) => {
    const activeMode = overrideMode ?? sourceMode;
    if (overrideMode) {
      setSourceMode(overrideMode);
    }

    clearActiveLiveDraft();
    setSavedDraft(null);
    setErrorMessage(null);
    setLiveUtterances([]);
    liveUtterancesRef.current = [];
    setInterimText("");
    interimRef.current = "";
    setElapsedSeconds(0);
    elapsedRef.current = 0;

    if (visibilityReconnectRef.current) {
      document.removeEventListener(
        "visibilitychange",
        visibilityReconnectRef.current
      );
      visibilityReconnectRef.current = null;
    }

    const controller = new MeetingAudioController();
    controllerRef.current = controller;

    try {
      await controller.start(
        activeMode,
        (pcmBase64) => {
          const activeWs = wsRef.current;
          if (activeWs && activeWs.readyState === WebSocket.OPEN) {
            activeWs.send(JSON.stringify({ type: "audio", audio: pcmBase64 }));
          }
        },
        () => {
          void handleStopLiveTranscription();
        },
        selectedDeviceId || undefined,
        ambientMic
      );

      void listAudioInputDevices().then(setAudioDevices);

      shouldKeepSocketOpenRef.current = true;
      const ws = openTranscriptionSocket();
      wsRef.current = ws;

      // Also reconnect immediately if screen unlocks and socket had closed
      const handleVisibilityReconnect = () => {
        if (!shouldKeepSocketOpenRef.current) return;
        const current = wsRef.current;
        if (
          !current ||
          current.readyState === WebSocket.CLOSED ||
          current.readyState === WebSocket.CLOSING
        ) {
          wsRef.current = openTranscriptionSocket();
        } else if (
          document.visibilityState === "visible" &&
          current.readyState === WebSocket.OPEN
        ) {
          try {
            current.send(JSON.stringify({ type: "ping" }));
          } catch {
            wsRef.current = openTranscriptionSocket();
          }
        }
      };
      visibilityReconnectRef.current = handleVisibilityReconnect;
      document.addEventListener("visibilitychange", handleVisibilityReconnect);

      setPhase("recording");
      timerRef.current = window.setInterval(() => {
        if (controllerRef.current) {
          const sec = controllerRef.current.getElapsedSeconds();
          elapsedRef.current = sec;
          setElapsedSeconds(sec);
        }
      }, 250);
    } catch (err) {
      shouldKeepSocketOpenRef.current = false;
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
      controller.cleanup();
      controllerRef.current = null;
      const message =
        err instanceof Error
          ? err.message
          : "Gagal mengakses mikrofon atau audio tab.";
      setErrorMessage(message);
      setPhase("idle");
    }
  };

  const handlePauseResume = () => {
    if (!controllerRef.current) return;
    if (phase === "recording") {
      controllerRef.current.pause();
      setPhase("paused");
    } else if (phase === "paused") {
      controllerRef.current.resume();
      setPhase("recording");
    }
  };

  const handleStopLiveTranscription = async () => {
    shouldKeepSocketOpenRef.current = false;
    if (reconnectTimeoutRef.current) {
      window.clearTimeout(reconnectTimeoutRef.current);
      reconnectTimeoutRef.current = null;
    }
    if (visibilityReconnectRef.current) {
      document.removeEventListener(
        "visibilitychange",
        visibilityReconnectRef.current
      );
      visibilityReconnectRef.current = null;
    }
    stopTimer();

    const tailSnapshot = controllerRef.current?.consumeVocalTurnSnapshot(
      speakerHintRef.current
    );

    if (controllerRef.current) {
      const result = await controllerRef.current.stop();
      controllerRef.current = null;
      setElapsedSeconds(result.durationSeconds);
      elapsedRef.current = result.durationSeconds;
    }

    // Flush any pending buffered speech from Gemini Live before closing the socket
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      try {
        await new Promise<void>((resolve) => {
          let settled = false;
          const done = () => {
            if (settled) return;
            settled = true;
            flushResolverRef.current = null;
            resolve();
          };
          flushResolverRef.current = done;
          wsRef.current?.send(JSON.stringify({ type: "flush" }));
          window.setTimeout(done, interimRef.current.trim() ? 1500 : 750);
        });
      } catch {
        flushResolverRef.current = null;
      }
    }

    if (wsRef.current) {
      const socketToClose = wsRef.current;
      wsRef.current = null;
      socketToClose.close();
    }

    const capturedLive = [...liveUtterancesRef.current];
    if (interimRef.current.trim()) {
      capturedLive.push({
        id: `live_tail_${Date.now()}`,
        timestamp: formatDuration(elapsedRef.current),
        text: interimRef.current.trim(),
        speakerLabel:
          manualSpeakerRef.current ||
          tailSnapshot?.speakerLabel ||
          "Pembicara 1",
        vocalHint: tailSnapshot?.vocalHint,
      });
    }
    setLiveUtterances(capturedLive);
    setInterimText("");

    if (capturedLive.length === 0) {
      setPhase("idle");
      setErrorMessage(
        "Belum ada suara percakapan yang terdeteksi selama sesi berlangsung. Pastikan mikrofon aktif dan berbicara dengan jelas."
      );
      return;
    }

    setPhase("ready");
  };

  const handleProcessTranscriptManual = async () => {
    if (liveUtterances.length === 0) {
      setErrorMessage(
        "Belum ada teks transkrip yang tertangkap. Pastikan ada suara percakapan saat sesi berlangsung."
      );
      return;
    }

    setPhase("processing");
    setErrorMessage(null);
    setProcessingStatus(
      "Memisahkan antar pembicara & menyusun ringkasan poin-poin penting..."
    );

    try {
      const liveTranscriptText = liveUtterances
        .map((u) => {
          const hint = u.vocalHint ? ` (${u.vocalHint})` : "";
          return `[${u.timestamp}] ${u.speakerLabel || "Pembicara 1"}${hint}: ${u.text}`;
        })
        .join("\n");

      const response = await fetch("/api/meetings/finalize", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          liveTranscript: liveTranscriptText,
          durationSeconds: elapsedSeconds,
          speakerCountHint: speakerHint,
        }),
      });

      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error || "Gagal memproses transkrip rapat.");
      }

      const session: MeetingSession = {
        id: `meet_${Date.now()}`,
        title: data.title || "Transkrip Rapat",
        createdAt: new Date().toISOString(),
        durationSeconds: elapsedSeconds,
        language: data.language || "Indonesia",
        sourceMode,
        speakers: data.speakers || [],
        segments: data.segments || [],
        liveUtterances,
        summary: data.summary || null,
        status: "completed",
      };

      clearActiveLiveDraft();
      setPhase("idle");
      setLiveUtterances([]);
      setInterimText("");
      setElapsedSeconds(0);
      onSessionCompleted(session);
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : "Terjadi kesalahan saat memproses transkrip.";
      setErrorMessage(msg);
      setPhase("ready");
    }
  };

  const handleSaveTranscriptDirectly = () => {
    if (liveUtterances.length === 0) return;

    const speakerMap = new Map<
      string,
      { id: string; name: string; colorIndex: number }
    >();
    const segments = liveUtterances.map((u, idx) => {
      const label = u.speakerLabel || "Pembicara 1";
      if (!speakerMap.has(label)) {
        const sIdx = speakerMap.size;
        speakerMap.set(label, {
          id: `speaker_${sIdx + 1}`,
          name: label,
          colorIndex: sIdx % 6,
        });
      }
      const sp = speakerMap.get(label)!;
      return {
        id: `seg_${Date.now()}_${idx}`,
        speakerId: sp.id,
        speakerName: sp.name,
        timestamp: u.timestamp,
        text: u.text,
      };
    });

    const session: MeetingSession = {
      id: `meet_${Date.now()}`,
      title: `Transkrip Rapat ${new Date().toLocaleDateString("id-ID")}`,
      createdAt: new Date().toISOString(),
      durationSeconds: elapsedSeconds,
      language: "Indonesia",
      sourceMode,
      speakers: Array.from(speakerMap.values()),
      segments,
      liveUtterances,
      summary: null,
      status: "live_only",
    };

    clearActiveLiveDraft();
    setErrorMessage(null);
    setLiveUtterances([]);
    setInterimText("");
    setElapsedSeconds(0);
    setPhase("idle");
    onSessionCompleted(session);
  };

  const handleReset = () => {
    clearActiveLiveDraft();
    setErrorMessage(null);
    setLiveUtterances([]);
    setInterimText("");
    setElapsedSeconds(0);
    setPhase("idle");
  };

  const handleChangeUtteranceSpeaker = (
    utteranceId: string,
    nextSpeaker: string
  ) => {
    setLiveUtterances((prev) =>
      prev.map((u) =>
        u.id === utteranceId ? { ...u, speakerLabel: nextSpeaker } : u
      )
    );
  };

  return (
    <div className="max-w-4xl mx-auto w-full px-4 sm:px-8 py-8 space-y-6">
      <div className="space-y-2">
        <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
          Transkrip Rapat Real-Time (Tanpa Simpan Audio)
        </h1>
        <p className="text-sm sm:text-base text-slate-600 max-w-2xl">
          Suara langsung diubah menjadi teks transkrip secara real-time tanpa menyimpan file rekaman suara, dan tetap berjalan walaupun layar mati atau terkunci.
        </p>
      </div>

      {errorMessage && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <AlertCircle className="w-5 h-5 text-rose-700 shrink-0 mt-0.5" />
            <div className="text-sm text-rose-900">
              <p className="font-semibold">Perhatian</p>
              <p className="mt-0.5 text-rose-800">{errorMessage}</p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0 flex-wrap">
            {phase === "idle" &&
              sourceMode === "tab_and_mic" &&
              isInIframe &&
              (errorMessage.toLowerCase().includes("iframe") ||
                errorMessage.toLowerCase().includes("tab") ||
                errorMessage.toLowerCase().includes("whatsapp")) && (
                <a
                  href={window.location.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-rose-300 bg-white text-xs font-medium text-rose-900 hover:bg-rose-100 whitespace-nowrap shrink-0"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>Buka di Tab Penuh</span>
                </a>
              )}
            {phase === "idle" &&
              sourceMode === "tab_and_mic" &&
              (errorMessage.toLowerCase().includes("tab") ||
                errorMessage.toLowerCase().includes("whatsapp") ||
                errorMessage.toLowerCase().includes("aplikasi")) && (
                <button
                  type="button"
                  onClick={() => void handleStartLiveTranscription("mic")}
                  className="px-3.5 py-2 rounded-lg bg-slate-900 text-xs font-medium text-white hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Gunakan Mikrofon
                </button>
              )}
            {liveUtterances.length > 0 &&
              (phase === "idle" || phase === "ready") && (
                <button
                  type="button"
                  onClick={handleSaveTranscriptDirectly}
                  className="px-3.5 py-2 rounded-lg bg-white border border-rose-300 text-xs font-medium text-rose-800 hover:bg-rose-100 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Simpan Transkrip Langsung
                </button>
              )}
            <button
              type="button"
              onClick={() => setErrorMessage(null)}
              className="px-3 py-1.5 rounded-lg text-xs font-medium text-rose-700 hover:bg-rose-100 cursor-pointer"
            >
              Tutup
            </button>
          </div>
        </div>
      )}

      {savedDraft && phase === "idle" && (
        <div className="rounded-xl border border-slate-200 bg-white p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="text-sm text-slate-700">
            <p className="font-semibold text-slate-900">
              Draf transkrip sebelumnya ditemukan ({savedDraft.liveUtterances.length} baris)
            </p>
            <p className="text-xs text-slate-500 mt-0.5">
              Anda dapat melanjutkan pemrosesan draf tersebut atau memulai sesi baru.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                setSourceMode(savedDraft.sourceMode);
                setElapsedSeconds(savedDraft.durationSeconds);
                elapsedRef.current = savedDraft.durationSeconds;
                setLiveUtterances(savedDraft.liveUtterances);
                setSavedDraft(null);
                setPhase("ready");
              }}
              className="px-3.5 py-2 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 whitespace-nowrap cursor-pointer"
            >
              Buka Draf Transkrip
            </button>
            <button
              type="button"
              onClick={() => {
                clearActiveLiveDraft();
                setSavedDraft(null);
              }}
              className="px-3 py-2 rounded-lg border border-slate-200 text-xs font-medium text-slate-600 hover:bg-slate-50 whitespace-nowrap cursor-pointer"
            >
              Hapus Draf
            </button>
          </div>
        </div>
      )}

      <div className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-6">
        {phase === "idle" && (
          <>
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b border-slate-100">
              <div className="space-y-1">
                <span className="text-xs font-semibold text-slate-500">
                  Sumber Suara Transkripsi
                </span>
                <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg">
                  <button
                    type="button"
                    onClick={() => setSourceMode("mic")}
                    className={`flex items-center gap-2 px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      sourceMode === "mic"
                        ? "bg-white text-slate-900 shadow-xs"
                        : "text-slate-600 hover:text-slate-900"
                    }`}
                  >
                    <Mic className="w-3.5 h-3.5" />
                    <span>Mikrofon</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setSourceMode("tab_and_mic")}
                    className={`flex items-center gap-2 px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      sourceMode === "tab_and_mic"
                        ? "bg-white text-slate-900 shadow-xs"
                        : "text-slate-600 hover:text-slate-900"
                    }`}
                  >
                    <Monitor className="w-3.5 h-3.5" />
                    <span>WhatsApp / Aplikasi + Mic</span>
                  </button>
                </div>
              </div>

              <div className="space-y-1">
                <span className="text-xs font-semibold text-slate-500 flex items-center gap-1.5">
                  <Users className="w-3.5 h-3.5" />
                  <span>Perkiraan Jumlah Pembicara</span>
                </span>
                <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                  {[
                    { label: "Otomatis", value: null },
                    { label: "2", value: 2 },
                    { label: "3", value: 3 },
                    { label: "4+", value: 4 },
                  ].map((opt) => (
                    <button
                      key={opt.label}
                      type="button"
                      onClick={() => setSpeakerHint(opt.value)}
                      className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        speakerHint === opt.value
                          ? "bg-white text-slate-900 shadow-xs"
                          : "text-slate-600 hover:text-slate-900"
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {audioDevices.length > 1 && (
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-4 border-b border-slate-100">
                <label
                  htmlFor="audio-input-select"
                  className="text-xs font-medium text-slate-600"
                >
                  Perangkat Input Audio (Mikrofon / Stereo Mix / Virtual Audio)
                </label>
                <select
                  id="audio-input-select"
                  value={selectedDeviceId}
                  onChange={(e) => setSelectedDeviceId(e.target.value)}
                  className="text-xs bg-white border border-slate-200 rounded-lg px-3 py-1.5 text-slate-800 max-w-xs focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                >
                  <option value="">Bawaan Sistem (Default)</option>
                  {audioDevices.map((dev) => (
                    <option key={dev.deviceId} value={dev.deviceId}>
                      {dev.label}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {sourceMode === "mic" && (
              <div className="flex items-start sm:items-center justify-between gap-3 pb-4 border-b border-slate-100">
                <label
                  htmlFor="ambient-mic-toggle"
                  className="text-xs text-slate-600 leading-relaxed cursor-pointer"
                >
                  <span className="font-medium text-slate-800 block sm:inline">
                    Mode Ruangan / Speakerphone
                  </span>
                  <span className="hidden sm:inline"> · </span>
                  <span className="text-slate-500">
                    Matikan peredam gema agar suara rapat di ruangan atau speaker perangkat lain tetap tertangkap jelas di HP
                  </span>
                </label>
                <input
                  id="ambient-mic-toggle"
                  type="checkbox"
                  checked={ambientMic}
                  onChange={(e) => setAmbientMic(e.target.checked)}
                  className="mt-0.5 sm:mt-0 h-4 w-4 rounded border-slate-300 text-slate-900 focus:ring-slate-900 shrink-0 cursor-pointer"
                />
              </div>
            )}

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="space-y-1">
                <p className="text-sm font-medium text-slate-900">
                  {sourceMode === "mic"
                    ? "Transkripsikan pembicaraan langsung dari mikrofon atau perangkat input audio ke teks."
                    : "Transkripsikan suara panggilan WhatsApp (Desktop/Web), Zoom, Discord, Telegram, atau aplikasi lain beserta mikrofon Anda."}
                </p>
                <p className="text-xs text-slate-500">
                  {sourceMode === "tab_and_mic" ? (
                    isMobile || !supportsDisplayCapture ? (
                      "Browser HP (Android/iOS) memblokir akses web ke audio panggilan WhatsApp demi keamanan OS. Untuk merekam percakapan WhatsApp, buka aplikasi ini di Chrome/Edge PC/Laptop bersama WhatsApp Desktop atau WhatsApp Web."
                    ) : (
                      <>
                        Pilih <strong>&quot;Seluruh Layar&quot;</strong> + centang{" "}
                        <strong>&quot;Bagikan audio sistem&quot;</strong> untuk WhatsApp Desktop/aplikasi PC, atau pilih Tab untuk WhatsApp Web / rapat browser.
                        {isInIframe && (
                          <>
                            {" "}
                            <a
                              href={window.location.href}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-blue-700 hover:underline font-medium"
                            >
                              Buka di tab penuh
                            </a>{" "}
                            jika akses layar dibatasi iframe.
                          </>
                        )}
                      </>
                    )
                  ) : (
                    "Dilengkapi Screen Wake Lock & Background Audio Keep-Alive agar transkripsi tetap berjalan saat layar mati atau terkunci."
                  )}
                </p>
              </div>

              <button
                type="button"
                onClick={() => void handleStartLiveTranscription()}
                className="w-full sm:w-auto flex items-center justify-center gap-2 px-5 py-3 sm:py-2.5 rounded-lg bg-slate-900 text-white text-sm font-medium hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Mic className="w-4 h-4" />
                <span>Mulai Transkrip Live</span>
              </button>
            </div>
          </>
        )}

        {(phase === "recording" || phase === "paused") && (
          <div className="space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-center gap-2 flex-wrap">
                <div className="flex items-center gap-1.5">
                  {phase === "recording" ? (
                    <span
                      className="w-1.5 h-1.5 rounded-full bg-slate-400"
                      aria-hidden="true"
                    />
                  ) : (
                    <span
                      className="w-1.5 h-1.5 rounded-full bg-slate-300"
                      aria-hidden="true"
                    />
                  )}
                  <span className="text-[11px] font-normal text-slate-400">
                    {phase === "recording" ? "Aktif" : "Dijeda"}
                  </span>
                </div>

                <span className="text-[11px] text-slate-300" aria-hidden="true">
                  ·
                </span>

                <span className="font-mono text-[11px] font-normal text-slate-400 tabular-nums">
                  {formatDuration(elapsedSeconds)}
                </span>

                <span
                  className="text-[11px] text-slate-300 hidden sm:inline"
                  aria-hidden="true"
                >
                  ·
                </span>

                <span className="inline-flex items-center gap-1 text-[11px] text-slate-400">
                  <Lock className="w-3 h-3 text-slate-400 shrink-0" />
                  <span>Tetap aktif saat layar terkunci</span>
                </span>
              </div>

              <div className="flex items-center gap-2.5 shrink-0 w-full sm:w-auto">
                <button
                  type="button"
                  onClick={handlePauseResume}
                  className="flex-1 sm:flex-initial flex items-center justify-center gap-2 px-4 py-2.5 sm:py-2 rounded-lg border border-slate-300 bg-white text-slate-700 text-sm font-medium hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {phase === "recording" ? (
                    <>
                      <Pause className="w-4 h-4" />
                      <span>Jeda</span>
                    </>
                  ) : (
                    <>
                      <Play className="w-4 h-4" />
                      <span>Lanjutkan</span>
                    </>
                  )}
                </button>

                <button
                  type="button"
                  onClick={handleStopLiveTranscription}
                  className="flex-1 sm:flex-initial flex items-center justify-center gap-2 px-4 py-2.5 sm:py-2 rounded-lg bg-slate-900 text-white text-sm font-medium hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Square className="w-3.5 h-3.5 fill-current" />
                  <span>Selesai Transkrip</span>
                </button>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-xs text-slate-500">
                  Deteksi Pembicara Aktif:
                </span>
                {[
                  { label: "Otomatis (Suara)", value: null },
                  { label: "Pembicara 1", value: "Pembicara 1" },
                  { label: "Pembicara 2", value: "Pembicara 2" },
                  { label: "Pembicara 3", value: "Pembicara 3" },
                  { label: "Pembicara 4", value: "Pembicara 4" },
                ].map((sp) => (
                  <button
                    key={sp.label}
                    type="button"
                    onClick={() => setManualSpeakerOverride(sp.value)}
                    className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      manualSpeakerOverride === sp.value
                        ? "bg-slate-900 text-white"
                        : "bg-slate-100 text-slate-600 hover:text-slate-900"
                    }`}
                  >
                    {sp.label}
                  </button>
                ))}
              </div>

              <span className="text-xs text-slate-400">
                {wsConnected
                  ? "Terhubung · Auto-simpan transkrip aktif"
                  : "Menyambung ulang aliran transkrip..."}
              </span>
            </div>
          </div>
        )}

        {phase === "ready" && (
          <div className="space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-100">
              <div className="space-y-1">
                <p className="text-base font-semibold text-slate-900">
                  Transkrip Selesai &amp; Siap Diproses
                </p>
                <div className="flex items-center gap-2 text-xs text-slate-500 tabular-nums">
                  <span>
                    Durasi{" "}
                    <span className="font-mono">
                      {formatDuration(elapsedSeconds)}
                    </span>
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>{liveUtterances.length} baris percakapan</span>
                  <span aria-hidden="true">·</span>
                  <span>Tanpa file rekaman suara</span>
                </div>
              </div>

              <div className="space-y-1">
                <span className="text-xs font-semibold text-slate-500 flex items-center gap-1.5">
                  <Users className="w-3.5 h-3.5" />
                  <span>Perkiraan Jumlah Pembicara</span>
                </span>
                <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                  {[
                    { label: "Otomatis", value: null },
                    { label: "2", value: 2 },
                    { label: "3", value: 3 },
                    { label: "4+", value: 4 },
                  ].map((opt) => (
                    <button
                      key={opt.label}
                      type="button"
                      onClick={() => setSpeakerHint(opt.value)}
                      className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        speakerHint === opt.value
                          ? "bg-white text-slate-900 shadow-xs"
                          : "text-slate-600 hover:text-slate-900"
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center justify-between gap-3">
              <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-2.5 w-full sm:w-auto">
                <button
                  type="button"
                  onClick={handleProcessTranscriptManual}
                  disabled={liveUtterances.length === 0}
                  className="w-full sm:w-auto flex items-center justify-center gap-2 px-5 py-3 sm:py-2.5 rounded-lg bg-slate-900 text-white text-sm font-medium hover:bg-slate-800 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Sparkles className="w-4 h-4" />
                  <span>Proses Transkrip &amp; Pemisahan Pembicara</span>
                </button>

                {liveUtterances.length > 0 && (
                  <button
                    type="button"
                    onClick={handleSaveTranscriptDirectly}
                    className="w-full sm:w-auto flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-lg border border-slate-300 bg-white text-slate-700 text-sm font-medium hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Check className="w-4 h-4" />
                    <span>Simpan Transkrip Langsung</span>
                  </button>
                )}
              </div>

              <button
                type="button"
                onClick={handleReset}
                className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-slate-600 text-xs font-medium hover:bg-slate-100 hover:text-slate-900 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Mulai Sesi Baru</span>
              </button>
            </div>
          </div>
        )}

        {phase === "processing" && (
          <div className="py-10 flex flex-col items-center text-center space-y-3">
            <Loader2 className="w-7 h-7 text-blue-700 animate-spin" />
            <div className="space-y-1">
              <p className="text-base font-semibold text-slate-900">
                Memproses Transkrip &amp; Pemisahan Pembicara
              </p>
              <p className="text-sm text-slate-600">{processingStatus}</p>
            </div>
          </div>
        )}
      </div>

      {(phase === "recording" || phase === "paused" || phase === "ready") && (
        <div className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 pb-3">
            <h2 className="text-sm font-semibold text-slate-900">
              Hasil Transkrip Teks Real-Time
            </h2>
            <span className="text-xs text-slate-500">
              {phase === "ready"
                ? "Anda dapat mengubah label pembicara per baris atau klik tombol Proses di atas"
                : "Label pembicara terdeteksi otomatis dari frekuensi suara & kanal audio"}
            </span>
          </div>

          <div className="min-h-[220px] max-h-[440px] overflow-y-auto space-y-3 pr-1">
            {liveUtterances.length === 0 && !interimText ? (
              <p className="text-sm text-slate-400 py-12 text-center">
                {phase === "ready"
                  ? "Tidak ada teks percakapan yang tertangkap pada sesi ini."
                  : "Mulai berbicara... Teks transkrip akan langsung muncul di sini."}
              </p>
            ) : (
              <>
                {liveUtterances.map((item) => {
                  const spMatch = (item.speakerLabel || "Pembicara 1").match(
                    /(\d+)/
                  );
                  const spIdx = spMatch
                    ? Math.max(0, parseInt(spMatch[1], 10) - 1)
                    : 0;
                  const palette =
                    SPEAKER_PALETTE[spIdx % SPEAKER_PALETTE.length];

                  return (
                    <div
                      key={item.id}
                      className="flex items-baseline gap-3 py-1 border-b border-slate-50 last:border-b-0"
                    >
                      <span className="font-mono text-xs text-slate-400 tabular-nums shrink-0">
                        {item.timestamp}
                      </span>

                      <select
                        value={item.speakerLabel || "Pembicara 1"}
                        onChange={(e) =>
                          handleChangeUtteranceSpeaker(item.id, e.target.value)
                        }
                        aria-label="Pilih pembicara"
                        className={`text-xs font-semibold bg-transparent border-0 pr-1 focus:outline-none cursor-pointer shrink-0 ${palette.nameText}`}
                      >
                        <option value="Pembicara 1">Pembicara 1</option>
                        <option value="Pembicara 2">Pembicara 2</option>
                        <option value="Pembicara 3">Pembicara 3</option>
                        <option value="Pembicara 4">Pembicara 4</option>
                      </select>

                      <p className="text-sm sm:text-[15px] leading-relaxed text-slate-900">
                        {item.text}
                      </p>
                    </div>
                  );
                })}
                {interimText && phase !== "ready" && (
                  <div className="flex items-baseline gap-3 py-1">
                    <span className="font-mono text-xs text-slate-400 tabular-nums shrink-0">
                      {formatDuration(elapsedSeconds)}
                    </span>
                    <span className="text-xs font-medium text-slate-400 shrink-0">
                      {manualSpeakerOverride || "Mendengarkan..."}
                    </span>
                    <p className="text-sm sm:text-[15px] leading-relaxed text-slate-500 italic">
                      {interimText}
                    </p>
                  </div>
                )}
                <div ref={transcriptEndRef} />
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
