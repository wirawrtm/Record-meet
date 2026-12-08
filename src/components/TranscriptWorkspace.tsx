import React, { useMemo, useState } from "react";
import {
  Check,
  Copy,
  Download,
  Edit3,
  FileText,
  ListChecks,
  Loader2,
  RefreshCw,
  Search,
  Sparkles,
  X,
} from "lucide-react";
import type {
  MeetingSession,
  SpeakerProfile,
  TranscriptSegment,
} from "../types/meeting";
import {
  SPEAKER_PALETTE,
  downloadTextFile,
  formatDateTime,
  formatDuration,
  formatSessionMarkdown,
  formatTranscriptPlainText,
  getSpeakerInitials,
} from "../utils/meetingStorage";

interface TranscriptWorkspaceProps {
  session: MeetingSession;
  onUpdateSession: (updated: MeetingSession) => void;
}

type ViewTab = "transcript" | "summary" | "split";

export const TranscriptWorkspace: React.FC<TranscriptWorkspaceProps> = ({
  session,
  onUpdateSession,
}) => {
  const [viewTab, setViewTab] = useState<ViewTab>("transcript");
  const [selectedSpeakerId, setSelectedSpeakerId] = useState<string | null>(
    null
  );
  const [searchQuery, setSearchQuery] = useState("");
  const [copied, setCopied] = useState(false);

  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState(session.title);

  const [editingSpeakerId, setEditingSpeakerId] = useState<string | null>(null);
  const [speakerNameDraft, setSpeakerNameDraft] = useState("");

  const [editingSegmentId, setEditingSegmentId] = useState<string | null>(null);
  const [segmentTextDraft, setSegmentTextDraft] = useState("");
  const [segmentSpeakerDraft, setSegmentSpeakerDraft] = useState("");

  const [refreshingSummary, setRefreshingSummary] = useState(false);
  const [summaryError, setSummaryError] = useState<string | null>(null);
  const [reprocessingSpeakers, setReprocessingSpeakers] = useState(false);
  const [speakerProcessError, setSpeakerProcessError] = useState<string | null>(null);

  const speakerMap = useMemo(() => {
    const map = new Map<string, SpeakerProfile>();
    session.speakers.forEach((sp, idx) => {
      map.set(sp.id, {
        ...sp,
        colorIndex: typeof sp.colorIndex === "number" ? sp.colorIndex : idx % 6,
      });
    });
    return map;
  }, [session.speakers]);

  const speakerCounts = useMemo(() => {
    const counts = new Map<string, number>();
    session.segments.forEach((seg) => {
      counts.set(seg.speakerId, (counts.get(seg.speakerId) || 0) + 1);
    });
    return counts;
  }, [session.segments]);

  const filteredSegments = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return session.segments.filter((seg) => {
      if (selectedSpeakerId && seg.speakerId !== selectedSpeakerId) {
        return false;
      }
      if (!q) return true;
      return (
        seg.text.toLowerCase().includes(q) ||
        seg.speakerName.toLowerCase().includes(q)
      );
    });
  }, [session.segments, selectedSpeakerId, searchQuery]);

  const handleSaveTitle = () => {
    const next = titleDraft.trim();
    if (next && next !== session.title) {
      onUpdateSession({ ...session, title: next });
    } else {
      setTitleDraft(session.title);
    }
    setEditingTitle(false);
  };

  const handleSaveSpeakerName = (speakerId: string) => {
    const nextName = speakerNameDraft.trim();
    if (!nextName) {
      setEditingSpeakerId(null);
      return;
    }
    const updatedSpeakers = session.speakers.map((sp) =>
      sp.id === speakerId ? { ...sp, name: nextName } : sp
    );
    const updatedSegments = session.segments.map((seg) =>
      seg.speakerId === speakerId ? { ...seg, speakerName: nextName } : seg
    );
    onUpdateSession({
      ...session,
      speakers: updatedSpeakers,
      segments: updatedSegments,
    });
    setEditingSpeakerId(null);
  };

  const handleStartEditSegment = (seg: TranscriptSegment) => {
    setEditingSegmentId(seg.id);
    setSegmentTextDraft(seg.text);
    setSegmentSpeakerDraft(seg.speakerId);
  };

  const handleSaveSegment = (segId: string) => {
    const nextText = segmentTextDraft.trim();
    const targetSpeaker = speakerMap.get(segmentSpeakerDraft);
    const updatedSegments = session.segments.map((seg) => {
      if (seg.id !== segId) return seg;
      return {
        ...seg,
        text: nextText || seg.text,
        speakerId: targetSpeaker ? targetSpeaker.id : seg.speakerId,
        speakerName: targetSpeaker ? targetSpeaker.name : seg.speakerName,
      };
    });
    onUpdateSession({ ...session, segments: updatedSegments });
    setEditingSegmentId(null);
  };

  const handleCopyTranscript = async () => {
    const text = formatTranscriptPlainText(session);
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Fallback ignored
    }
  };

  const handleDownloadTxt = () => {
    const slug = session.title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "");
    downloadTextFile(
      `${slug || "transkrip-rapat"}.txt`,
      formatTranscriptPlainText(session)
    );
  };

  const handleDownloadMd = () => {
    const slug = session.title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "");
    downloadTextFile(
      `${slug || "notula-rapat"}.md`,
      formatSessionMarkdown(session)
    );
  };

  const handleRefreshSummary = async () => {
    setRefreshingSummary(true);
    setSummaryError(null);
    try {
      const transcriptText = session.segments
        .map((s) => `[${s.timestamp}] ${s.speakerName}: ${s.text}`)
        .join("\n");

      const res = await fetch("/api/meetings/summarize", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ transcriptText }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Gagal memperbarui ringkasan.");
      }
      onUpdateSession({
        ...session,
        title: data.title || session.title,
        summary: {
          overview: data.overview || "",
          keyPoints: data.keyPoints || [],
          decisions: data.decisions || [],
          actionItems: data.actionItems || [],
        },
      });
    } catch (err) {
      setSummaryError(
        err instanceof Error ? err.message : "Gagal memperbarui ringkasan."
      );
    } finally {
      setRefreshingSummary(false);
    }
  };

  const handleReprocessSpeakers = async () => {
    if (session.segments.length === 0) return;
    setReprocessingSpeakers(true);
    setSpeakerProcessError(null);
    try {
      const liveTranscript = session.segments
        .map((s) => `[${s.timestamp}] ${s.speakerName}: ${s.text}`)
        .join("\n");

      const res = await fetch("/api/meetings/finalize", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          liveTranscript,
          durationSeconds: session.durationSeconds,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Gagal memproses pemisahan pembicara.");
      }
      onUpdateSession({
        ...session,
        title: data.title || session.title,
        language: data.language || session.language,
        speakers: Array.isArray(data.speakers) && data.speakers.length > 0 ? data.speakers : session.speakers,
        segments: Array.isArray(data.segments) && data.segments.length > 0 ? data.segments : session.segments,
        summary: data.summary ?? session.summary,
        status: "completed",
      });
    } catch (err) {
      setSpeakerProcessError(
        err instanceof Error ? err.message : "Gagal memproses pemisahan pembicara."
      );
    } finally {
      setReprocessingSpeakers(false);
    }
  };

  const renderTranscriptSection = () => (
    <div className="space-y-5">
      {/* Speaker Diarization Bar */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-semibold text-slate-500">
            Pembicara Teridentifikasi (Klik untuk filter, ikon pensil untuk ubah nama)
          </span>
          <div className="flex items-center gap-3">
            {selectedSpeakerId && (
              <button
                type="button"
                onClick={() => setSelectedSpeakerId(null)}
                className="text-xs font-medium text-blue-700 hover:text-blue-800 cursor-pointer whitespace-nowrap shrink-0"
              >
                Tampilkan Semua Pembicara
              </button>
            )}
            <button
              type="button"
              onClick={handleReprocessSpeakers}
              disabled={reprocessingSpeakers || session.segments.length === 0}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-700 text-xs font-medium hover:bg-slate-50 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {reprocessingSpeakers ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Sparkles className="w-3.5 h-3.5" />
              )}
              <span>Proses Pemisahan Pembicara</span>
            </button>
          </div>
        </div>
        {speakerProcessError && (
          <p className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2">
            {speakerProcessError}
          </p>
        )}

        <div className="flex flex-wrap items-center gap-2.5">
          {session.speakers.map((speaker, idx) => {
            const palette =
              SPEAKER_PALETTE[(speaker.colorIndex ?? idx) % SPEAKER_PALETTE.length];
            const isSelected = selectedSpeakerId === speaker.id;
            const isEditing = editingSpeakerId === speaker.id;
            const count = speakerCounts.get(speaker.id) || 0;

            return (
              <div
                key={speaker.id}
                className={`flex items-center gap-2 px-3 py-1.5 rounded-lg border transition-colors ${
                  isSelected
                    ? "bg-slate-900 border-slate-900 text-white"
                    : "bg-slate-50 border-slate-200 text-slate-800 hover:border-slate-300"
                }`}
              >
                {isEditing ? (
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      value={speakerNameDraft}
                      onChange={(e) => setSpeakerNameDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") handleSaveSpeakerName(speaker.id);
                        if (e.key === "Escape") setEditingSpeakerId(null);
                      }}
                      autoFocus
                      className="w-32 px-2 py-0.5 text-xs bg-white text-slate-900 border border-slate-300 rounded focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => handleSaveSpeakerName(speaker.id)}
                      aria-label="Simpan nama pembicara"
                      className="p-0.5 text-emerald-600 hover:text-emerald-700 cursor-pointer"
                    >
                      <Check className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingSpeakerId(null)}
                      aria-label="Batal"
                      className="p-0.5 text-slate-400 hover:text-slate-600 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() =>
                        setSelectedSpeakerId(isSelected ? null : speaker.id)
                      }
                      className="flex items-center gap-2 text-left cursor-pointer"
                    >
                      <span
                        className={`w-6 h-6 rounded-full flex items-center justify-center text-[11px] font-semibold shrink-0 ${
                          isSelected
                            ? "bg-white text-slate-900"
                            : `${palette.avatarBg} ${palette.avatarText}`
                        }`}
                      >
                        {getSpeakerInitials(speaker.name)}
                      </span>
                      <span className="text-xs font-semibold whitespace-nowrap">
                        {speaker.name}
                      </span>
                      <span
                        className={`text-xs tabular-nums ${
                          isSelected ? "text-slate-300" : "text-slate-400"
                        }`}
                      >
                        {count}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setEditingSpeakerId(speaker.id);
                        setSpeakerNameDraft(speaker.name);
                      }}
                      aria-label={`Ubah nama ${speaker.name}`}
                      className={`p-1 rounded transition-colors cursor-pointer ${
                        isSelected
                          ? "text-slate-300 hover:text-white"
                          : "text-slate-400 hover:text-slate-700"
                      }`}
                    >
                      <Edit3 className="w-3 h-3" />
                    </button>
                  </>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Transcript Toolbar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-sm">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Cari kalimat di dalam transkrip..."
            className="w-full pl-9 pr-3 py-2 text-sm bg-white border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
          />
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={handleCopyTranscript}
            className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-200 bg-white text-slate-700 text-xs font-medium hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {copied ? (
              <>
                <Check className="w-3.5 h-3.5 text-emerald-600" />
                <span>Tersalin</span>
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5" />
                <span>Salin Transkrip</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={handleDownloadTxt}
            className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-200 bg-white text-slate-700 text-xs font-medium hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Unduh .TXT</span>
          </button>

          <button
            type="button"
            onClick={handleDownloadMd}
            className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-200 bg-white text-slate-700 text-xs font-medium hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Unduh .MD</span>
          </button>
        </div>
      </div>

      {/* Transcript Feed */}
      <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-100">
        {filteredSegments.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">
            Tidak ada segmen transkrip yang sesuai dengan filter saat ini.
          </div>
        ) : (
          filteredSegments.map((seg) => {
            const speaker = speakerMap.get(seg.speakerId);
            const palette =
              SPEAKER_PALETTE[(speaker?.colorIndex ?? 0) % SPEAKER_PALETTE.length];
            const isEditing = editingSegmentId === seg.id;

            return (
              <div
                key={seg.id}
                className="group p-4 sm:px-6 sm:py-4 hover:bg-slate-50/70 transition-colors"
              >
                <div className="flex items-start gap-3.5">
                  <div
                    className={`w-8 h-8 rounded-full flex items-center justify-center text-xs font-semibold shrink-0 mt-0.5 ${palette.avatarBg} ${palette.avatarText}`}
                  >
                    {getSpeakerInitials(seg.speakerName)}
                  </div>

                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className={`text-sm font-semibold ${palette.nameText}`}>
                          {seg.speakerName}
                        </span>
                        <span className="text-slate-300" aria-hidden="true">
                          ·
                        </span>
                        <span className="font-mono text-xs text-slate-400 tabular-nums">
                          {seg.timestamp}
                        </span>
                      </div>

                      {!isEditing && (
                        <button
                          type="button"
                          onClick={() => handleStartEditSegment(seg)}
                          aria-label="Edit segmen transkrip"
                          className="p-1 rounded text-slate-400 opacity-0 group-hover:opacity-100 focus:opacity-100 hover:text-slate-700 hover:bg-slate-200/60 transition-opacity cursor-pointer"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>

                    {isEditing ? (
                      <div className="mt-2 space-y-2.5">
                        <div className="flex items-center gap-2">
                          <label className="text-xs text-slate-500">
                            Pembicara:
                          </label>
                          <select
                            value={segmentSpeakerDraft}
                            onChange={(e) =>
                              setSegmentSpeakerDraft(e.target.value)
                            }
                            className="px-2.5 py-1 text-xs bg-white border border-slate-300 rounded-md text-slate-900"
                          >
                            {session.speakers.map((sp) => (
                              <option key={sp.id} value={sp.id}>
                                {sp.name}
                              </option>
                            ))}
                          </select>
                        </div>
                        <textarea
                          value={segmentTextDraft}
                          onChange={(e) => setSegmentTextDraft(e.target.value)}
                          rows={3}
                          className="w-full p-2.5 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                        />
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => handleSaveSegment(seg.id)}
                            className="px-3 py-1.5 rounded-md bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 cursor-pointer"
                          >
                            Simpan Perubahan
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingSegmentId(null)}
                            className="px-3 py-1.5 rounded-md border border-slate-200 text-slate-600 text-xs font-medium hover:bg-slate-100 cursor-pointer"
                          >
                            Batal
                          </button>
                        </div>
                      </div>
                    ) : (
                      <p className="mt-1 text-sm sm:text-[15px] leading-relaxed text-slate-800">
                        {seg.text}
                      </p>
                    )}
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );

  const renderSummarySection = () => (
    <div className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-6">
      <div className="flex items-center justify-between gap-3 pb-4 border-b border-slate-100">
        <div>
          <h2 className="text-base font-semibold text-slate-900">
            Ringkasan Poin-Poin Penting
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Dibuat otomatis setelah sesi rapat selesai
          </p>
        </div>

        <button
          type="button"
          onClick={handleRefreshSummary}
          disabled={refreshingSummary || session.segments.length === 0}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-700 text-xs font-medium hover:bg-slate-50 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          {refreshingSummary ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <RefreshCw className="w-3.5 h-3.5" />
          )}
          <span>Perbarui Ringkasan</span>
        </button>
      </div>

      {summaryError && (
        <p className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2">
          {summaryError}
        </p>
      )}

      {!session.summary ? (
        <div className="py-8 text-center space-y-3">
          <p className="text-sm text-slate-500">
            Belum ada ringkasan untuk sesi ini.
          </p>
          <button
            type="button"
            onClick={handleRefreshSummary}
            disabled={refreshingSummary}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 cursor-pointer"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>Buat Ringkasan Otomatis</span>
          </button>
        </div>
      ) : (
        <div className="space-y-6">
          {session.summary.overview && (
            <div className="space-y-1.5">
              <h3 className="text-xs font-semibold text-slate-500">
                Ringkasan Eksekutif
              </h3>
              <p className="text-sm leading-relaxed text-slate-800">
                {session.summary.overview}
              </p>
            </div>
          )}

          {session.summary.keyPoints.length > 0 && (
            <div className="space-y-2.5 pt-2 border-t border-slate-100">
              <h3 className="text-xs font-semibold text-slate-500">
                Poin-Poin Penting
              </h3>
              <ul className="space-y-2">
                {session.summary.keyPoints.map((point, idx) => (
                  <li
                    key={idx}
                    className="flex items-start gap-2.5 text-sm text-slate-800 leading-relaxed"
                  >
                    <span className="font-mono text-xs text-slate-400 tabular-nums mt-0.5">
                      {String(idx + 1).padStart(2, "0")}.
                    </span>
                    <span>{point}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {session.summary.decisions.length > 0 && (
            <div className="space-y-2.5 pt-2 border-t border-slate-100">
              <h3 className="text-xs font-semibold text-slate-500">
                Keputusan Disepakati
              </h3>
              <ul className="space-y-1.5">
                {session.summary.decisions.map((dec, idx) => (
                  <li
                    key={idx}
                    className="flex items-start gap-2 text-sm text-slate-800 leading-relaxed"
                  >
                    <Check className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
                    <span>{dec}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {session.summary.actionItems.length > 0 && (
            <div className="space-y-2.5 pt-2 border-t border-slate-100">
              <h3 className="text-xs font-semibold text-slate-500">
                Tindak Lanjut
              </h3>
              <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg">
                {session.summary.actionItems.map((item, idx) => (
                  <div
                    key={idx}
                    className="px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-1.5"
                  >
                    <p className="text-sm text-slate-900">{item.task}</p>
                    <div className="flex items-center gap-2 text-xs text-slate-500 shrink-0">
                      <span>{item.assignee}</span>
                      {item.deadline && item.deadline !== "-" && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono">{item.deadline}</span>
                        </>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );

  return (
    <div className="max-w-6xl mx-auto w-full px-4 sm:px-8 py-6 sm:py-8 space-y-6">
      {/* Header & View Mode Controls */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 pb-5 border-b border-slate-200">
        <div className="space-y-1.5 min-w-0">
          {editingTitle ? (
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={titleDraft}
                onChange={(e) => setTitleDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") handleSaveTitle();
                  if (e.key === "Escape") {
                    setTitleDraft(session.title);
                    setEditingTitle(false);
                  }
                }}
                autoFocus
                className="text-xl sm:text-2xl font-bold text-slate-900 bg-white border border-slate-300 rounded-lg px-2.5 py-1 w-full max-w-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20"
              />
              <button
                type="button"
                onClick={handleSaveTitle}
                className="p-1.5 rounded-lg bg-slate-900 text-white cursor-pointer"
                aria-label="Simpan judul"
              >
                <Check className="w-4 h-4" />
              </button>
            </div>
          ) : (
            <div className="flex items-center gap-2">
              <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 truncate">
                {session.title}
              </h1>
              <button
                type="button"
                onClick={() => {
                  setTitleDraft(session.title);
                  setEditingTitle(true);
                }}
                aria-label="Ubah judul rapat"
                className="p-1 rounded text-slate-400 hover:text-slate-700 hover:bg-slate-200/60 shrink-0 cursor-pointer"
              >
                <Edit3 className="w-4 h-4" />
              </button>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 tabular-nums">
            <span>{formatDateTime(session.createdAt)}</span>
            <span aria-hidden="true">·</span>
            <span>
              Durasi{" "}
              <span className="font-mono">
                {formatDuration(session.durationSeconds)}
              </span>
            </span>
            <span aria-hidden="true">·</span>
            <span>{session.speakers.length} Pembicara</span>
            <span aria-hidden="true">·</span>
            <span>{session.language}</span>
          </div>
        </div>

        <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg shrink-0 self-start md:self-auto">
          <button
            type="button"
            onClick={() => setViewTab("transcript")}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              viewTab === "transcript"
                ? "bg-white text-slate-900 shadow-xs"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            <FileText className="w-3.5 h-3.5" />
            <span>Transkrip Saja</span>
          </button>
          <button
            type="button"
            onClick={() => setViewTab("summary")}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              viewTab === "summary"
                ? "bg-white text-slate-900 shadow-xs"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            <ListChecks className="w-3.5 h-3.5" />
            <span>Ringkasan Poin</span>
          </button>
          <button
            type="button"
            onClick={() => setViewTab("split")}
            className={`hidden xl:flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              viewTab === "split"
                ? "bg-white text-slate-900 shadow-xs"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            <span>Gabungan</span>
          </button>
        </div>
      </div>

      {viewTab === "transcript" && renderTranscriptSection()}
      {viewTab === "summary" && renderSummarySection()}
      {viewTab === "split" && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          <div className="xl:col-span-7">{renderTranscriptSection()}</div>
          <div className="xl:col-span-5 xl:sticky xl:top-6">
            {renderSummarySection()}
          </div>
        </div>
      )}
    </div>
  );
};
