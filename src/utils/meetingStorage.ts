import type { AudioSourceMode, LiveUtterance, MeetingSession } from "../types/meeting";

const STORAGE_KEY = "notulasuara_sessions_v1";
const ACTIVE_DRAFT_KEY = "notulasuara_active_draft_v1";

export interface ActiveLiveDraft {
  sourceMode: AudioSourceMode;
  durationSeconds: number;
  liveUtterances: LiveUtterance[];
  updatedAt: string;
}

export function loadSessions(): MeetingSession[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveSessions(sessions: MeetingSession[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(sessions));
  } catch {
    // Ignore storage quota errors cleanly
  }
}

export function saveActiveLiveDraft(draft: ActiveLiveDraft): void {
  try {
    localStorage.setItem(ACTIVE_DRAFT_KEY, JSON.stringify(draft));
  } catch {
    // Ignore storage quota errors
  }
}

export function loadActiveLiveDraft(): ActiveLiveDraft | null {
  try {
    const raw = localStorage.getItem(ACTIVE_DRAFT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as ActiveLiveDraft;
    if (Array.isArray(parsed?.liveUtterances) && parsed.liveUtterances.length > 0) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

export function clearActiveLiveDraft(): void {
  try {
    localStorage.removeItem(ACTIVE_DRAFT_KEY);
  } catch {
    // Ignore errors
  }
}

export function formatDuration(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hours > 0) {
    return `${String(hours).padStart(2, "0")}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export function formatDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat("id-ID", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

export function formatTranscriptPlainText(session: MeetingSession): string {
  const header = `${session.title}\nTanggal: ${formatDateTime(session.createdAt)} | Durasi: ${formatDuration(session.durationSeconds)}\n${"=".repeat(48)}\n\n`;
  if (session.segments.length > 0) {
    return (
      header +
      session.segments
        .map((seg) => `[${seg.timestamp}] ${seg.speakerName}: ${seg.text}`)
        .join("\n\n")
    );
  }
  return (
    header +
    session.liveUtterances.map((u) => `[${u.timestamp}] ${u.text}`).join("\n")
  );
}

export function formatSessionMarkdown(session: MeetingSession): string {
  const lines: string[] = [
    `# ${session.title}`,
    "",
    `- Tanggal: ${formatDateTime(session.createdAt)}`,
    `- Durasi: ${formatDuration(session.durationSeconds)}`,
    `- Pembicara: ${session.speakers.map((s) => s.name).join(", ") || "Tidak terdeteksi"}`,
    "",
  ];

  if (session.summary) {
    lines.push("## Ringkasan", "", session.summary.overview, "");
    if (session.summary.keyPoints.length > 0) {
      lines.push("## Poin-Poin Penting", "");
      session.summary.keyPoints.forEach((p) => lines.push(`- ${p}`));
      lines.push("");
    }
    if (session.summary.decisions.length > 0) {
      lines.push("## Keputusan", "");
      session.summary.decisions.forEach((d) => lines.push(`- ${d}`));
      lines.push("");
    }
    if (session.summary.actionItems.length > 0) {
      lines.push("## Tindak Lanjut", "");
      session.summary.actionItems.forEach((item) =>
        lines.push(`- [ ] ${item.task} (${item.assignee} · ${item.deadline})`)
      );
      lines.push("");
    }
  }

  lines.push("## Transkrip Lengkap", "");
  if (session.segments.length > 0) {
    session.segments.forEach((seg) => {
      lines.push(`**[${seg.timestamp}] ${seg.speakerName}:** ${seg.text}`, "");
    });
  } else {
    session.liveUtterances.forEach((u) => {
      lines.push(`[${u.timestamp}] ${u.text}`, "");
    });
  }

  return lines.join("\n");
}

export function downloadTextFile(filename: string, content: string): void {
  const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}

export async function copyToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall back to execCommand below when Clipboard API is blocked by iframe policy
  }

  try {
    const textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.setAttribute("readonly", "true");
    textarea.style.position = "fixed";
    textarea.style.top = "-9999px";
    textarea.style.left = "-9999px";
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

export const SPEAKER_PALETTE = [
  {
    avatarBg: "bg-slate-900",
    avatarText: "text-white",
    nameText: "text-slate-900",
    dotBg: "bg-slate-900",
  },
  {
    avatarBg: "bg-blue-700",
    avatarText: "text-white",
    nameText: "text-blue-800",
    dotBg: "bg-blue-700",
  },
  {
    avatarBg: "bg-emerald-700",
    avatarText: "text-white",
    nameText: "text-emerald-800",
    dotBg: "bg-emerald-700",
  },
  {
    avatarBg: "bg-amber-700",
    avatarText: "text-white",
    nameText: "text-amber-800",
    dotBg: "bg-amber-700",
  },
  {
    avatarBg: "bg-rose-700",
    avatarText: "text-white",
    nameText: "text-rose-800",
    dotBg: "bg-rose-700",
  },
  {
    avatarBg: "bg-cyan-700",
    avatarText: "text-white",
    nameText: "text-cyan-800",
    dotBg: "bg-cyan-700",
  },
];

export function getSpeakerInitials(name: string): string {
  const cleaned = name.trim();
  if (!cleaned) return "P";
  const matchNumber = cleaned.match(/Pembicara\s+(\d+)/i);
  if (matchNumber) {
    return `P${matchNumber[1]}`;
  }
  const parts = cleaned.split(/\s+/).filter(Boolean);
  if (parts.length === 1) {
    return parts[0].slice(0, 2).toUpperCase();
  }
  return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
}
