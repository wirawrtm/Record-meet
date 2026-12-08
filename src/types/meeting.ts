export interface SpeakerProfile {
  id: string;
  name: string;
  colorIndex: number;
  summary?: string;
}

export interface TranscriptSegment {
  id: string;
  speakerId: string;
  speakerName: string;
  timestamp: string;
  text: string;
}

export interface ActionItem {
  task: string;
  assignee: string;
  deadline: string;
}

export interface MeetingSummary {
  overview: string;
  keyPoints: string[];
  decisions: string[];
  actionItems: ActionItem[];
}

export interface LiveUtterance {
  id: string;
  timestamp: string;
  text: string;
  speakerLabel?: string;
  vocalHint?: string;
}

export type AudioSourceMode = "mic" | "tab_and_mic";

export interface MeetingSession {
  id: string;
  title: string;
  createdAt: string;
  durationSeconds: number;
  language: string;
  sourceMode: AudioSourceMode | "upload";
  speakers: SpeakerProfile[];
  segments: TranscriptSegment[];
  liveUtterances: LiveUtterance[];
  summary: MeetingSummary | null;
  status: "completed" | "live_only";
}
