import { useCallback, useEffect, useRef, useState } from "react";
import { AlertTriangle, Check, Copy, Menu, Mic, RefreshCw, X } from "lucide-react";
import type { MeetingSession } from "./types/meeting";
import { copyToClipboard, loadSessions, saveSessions } from "./utils/meetingStorage";
import { testConnection } from "./lib/firebase";
import {
  deleteMeetingFromFirestore,
  loadMeetingsFromFirestore,
  parseFirestoreErrorMessage,
  saveMeetingToFirestore,
  subscribeMeetings,
} from "./utils/firestoreMeetings";
import { Sidebar } from "./components/Sidebar";
import { RecorderPanel } from "./components/RecorderPanel";
import { TranscriptWorkspace } from "./components/TranscriptWorkspace";
import { OfflineIndicator, PWAInstallButton } from "./components/PWAInstallButton";

const RECOMMENDED_FIRESTORE_RULES = `rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    match /meetings/{meetingId} {
      allow read, write: if true;
    }
  }
}`;

export default function App() {
  const [sessions, setSessions] = useState<MeetingSession[]>(() =>
    loadSessions()
  );
  const [activeSessionId, setActiveSessionId] = useState<string | null>(() => {
    const existing = loadSessions();
    return existing.length > 0 ? existing[0].id : null;
  });
  const [isRecording, setIsRecording] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [firebaseNotice, setFirebaseNotice] = useState<{
    message: string;
    isPermissionDenied: boolean;
  } | null>(null);
  const [rulesCopied, setRulesCopied] = useState(false);
  const [isRetryingSync, setIsRetryingSync] = useState(false);
  const unsubscribeRef = useRef<(() => void) | null>(null);
  const isMountedRef = useRef(true);
  const attemptIdRef = useRef(0);

  useEffect(() => {
    saveSessions(sessions);
  }, [sessions]);

  const reportFirestoreError = useCallback((error: unknown) => {
    const { isPermissionDenied, isOfflineOrUnavailable, rawMessage } =
      parseFirestoreErrorMessage(error);
    if (isPermissionDenied) {
      setFirebaseNotice({
        isPermissionDenied: true,
        message:
          "Firestore di proyek databasev1-ce8da menolak akses (permission-denied). Salin aturan Firestore untuk koleksi 'meetings' lalu tempel di Firebase Console > Firestore Database > Rules. Sementara itu, data tetap tersimpan di browser.",
      });
      return;
    }
    if (isOfflineOrUnavailable) {
      setFirebaseNotice({
        isPermissionDenied: false,
        message:
          "Koneksi ke Firebase Firestore sedang offline atau database belum dibuat di proyek databasev1-ce8da. Data tetap tersimpan sementara di browser.",
      });
      return;
    }
    setFirebaseNotice({
      isPermissionDenied: false,
      message: `Sinkronisasi Firebase terkendala (${rawMessage}). Data tetap tersimpan sementara di browser.`,
    });
  }, []);

  const connectFirestore = useCallback(async () => {
    const attemptId = ++attemptIdRef.current;
    if (unsubscribeRef.current) {
      unsubscribeRef.current();
      unsubscribeRef.current = null;
    }

    setIsRetryingSync(true);
    try {
      const conn = await testConnection();
      if (!isMountedRef.current || attemptId !== attemptIdRef.current) return;
      if (conn.offline) {
        setFirebaseNotice({
          isPermissionDenied: false,
          message:
            "Koneksi ke Firebase Firestore sedang offline. Data tetap tersimpan sementara di browser.",
        });
      }

      const remoteInitial = await loadMeetingsFromFirestore();
      if (!isMountedRef.current || attemptId !== attemptIdRef.current) return;

      const localCached = loadSessions();
      const remoteIds = new Set(remoteInitial.map((item) => item.id));
      const localOnly = localCached.filter((item) => !remoteIds.has(item.id));

      if (localOnly.length > 0) {
        await Promise.all(
          localOnly.map((item) => saveMeetingToFirestore(item))
        );
      }

      if (!isMountedRef.current || attemptId !== attemptIdRef.current) return;
      setFirebaseNotice(null);

      unsubscribeRef.current = subscribeMeetings(
        (remoteSessions) => {
          if (!isMountedRef.current || attemptId !== attemptIdRef.current) return;
          setSessions(remoteSessions);
          setFirebaseNotice(null);
        },
        (err) => {
          if (!isMountedRef.current || attemptId !== attemptIdRef.current) return;
          reportFirestoreError(err);
        }
      );
    } catch (error) {
      if (!isMountedRef.current || attemptId !== attemptIdRef.current) return;
      reportFirestoreError(error);
    } finally {
      if (isMountedRef.current && attemptId === attemptIdRef.current) {
        setIsRetryingSync(false);
      }
    }
  }, [reportFirestoreError]);

  useEffect(() => {
    isMountedRef.current = true;
    void connectFirestore();
    return () => {
      isMountedRef.current = false;
      attemptIdRef.current += 1;
      if (unsubscribeRef.current) {
        unsubscribeRef.current();
        unsubscribeRef.current = null;
      }
    };
  }, [connectFirestore]);

  const handleCopyRules = useCallback(async () => {
    const ok = await copyToClipboard(RECOMMENDED_FIRESTORE_RULES);
    if (ok) {
      setRulesCopied(true);
      setTimeout(() => setRulesCopied(false), 2000);
    }
  }, []);

  const activeSession =
    sessions.find((s) => s.id === activeSessionId) ?? null;

  const handleSessionCompleted = useCallback(
    (newSession: MeetingSession) => {
      setSessions((prev) => [newSession, ...prev]);
      setActiveSessionId(newSession.id);
      void saveMeetingToFirestore(newSession).catch((error) => {
        reportFirestoreError(error);
      });
    },
    [reportFirestoreError]
  );

  const handleUpdateSession = useCallback(
    (updated: MeetingSession) => {
      setSessions((prev) =>
        prev.map((s) => (s.id === updated.id ? updated : s))
      );
      void saveMeetingToFirestore(updated).catch((error) => {
        reportFirestoreError(error);
      });
    },
    [reportFirestoreError]
  );

  const handleDeleteSession = useCallback(
    (id: string) => {
      setSessions((prev) => {
        const remaining = prev.filter((s) => s.id !== id);
        if (activeSessionId === id) {
          setActiveSessionId(remaining.length > 0 ? remaining[0].id : null);
        }
        return remaining;
      });
      void deleteMeetingFromFirestore(id).catch((error) => {
        reportFirestoreError(error);
      });
    },
    [activeSessionId, reportFirestoreError]
  );

  const handleNewMeeting = useCallback(() => {
    if (!isRecording) {
      setActiveSessionId(null);
    }
  }, [isRecording]);

  return (
    <div className="h-dvh w-full overflow-hidden flex flex-col bg-slate-50 text-slate-900">
      <header className="h-14 shrink-0 bg-white border-b border-slate-200 px-3 sm:px-6 flex items-center justify-between gap-3 sm:gap-6">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={() => setMobileMenuOpen(true)}
            aria-label="Buka daftar riwayat rapat"
            className="lg:hidden p-2 -ml-2 rounded-lg text-slate-600 hover:bg-slate-100 cursor-pointer"
          >
            <Menu className="w-5 h-5" />
          </button>

          <button
            type="button"
            onClick={handleNewMeeting}
            disabled={isRecording}
            className="text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0 cursor-pointer disabled:cursor-not-allowed"
          >
            NotulaSuara
          </button>
        </div>

        <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-500">
          <button
            type="button"
            onClick={handleNewMeeting}
            disabled={isRecording}
            className={`transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:cursor-not-allowed ${
              !activeSession
                ? "text-slate-900 font-semibold"
                : "hover:text-slate-900"
            }`}
          >
            Transkrip Live
          </button>
          {sessions.length > 0 && (
            <button
              type="button"
              onClick={() => {
                if (!isRecording && !activeSession && sessions[0]) {
                  setActiveSessionId(sessions[0].id);
                }
              }}
              disabled={isRecording}
              className={`transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:cursor-not-allowed ${
                activeSession
                  ? "text-slate-900 font-semibold"
                  : "hover:text-slate-900"
              }`}
            >
              Transkrip Tersimpan
            </button>
          )}
        </nav>

        <div className="flex items-center gap-2 sm:gap-3 shrink-0">
          {!isRecording && <PWAInstallButton />}
          {activeSession ? (
            <button
              type="button"
              onClick={handleNewMeeting}
              disabled={isRecording}
              className="flex items-center gap-2 px-3 sm:px-4 py-2 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
            >
              <Mic className="w-3.5 h-3.5" />
              <span className="hidden xs:inline sm:inline">Transkrip Baru</span>
            </button>
          ) : (
            <span className="text-xs text-slate-500 whitespace-nowrap shrink-0 hidden sm:inline">
              {isRecording ? "Transkrip Berlangsung" : "Siap Transkrip"}
            </span>
          )}
        </div>
      </header>

      <div className="flex-1 min-h-0 flex overflow-hidden">
        <Sidebar
          sessions={sessions}
          activeSessionId={activeSessionId}
          isRecording={isRecording}
          onSelectSession={(id) => setActiveSessionId(id)}
          onNewMeeting={handleNewMeeting}
          onDeleteSession={handleDeleteSession}
          isOpenMobile={mobileMenuOpen}
          onCloseMobile={() => setMobileMenuOpen(false)}
        />

        <main className="flex-1 min-w-0 overflow-y-auto pb-[env(safe-area-inset-bottom)]">
          {firebaseNotice && (
            <div className="mx-4 sm:mx-6 mt-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900 flex flex-col gap-2.5">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-2.5 min-w-0">
                  <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                  <p className="leading-relaxed">{firebaseNotice.message}</p>
                </div>
                <button
                  type="button"
                  onClick={() => setFirebaseNotice(null)}
                  aria-label="Tutup pemberitahuan"
                  className="p-1 rounded-md text-amber-700 hover:bg-amber-100 shrink-0 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="flex flex-wrap items-center gap-2 pl-6">
                {firebaseNotice.isPermissionDenied && (
                  <button
                    type="button"
                    onClick={() => void handleCopyRules()}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-amber-300 bg-white text-amber-900 font-medium hover:bg-amber-100/60 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    {rulesCopied ? (
                      <Check className="w-3.5 h-3.5 text-emerald-700" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                    <span>
                      {rulesCopied
                        ? "Rules Tersalin"
                        : "Salin Aturan Firestore"}
                    </span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void connectFirestore()}
                  disabled={isRetryingSync}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-amber-900 text-white font-medium hover:bg-amber-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw
                    className={`w-3.5 h-3.5 ${
                      isRetryingSync ? "animate-spin" : ""
                    }`}
                  />
                  <span>
                    {isRetryingSync ? "Menyambungkan..." : "Coba Sambungkan"}
                  </span>
                </button>
              </div>
            </div>
          )}

          {activeSession ? (
            <TranscriptWorkspace
              key={activeSession.id}
              session={activeSession}
              onUpdateSession={handleUpdateSession}
            />
          ) : (
            <RecorderPanel
              onSessionCompleted={handleSessionCompleted}
              onRecordingStateChange={setIsRecording}
            />
          )}
        </main>
      </div>
      <OfflineIndicator />
    </div>
  );
}
