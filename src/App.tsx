import { useCallback, useEffect, useState } from "react";
import { Menu, Mic } from "lucide-react";
import type { MeetingSession } from "./types/meeting";
import { loadSessions, saveSessions } from "./utils/meetingStorage";
import { Sidebar } from "./components/Sidebar";
import { RecorderPanel } from "./components/RecorderPanel";
import { TranscriptWorkspace } from "./components/TranscriptWorkspace";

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

  useEffect(() => {
    saveSessions(sessions);
  }, [sessions]);

  const activeSession =
    sessions.find((s) => s.id === activeSessionId) ?? null;

  const handleSessionCompleted = useCallback((newSession: MeetingSession) => {
    setSessions((prev) => [newSession, ...prev]);
    setActiveSessionId(newSession.id);
  }, []);

  const handleUpdateSession = useCallback((updated: MeetingSession) => {
    setSessions((prev) =>
      prev.map((s) => (s.id === updated.id ? updated : s))
    );
  }, []);

  const handleDeleteSession = useCallback(
    (id: string) => {
      setSessions((prev) => {
        const remaining = prev.filter((s) => s.id !== id);
        if (activeSessionId === id) {
          setActiveSessionId(remaining.length > 0 ? remaining[0].id : null);
        }
        return remaining;
      });
    },
    [activeSessionId]
  );

  const handleNewMeeting = useCallback(() => {
    if (!isRecording) {
      setActiveSessionId(null);
    }
  }, [isRecording]);

  return (
    <div className="h-screen w-full overflow-hidden flex flex-col bg-slate-50 text-slate-900">
      <header className="h-14 shrink-0 bg-white border-b border-slate-200 px-4 sm:px-6 flex items-center justify-between gap-8">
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

        <div className="flex items-center gap-3 shrink-0">
          {activeSession ? (
            <button
              type="button"
              onClick={handleNewMeeting}
              disabled={isRecording}
              className="flex items-center gap-2 px-4 py-2 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
            >
              <Mic className="w-3.5 h-3.5" />
              <span>Transkrip Baru</span>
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

        <main className="flex-1 min-w-0 overflow-y-auto">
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
    </div>
  );
}
