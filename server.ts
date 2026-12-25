import "dotenv/config";
import express from "express";
import type { Request, Response } from "express";
import http from "node:http";
import path from "node:path";
import { WebSocketServer, WebSocket } from "ws";
import {
  GoogleGenAI,
  Modality,
  ThinkingLevel,
  Type,
  type LiveServerMessage,
} from "@google/genai";

const PORT = 3000;

function getGeminiClient() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error("GEMINI_API_KEY belum dikonfigurasi di panel Secrets.");
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        "User-Agent": "aistudio-build",
      },
    },
  });
}

function getV1BetaGeminiClient() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error("GEMINI_API_KEY belum dikonfigurasi di panel Secrets.");
  }
  return new GoogleGenAI({
    apiKey,
    apiVersion: "v1beta",
    httpOptions: {
      headers: {
        "User-Agent": "aistudio-build",
      },
    },
  });
}

let cachedAi: GoogleGenAI | null = null;
let cachedV1BetaAi: GoogleGenAI | null = null;

function aiClient(): GoogleGenAI {
  if (!cachedAi) {
    cachedAi = getGeminiClient();
  }
  return cachedAi;
}

function v1BetaAiClient(): GoogleGenAI {
  if (!cachedV1BetaAi) {
    cachedV1BetaAi = getV1BetaGeminiClient();
  }
  return cachedV1BetaAi;
}

function extractErrorMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  try {
    const parsed = JSON.parse(raw) as {
      error?: { code?: number; message?: string; status?: string };
    };
    if (parsed?.error) {
      const code = parsed.error.code;
      const msg = parsed.error.message || raw;
      if (code === 503 || parsed.error.status === "UNAVAILABLE") {
        return "Server model AI sedang mengalami lonjakan permintaan sementara (503). Silakan coba lagi dalam beberapa detik.";
      }
      if (code === 429 || parsed.error.status === "RESOURCE_EXHAUSTED") {
        return "Batas kuota permintaan AI sementara tercapai (429). Silakan tunggu sebentar lalu coba lagi.";
      }
      if (code === 400 || code === 403) {
        return `Permintaan ditolak oleh layanan AI (${code}): ${msg}`;
      }
      return msg;
    }
  } catch {
    // Raw message is plain text
  }
  if (raw.includes("GEMINI_API_KEY")) {
    return raw;
  }
  return raw;
}

function isRetryableError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return (
    msg.includes("503") ||
    msg.includes("UNAVAILABLE") ||
    msg.includes("429") ||
    msg.includes("RESOURCE_EXHAUSTED") ||
    msg.includes("ECONNRESET") ||
    msg.includes("ETIMEDOUT") ||
    msg.includes("fetch failed")
  );
}

async function withRetry<T>(
  fn: () => Promise<T>,
  maxAttempts = 3,
  baseDelayMs = 900
): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (attempt < maxAttempts && isRetryableError(err)) {
        const jitter = Math.floor(Math.random() * 350);
        await new Promise((resolve) =>
          setTimeout(resolve, baseDelayMs * attempt + jitter)
        );
        continue;
      }
      throw err;
    }
  }
  throw lastErr;
}

function parseDiarizedLinesFallback(rawText: string) {
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const speakerMap = new Map<
    string,
    { id: string; name: string; colorIndex: number; summary: string }
  >();
  const segments: Array<{
    id: string;
    speakerId: string;
    speakerName: string;
    timestamp: string;
    text: string;
  }> = [];

  const lineRegex =
    /^(?:\[(\d{1,2}:\d{2}(?::\d{2})?)\]\s*)?(?:([^:\n]{1,40}):\s*)?(.+)$/;

  for (let i = 0; i < lines.length; i++) {
    const match = lines[i].match(lineRegex);
    if (!match) continue;
    const timestamp = match[1] || "00:00";
    const rawSpeaker = (match[2] || "")
      .replace(/\s*\((?:Profil Vokal|Kanal)[^)]*\)/gi, "")
      .trim();
    const text = (match[3] || "").trim();
    if (!text) continue;

    const speakerLabel =
      rawSpeaker && rawSpeaker.length <= 36 ? rawSpeaker : "Pembicara 1";
    const key = speakerLabel.toLowerCase();

    if (!speakerMap.has(key)) {
      const idx = speakerMap.size;
      speakerMap.set(key, {
        id: `speaker_${idx + 1}`,
        name: speakerLabel,
        colorIndex: idx % 6,
        summary: "",
      });
    }
    const speaker = speakerMap.get(key)!;
    segments.push({
      id: `seg_${Date.now()}_${i}`,
      speakerId: speaker.id,
      speakerName: speaker.name,
      timestamp,
      text,
    });
  }

  const speakers = Array.from(speakerMap.values());
  const allTexts = segments.map((s) => s.text).filter(Boolean);
  const overview =
    allTexts.length > 0
      ? `Transkrip rapat mencakup ${segments.length} bagian percakapan dari ${speakers.length} pembicara. ${allTexts.slice(0, 2).join(" ")}`
      : "Transkrip rapat berhasil diproses.";
  const keyPoints = segments
    .filter((s) => s.text.length > 15)
    .slice(0, 5)
    .map((s) => `${s.speakerName}: ${s.text}`);

  return {
    speakers,
    segments,
    fallbackSummary: {
      overview,
      keyPoints: keyPoints.length > 0 ? keyPoints : allTexts.slice(0, 3),
      decisions: [],
      actionItems: [],
    },
  };
}

const structuredTranscriptSchema = {
  type: Type.OBJECT,
  properties: {
    title: {
      type: Type.STRING,
      description:
        "Judul rapat singkat dan deskriptif dalam Bahasa Indonesia (maksimal 8 kata).",
    },
    language: {
      type: Type.STRING,
      description:
        "Bahasa utama yang digunakan dalam rapat, mis. Indonesia, Inggris, atau Campuran.",
    },
    speakers: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          id: {
            type: Type.STRING,
            description: "ID unik pembicara, mis. speaker_1, speaker_2.",
          },
          name: {
            type: Type.STRING,
            description:
              "Nama atau label pembicara, mis. Pembicara 1 atau nama asli jika disebut dalam percakapan.",
          },
          summary: {
            type: Type.STRING,
            description:
              "Peran singkat atau topik utama yang dibahas pembicara ini (1 kalimat).",
          },
        },
        required: ["id", "name", "summary"],
      },
    },
    segments: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          speakerId: {
            type: Type.STRING,
            description: "Harus cocok dengan salah satu id pada daftar speakers.",
          },
          speakerName: {
            type: Type.STRING,
            description: "Nama pembicara yang sesuai dengan speakerId.",
          },
          timestamp: {
            type: Type.STRING,
            description: "Format waktu MM:SS, mis. 00:14.",
          },
          text: {
            type: Type.STRING,
            description: "Teks ucapan lengkap dan verbatim tanpa dihilangkan.",
          },
        },
        required: ["speakerId", "speakerName", "timestamp", "text"],
      },
    },
    summary: {
      type: Type.OBJECT,
      properties: {
        overview: {
          type: Type.STRING,
          description: "Ringkasan eksekutif rapat dalam 2-3 kalimat padat.",
        },
        keyPoints: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description: "Daftar poin-poin penting yang dibahas selama rapat.",
        },
        decisions: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description:
            "Daftar keputusan yang disepakati dalam rapat (kosongkan array jika tidak ada).",
        },
        actionItems: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              task: {
                type: Type.STRING,
                description: "Tugas atau tindak lanjut spesifik.",
              },
              assignee: {
                type: Type.STRING,
                description: "Penanggung jawab tugas atau 'Tim'.",
              },
              deadline: {
                type: Type.STRING,
                description: "Tenggat waktu jika disebut, atau '-'.",
              },
            },
            required: ["task", "assignee", "deadline"],
          },
          description:
            "Daftar tindak lanjut dari rapat (kosongkan array jika tidak ada).",
        },
      },
      required: ["overview", "keyPoints", "decisions", "actionItems"],
    },
  },
  required: ["title", "language", "speakers", "segments", "summary"],
};

const summaryOnlySchema = {
  type: Type.OBJECT,
  properties: {
    title: {
      type: Type.STRING,
      description:
        "Judul rapat singkat dalam Bahasa Indonesia (maksimal 8 kata).",
    },
    overview: {
      type: Type.STRING,
      description: "Ringkasan eksekutif rapat dalam 2-3 kalimat padat.",
    },
    keyPoints: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: "Daftar poin-poin penting yang dibahas selama rapat.",
    },
    decisions: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: "Daftar keputusan yang disepakati.",
    },
    actionItems: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          task: { type: Type.STRING },
          assignee: { type: Type.STRING },
          deadline: { type: Type.STRING },
        },
        required: ["task", "assignee", "deadline"],
      },
    },
  },
  required: ["title", "overview", "keyPoints", "decisions", "actionItems"],
};

async function generateStructuredMeeting(
  prompt: string
): Promise<Record<string, unknown>> {
  const ai = aiClient();
  try {
    const resp = await withRetry(() =>
      ai.models.generateContent({
        model: "gemini-4-hydrogen",
        contents: prompt,
        config: {
          responseMimeType: "application/json",
          responseSchema: structuredTranscriptSchema,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        },
      })
    );
    return JSON.parse((resp.text ?? "{}").trim());
  } catch (primaryErr) {
    if (isRetryableError(primaryErr)) {
      const fallbackResp = await withRetry(
        () =>
          ai.models.generateContent({
            model: "gemini-3.1-flash-lite",
            contents: prompt,
            config: {
              responseMimeType: "application/json",
              responseSchema: structuredTranscriptSchema,
            },
          }),
        2,
        1000
      );
      return JSON.parse((fallbackResp.text ?? "{}").trim());
    }
    throw primaryErr;
  }
}

async function generateSummaryOnly(
  transcriptText: string
): Promise<Record<string, unknown>> {
  const ai = aiClient();
  const prompt = `Analisis transkrip rapat berikut dan buat judul rapat serta ringkasan poin-poin penting, keputusan, dan tindak lanjut dalam Bahasa Indonesia yang ringkas dan akurat:\n\n${transcriptText}`;
  try {
    const resp = await withRetry(() =>
      ai.models.generateContent({
        model: "gemini-4-hydrogen",
        contents: prompt,
        config: {
          responseMimeType: "application/json",
          responseSchema: summaryOnlySchema,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        },
      })
    );
    return JSON.parse((resp.text ?? "{}").trim());
  } catch (primaryErr) {
    if (isRetryableError(primaryErr)) {
      const fallbackResp = await withRetry(
        () =>
          ai.models.generateContent({
            model: "gemini-3.1-flash-lite",
            contents: prompt,
            config: {
              responseMimeType: "application/json",
              responseSchema: summaryOnlySchema,
            },
          }),
        2,
        1000
      );
      return JSON.parse((fallbackResp.text ?? "{}").trim());
    }
    throw primaryErr;
  }
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: "55mb" }));

  app.get("/api/health", (_req: Request, res: Response) => {
    res.json({ ok: true });
  });

  app.post("/api/meetings/finalize", async (req: Request, res: Response) => {
    try {
      const {
        audioBase64,
        mimeType,
        liveTranscript,
        durationSeconds,
        speakerCountHint,
      } = req.body as {
        audioBase64?: string;
        mimeType?: string;
        liveTranscript?: string;
        durationSeconds?: number;
        speakerCountHint?: number | null;
      };

      const transcribeAi = v1BetaAiClient();
      let diarizedRawText = "";

      if (audioBase64 && audioBase64.length > 64) {
        const cleanMime =
          (mimeType || "audio/webm").split(";")[0].trim() || "audio/webm";
        const speakerHintText =
          typeof speakerCountHint === "number" && speakerCountHint > 0
            ? `\nCatatan tambahan: Perkiraan jumlah pembicara dalam rekaman ini adalah ${speakerCountHint} orang.`
            : "";

        const liveContextHint =
          liveTranscript && liveTranscript.trim().length > 0
            ? `\nSebagai referensi kosakata dan istilah (namun utamakan audio asli dan analisis vokal untuk akurasi pemisahan pembicara), berikut draf transkrip real-time:\n${liveTranscript.slice(0, 6000)}`
            : "";

        const transcriptionPrompt = `Transkripsikan rekaman rapat ini secara lengkap, akurat, dan kata demi kata dalam bahasa aslinya (jangan diterjemahkan).

TUGAS UTAMA — PEMISAHAN PEMBICARA (SPEAKER DIARIZATION) AKURASI TINGGI:
1. Dengarkan karakteristik vokal setiap pembicara dengan saksama (timbre suara, nada tinggi/rendah, intonasi, kecepatan bicara, aksen, serta pola jeda dan giliran bicara).
2. Bedakan setiap pembicara secara konsisten dari awal hingga akhir rekaman menggunakan label: "Pembicara 1", "Pembicara 2", "Pembicara 3", dst.
3. Jangan memecah satu pembicara yang sama menjadi dua label berbeda, dan jangan menggabungkan dua suara yang berbeda ke satu label.
4. Jika seorang pembicara menyebutkan namanya sendiri secara jelas, Anda boleh menulis "Pembicara 1 (Nama)".
5. Format setiap giliran bicara pada baris baru persis seperti contoh berikut:
[00:02] Pembicara 1: teks ucapan lengkap...
[00:15] Pembicara 2: teks ucapan lengkap...
6. Berikan tanda baca yang rapi tanpa mengubah kata yang diucapkan. Jika ada audio hening atau tidak ada suara sama sekali, tulis "[Hening]".${speakerHintText}${liveContextHint}`;

        const transcribeResp = await withRetry(() =>
          transcribeAi.models.generateContent({
            model: "gemini-3.5-transcribe",
            contents: {
              parts: [
                {
                  inlineData: {
                    mimeType: cleanMime,
                    data: audioBase64,
                  },
                },
                { text: transcriptionPrompt },
              ],
            },
          })
        );

        diarizedRawText = (transcribeResp.text ?? "").trim();
      }

      const sourceText =
        diarizedRawText && diarizedRawText !== "[Hening]"
          ? diarizedRawText
          : (liveTranscript ?? "").trim();

      if (!sourceText || sourceText === "[Hening]") {
        res.status(400).json({
          error:
            "Tidak ada percakapan suara yang terdeteksi dalam rekaman. Pastikan mikrofon atau sumber audio aktif.",
        });
        return;
      }

      const durationNote =
        typeof durationSeconds === "number" && durationSeconds > 0
          ? `Durasi rapat: ${Math.floor(durationSeconds / 60)} menit ${durationSeconds % 60} detik.`
          : "";

      const speakerHintNote =
        typeof speakerCountHint === "number" && speakerCountHint > 0
          ? `\nPerkiraan jumlah pembicara dalam rapat ini: ${speakerCountHint} orang.`
          : "";

      const structuringPrompt = `Berikut adalah hasil transkrip rapat real-time (beserta penanda waktu dan petunjuk profil vokal/kanal jika tersedia).
${durationNote}${speakerHintNote}

Tugas Anda:
1. Lakukan pemisahan antar pembicara (Speaker Diarization) dengan akurasi tinggi menggunakan petunjuk profil vokal/kanal audio yang tertera serta analisis konteks percakapan, pergantian giliran bicara (tanya-jawab, tanggapan), dan gaya bahasa.
2. Susun seluruh ucapan menjadi array \`segments\` secara utuh dan verbatim (JANGAN meringkas, menghilangkan, atau memotong ucapan di dalam \`segments\`, tetapi hapus catatan teknis dalam kurung seperti "(Profil Vokal #1 ~180Hz)" dari teks ucapan). Rapikan tanda baca dan kapitalisasi.
3. Pastikan pemetaan pembicara konsisten: setiap \`speakerId\` ("speaker_1", "speaker_2", dst.) harus merujuk pada satu pembicara unik di daftar \`speakers\`. Jika dari percakapan terlihat jelas nama asli seseorang (misalnya memperkenalkan diri atau dipanggil namanya), gunakan nama tersebut, jika tidak tetap gunakan "Pembicara 1", "Pembicara 2", dst.
4. Buat \`summary\` berisi ringkasan eksekutif, poin-poin penting (\`keyPoints\`), keputusan rapat (\`decisions\`), dan daftar tindak lanjut (\`actionItems\`) dalam Bahasa Indonesia yang jelas dan terstruktur.

Transkrip rapat:
"""
${sourceText}
"""`;

      try {
        const parsed = (await generateStructuredMeeting(structuringPrompt)) as {
          title?: string;
          language?: string;
          speakers?: Array<{ id?: string; name?: string; summary?: string }>;
          segments?: Array<{
            speakerId?: string;
            speakerName?: string;
            timestamp?: string;
            text?: string;
          }>;
          summary?: Record<string, unknown>;
        };

        const speakers = Array.isArray(parsed.speakers)
          ? parsed.speakers.map((s, idx) => ({
              id: s.id || `speaker_${idx + 1}`,
              name: s.name || `Pembicara ${idx + 1}`,
              colorIndex: idx % 6,
              summary: s.summary || "",
            }))
          : [];

        const segments = Array.isArray(parsed.segments)
          ? parsed.segments.map((seg, idx) => ({
              id: `seg_${Date.now()}_${idx}`,
              speakerId: seg.speakerId || speakers[0]?.id || "speaker_1",
              speakerName:
                seg.speakerName || speakers[0]?.name || "Pembicara 1",
              timestamp: seg.timestamp || "00:00",
              text: seg.text || "",
            }))
          : [];

        res.json({
          title: parsed.title || "Catatan Rapat",
          language: parsed.language || "Indonesia",
          speakers,
          segments,
          summary: parsed.summary || {
            overview: "",
            keyPoints: [],
            decisions: [],
            actionItems: [],
          },
        });
      } catch (summaryErr) {
        const fallback = parseDiarizedLinesFallback(sourceText);
        if (fallback.segments.length > 0) {
          res.json({
            title: `Transkrip Rapat ${new Date().toLocaleDateString("id-ID")}`,
            language: "Indonesia",
            speakers: fallback.speakers,
            segments: fallback.segments,
            summary: fallback.fallbackSummary,
          });
          return;
        }
        throw summaryErr;
      }
    } catch (err) {
      const msg = extractErrorMessage(err);
      console.error("Error in /api/meetings/finalize:", err);
      res.status(500).json({ error: msg });
    }
  });

  app.post("/api/meetings/summarize", async (req: Request, res: Response) => {
    try {
      const { transcriptText } = req.body as { transcriptText?: string };
      if (!transcriptText || transcriptText.trim().length < 5) {
        res
          .status(400)
          .json({ error: "Transkrip terlalu pendek untuk diringkas." });
        return;
      }

      try {
        const parsed = await generateSummaryOnly(transcriptText);
        res.json(parsed);
      } catch {
        const fallback = parseDiarizedLinesFallback(transcriptText);
        res.json({
          title: `Transkrip Rapat ${new Date().toLocaleDateString("id-ID")}`,
          ...fallback.fallbackSummary,
        });
      }
    } catch (err) {
      const msg = extractErrorMessage(err);
      console.error("Error in /api/meetings/summarize:", err);
      res.status(500).json({ error: msg });
    }
  });

  const server = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true });

  server.on("upgrade", (request, socket, head) => {
    const pathname = new URL(
      request.url || "/",
      `http://${request.headers.host || "localhost"}`
    ).pathname;

    if (pathname === "/ws/transcribe") {
      wss.handleUpgrade(request, socket, head, (ws) => {
        wss.emit("connection", ws, request);
      });
    }
  });

  wss.on("connection", async (clientWs: WebSocket) => {
    let liveSession: Awaited<
      ReturnType<ReturnType<typeof v1BetaAiClient>["live"]["connect"]>
    > | null = null;
    let closed = false;
    const pendingAudioChunks: string[] = [];

    try {
      const liveAi = v1BetaAiClient();
      const session = await liveAi.live.connect({
        model: "gemini-3.5-transcribe-live",
        config: {
          responseModalities: [Modality.TEXT],
          inputAudioTranscription: {
            languageCodes: [],
          },
        },
        callbacks: {
          onmessage: (message: LiveServerMessage) => {
            if (clientWs.readyState !== WebSocket.OPEN) return;
            const content = message.serverContent;
            if (content?.interimInputTranscription?.text) {
              clientWs.send(
                JSON.stringify({
                  type: "interim",
                  text: content.interimInputTranscription.text,
                })
              );
            }
            if (content?.inputTranscription?.text) {
              clientWs.send(
                JSON.stringify({
                  type: "final",
                  text: content.inputTranscription.text,
                })
              );
            }
          },
          onerror: (err: unknown) => {
            if (clientWs.readyState === WebSocket.OPEN) {
              clientWs.send(
                JSON.stringify({
                  type: "error",
                  message: extractErrorMessage(err),
                })
              );
            }
          },
          onclose: () => {
            liveSession = null;
            if (!closed && clientWs.readyState === WebSocket.OPEN) {
              clientWs.send(JSON.stringify({ type: "closed" }));
              clientWs.close();
            }
          },
        },
      });

      if (closed) {
        session.close();
        return;
      }

      liveSession = session;
      if (clientWs.readyState === WebSocket.OPEN) {
        clientWs.send(JSON.stringify({ type: "ready" }));
      }

      for (const audio of pendingAudioChunks) {
        try {
          liveSession.sendRealtimeInput({
            audio: { data: audio, mimeType: "audio/pcm;rate=16000" },
          });
        } catch {
          break;
        }
      }
      pendingAudioChunks.length = 0;
    } catch (err) {
      const msg = extractErrorMessage(err);
      console.error("Live transcription connection error:", err);
      if (clientWs.readyState === WebSocket.OPEN) {
        clientWs.send(JSON.stringify({ type: "error", message: msg }));
        clientWs.close();
      }
      return;
    }

    clientWs.on("message", (raw) => {
      try {
        const msg = JSON.parse(raw.toString()) as {
          type?: string;
          audio?: string;
        };
        if (msg.type === "ping") {
          if (clientWs.readyState === WebSocket.OPEN) {
            clientWs.send(JSON.stringify({ type: "pong" }));
          }
          return;
        }
        if (msg.type === "audio" && msg.audio) {
          if (liveSession) {
            try {
              liveSession.sendRealtimeInput({
                audio: { data: msg.audio, mimeType: "audio/pcm;rate=16000" },
              });
            } catch {
              liveSession = null;
              if (clientWs.readyState === WebSocket.OPEN) {
                clientWs.send(JSON.stringify({ type: "closed" }));
                clientWs.close();
              }
            }
          } else if (pendingAudioChunks.length < 30) {
            pendingAudioChunks.push(msg.audio);
          }
        } else if (msg.type === "flush" && liveSession) {
          try {
            liveSession.sendRealtimeInput({
              audioStreamEnd: true,
            });
          } catch {
            // Ignore flush errors on closing session
          }
        }
      } catch {
        // Ignore malformed client payloads
      }
    });

    clientWs.on("close", () => {
      closed = true;
      if (liveSession) {
        try {
          liveSession.close();
        } catch {
          // Ignore close errors
        }
        liveSession = null;
      }
    });
  });

  if (process.env.NODE_ENV !== "production") {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        ws: { server },
        hmr: process.env.DISABLE_HMR === "true" ? false : { server },
      },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), "dist");
    app.use(express.static(distPath));
    app.get("*", (_req: Request, res: Response) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  server.listen(PORT, "0.0.0.0", () => {
    console.log(`NotulaSuara server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
