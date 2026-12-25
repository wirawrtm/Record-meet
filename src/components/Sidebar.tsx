import React, { useState } from "react";
import { Plus, Search, Trash2, Check, X, FileAudio, Mic } from "lucide-react";
import type { MeetingSession } from "../types/meeting";
import { formatDateTime, formatDuration } from "../utils/meetingStorage";

interface SidebarProps {
  sessions: MeetingSession[];
  activeSessionId: string | null;
  isRecording: boolean;
  onSelectSession: (id: string) => void;
  onNewMeeting: () => void;
  onDeleteSession: (id: string) => void;
  isOpenMobile: boolean;
  onCloseMobile: () => void;
}

export const Sidebar: React.FC<SidebarProps> = ({
  sessions,
  activeSessionId,
  isRecording,
  onSelectSession,
  onNewMeeting,
  onDeleteSession,
  isOpenMobile,
  onCloseMobile,
}) => {
  const [query, setQuery] = useState("");
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const filtered = sessions.filter((s) => {
    const q = query.trim().toLowerCase();
    if (!q) return true;
    if (s.title.toLowerCase().includes(q)) return true;
    if (s.speakers.some((sp) => sp.name.toLowerCase().includes(q))) return true;
    if (s.segments.some((seg) => seg.text.toLowerCase().includes(q))) return true;
    return false;
  });

  const sidebarContent = (
    <aside className="w-[272px] shrink-0 h-full bg-slate-50 border-r border-slate-200 flex flex-col">
      <div className="p-4 border-b border-slate-200 space-y-3">
        <button
          type="button"
          onClick={() => {
            onNewMeeting();
            onCloseMobile();
          }}
          disabled={isRecording}
          className="w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-slate-900 text-white text-sm font-medium hover:bg-slate-800 disabled:opacity-50 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Plus className="w-4 h-4 shrink-0" />
          <span>Sesi Rapat Baru</span>
        </button>

        <div className="relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Cari rapat atau pembicara..."
            className="w-full pl-9 pr-3 py-2 text-sm bg-white border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
          />
        </div>
      </div>

      <div className="px-4 pt-4 pb-2 flex items-center justify-between">
        <span className="text-xs font-semibold text-slate-500">
          Riwayat Rapat
        </span>
        <span className="text-xs text-slate-400 tabular-nums">
          {filtered.length}
        </span>
      </div>

      <div className="flex-1 overflow-y-auto px-3 pb-4 space-y-1">
        {filtered.length === 0 ? (
          <div className="px-3 py-8 text-center">
            <p className="text-sm text-slate-500">
              {sessions.length === 0
                ? "Belum ada rekaman rapat."
                : "Tidak ada rapat yang cocok."}
            </p>
            <p className="text-xs text-slate-400 mt-1">
              {sessions.length === 0
                ? "Mulai transkrip rapat atau panggilan pertama Anda."
                : "Coba kata kunci lain."}
            </p>
          </div>
        ) : (
          filtered.map((session) => {
            const isActive = session.id === activeSessionId;
            const isConfirming = confirmDeleteId === session.id;
            return (
              <div
                key={session.id}
                className={`group rounded-lg border transition-colors ${
                  isActive
                    ? "bg-white border-slate-300 shadow-xs"
                    : "bg-transparent border-transparent hover:bg-white/80 hover:border-slate-200"
                }`}
              >
                <div className="flex items-start justify-between gap-2 p-2.5">
                  <button
                    type="button"
                    onClick={() => {
                      if (!isRecording) {
                        onSelectSession(session.id);
                        onCloseMobile();
                      }
                    }}
                    disabled={isRecording}
                    className="flex-1 min-w-0 text-left cursor-pointer disabled:cursor-not-allowed"
                  >
                    <div className="flex items-center gap-1.5">
                      {session.sourceMode === "upload" ? (
                        <FileAudio className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      ) : (
                        <Mic className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      )}
                      <p
                        className={`text-sm font-medium truncate ${
                          isActive ? "text-slate-900" : "text-slate-700"
                        }`}
                      >
                        {session.title}
                      </p>
                    </div>
                    <div className="mt-1 flex items-center gap-1.5 text-xs text-slate-500 tabular-nums truncate">
                      <span>{formatDateTime(session.createdAt).split(",")[0]}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono">
                        {formatDuration(session.durationSeconds)}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>
                        {session.speakers.length || 1} Pembicara
                      </span>
                    </div>
                  </button>

                  {isConfirming ? (
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          onDeleteSession(session.id);
                          setConfirmDeleteId(null);
                        }}
                        aria-label="Konfirmasi hapus"
                        className="p-1.5 rounded text-rose-700 hover:bg-rose-50 cursor-pointer"
                      >
                        <Check className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(null)}
                        aria-label="Batal hapus"
                        className="p-1.5 rounded text-slate-500 hover:bg-slate-100 cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(session.id)}
                      aria-label="Hapus sesi rapat"
                      className="p-1.5 rounded text-slate-400 opacity-75 sm:opacity-0 sm:group-hover:opacity-100 focus:opacity-100 hover:text-rose-700 hover:bg-rose-50 transition-opacity shrink-0 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>
    </aside>
  );

  return (
    <>
      <div className="hidden lg:block h-full">{sidebarContent}</div>

      {isOpenMobile && (
        <div className="fixed inset-0 z-40 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-900/30"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <div className="relative z-10 h-full">{sidebarContent}</div>
        </div>
      )}
    </>
  );
};
