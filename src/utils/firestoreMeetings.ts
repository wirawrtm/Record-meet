import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  setDoc,
  type Unsubscribe,
} from "firebase/firestore";
import { db, handleFirestoreError, OperationType } from "../lib/firebase";
import type { MeetingSession } from "../types/meeting";

export const MEETINGS_COLLECTION = "meetings";
const MAX_MEETINGS_LIMIT = 50;

function stripUndefined<T>(value: T): T {
  if (Array.isArray(value)) {
    return value
      .filter((item) => item !== undefined)
      .map((item) => stripUndefined(item)) as unknown as T;
  }
  if (value !== null && typeof value === "object") {
    const result: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      if (val !== undefined) {
        result[key] = stripUndefined(val);
      }
    }
    return result as T;
  }
  return value;
}

function normalizeMeetingDoc(
  id: string,
  raw: Record<string, unknown>
): MeetingSession {
  return {
    id,
    title: typeof raw.title === "string" ? raw.title : "Notulen Rapat",
    createdAt:
      typeof raw.createdAt === "string"
        ? raw.createdAt
        : new Date().toISOString(),
    durationSeconds:
      typeof raw.durationSeconds === "number" ? raw.durationSeconds : 0,
    language: typeof raw.language === "string" ? raw.language : "id-ID",
    sourceMode:
      raw.sourceMode === "tab_and_mic" || raw.sourceMode === "upload"
        ? raw.sourceMode
        : "mic",
    speakers: Array.isArray(raw.speakers)
      ? (raw.speakers as MeetingSession["speakers"])
      : [],
    segments: Array.isArray(raw.segments)
      ? (raw.segments as MeetingSession["segments"])
      : [],
    liveUtterances: Array.isArray(raw.liveUtterances)
      ? (raw.liveUtterances as MeetingSession["liveUtterances"])
      : [],
    summary:
      raw.summary && typeof raw.summary === "object"
        ? (raw.summary as MeetingSession["summary"])
        : null,
    status: raw.status === "live_only" ? "live_only" : "completed",
  };
}

export async function loadMeetingsFromFirestore(): Promise<MeetingSession[]> {
  try {
    const q = query(
      collection(db, MEETINGS_COLLECTION),
      orderBy("createdAt", "desc"),
      limit(MAX_MEETINGS_LIMIT)
    );
    const snapshot = await getDocs(q);
    return snapshot.docs.map((docSnap) =>
      normalizeMeetingDoc(
        docSnap.id,
        docSnap.data() as Record<string, unknown>
      )
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, MEETINGS_COLLECTION);
  }
}

export function subscribeMeetings(
  onData: (sessions: MeetingSession[]) => void,
  onError: (error: Error) => void
): Unsubscribe {
  const q = query(
    collection(db, MEETINGS_COLLECTION),
    orderBy("createdAt", "desc"),
    limit(MAX_MEETINGS_LIMIT)
  );
  return onSnapshot(
    q,
    (snapshot) => {
      const sessions = snapshot.docs.map((docSnap) =>
        normalizeMeetingDoc(
          docSnap.id,
          docSnap.data() as Record<string, unknown>
        )
      );
      onData(sessions);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, MEETINGS_COLLECTION);
      } catch (formattedError) {
        onError(
          formattedError instanceof Error
            ? formattedError
            : new Error(String(formattedError))
        );
      }
    }
  );
}

export async function saveMeetingToFirestore(
  session: MeetingSession
): Promise<void> {
  const docPath = `${MEETINGS_COLLECTION}/${session.id}`;
  try {
    const payload = stripUndefined({
      ...session,
      updatedAt: new Date().toISOString(),
    });
    await setDoc(doc(db, MEETINGS_COLLECTION, session.id), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, docPath);
  }
}

export async function deleteMeetingFromFirestore(id: string): Promise<void> {
  const docPath = `${MEETINGS_COLLECTION}/${id}`;
  try {
    await deleteDoc(doc(db, MEETINGS_COLLECTION, id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, docPath);
  }
}

export function parseFirestoreErrorMessage(error: unknown): {
  isPermissionDenied: boolean;
  isOfflineOrUnavailable: boolean;
  rawMessage: string;
} {
  const text = error instanceof Error ? error.message : String(error);
  let rawMessage = text;
  try {
    const parsed = JSON.parse(text) as { error?: string };
    if (parsed && typeof parsed.error === "string") {
      rawMessage = parsed.error;
    }
  } catch {
    // Plain error message
  }
  const lower = rawMessage.toLowerCase();
  return {
    isPermissionDenied:
      lower.includes("missing or insufficient permissions") ||
      lower.includes("permission-denied"),
    isOfflineOrUnavailable:
      lower.includes("offline") ||
      lower.includes("unavailable") ||
      lower.includes("failed to get document"),
    rawMessage,
  };
}
