import type { AudioSourceMode } from "../types/meeting";

export interface StreamStopResult {
  durationSeconds: number;
}

export interface VocalTurnSnapshot {
  speakerLabel: string;
  vocalHint: string;
}

export interface AudioInputDeviceInfo {
  deviceId: string;
  label: string;
}

export async function listAudioInputDevices(): Promise<AudioInputDeviceInfo[]> {
  if (!navigator.mediaDevices?.enumerateDevices) {
    return [];
  }
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    return devices
      .filter((d) => d.kind === "audioinput")
      .map((d, idx) => ({
        deviceId: d.deviceId,
        label: d.label?.trim() || `Perangkat Audio ${idx + 1}`,
      }));
  } catch {
    return [];
  }
}

function downsampleTo16k(
  input: Float32Array,
  inputSampleRate: number
): Float32Array {
  if (inputSampleRate === 16000) {
    return input;
  }
  const ratio = inputSampleRate / 16000;
  const outputLength = Math.floor(input.length / ratio);
  const output = new Float32Array(outputLength);
  for (let i = 0; i < outputLength; i++) {
    const start = Math.floor(i * ratio);
    const end = Math.min(Math.floor((i + 1) * ratio), input.length);
    let sum = 0;
    let count = 0;
    for (let j = start; j < end; j++) {
      sum += input[j];
      count++;
    }
    output[i] = count > 0 ? sum / count : input[start] ?? 0;
  }
  return output;
}

function float32ToInt16Base64(float32: Float32Array): string {
  const buffer = new ArrayBuffer(float32.length * 2);
  const view = new DataView(buffer);
  for (let i = 0; i < float32.length; i++) {
    const clamped = Math.max(-1, Math.min(1, float32[i]));
    view.setInt16(
      i * 2,
      clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff,
      true
    );
  }
  const bytes = new Uint8Array(buffer);
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function estimatePitchHz(samples: Float32Array, sampleRate: number): number {
  let rms = 0;
  for (let i = 0; i < samples.length; i++) {
    rms += samples[i] * samples[i];
  }
  rms = Math.sqrt(rms / samples.length);
  if (rms < 0.015) return 0;

  let zeroCrossings = 0;
  for (let i = 1; i < samples.length; i++) {
    if (
      (samples[i - 1] >= 0 && samples[i] < 0) ||
      (samples[i - 1] < 0 && samples[i] >= 0)
    ) {
      zeroCrossings++;
    }
  }
  const durationSec = samples.length / sampleRate;
  const estHz = zeroCrossings / (2 * durationSec);
  return Math.round(Math.max(85, Math.min(450, estHz)));
}

/**
 * Generates a 2-second 8kHz mono 16-bit WAV with 1-LSB sub-audible dither.
 * Playing this loop via HTMLAudioElement + MediaSession prevents mobile/desktop
 * OS power management from suspending Web Audio & WebSocket when the screen is locked.
 */
function createBackgroundKeepAliveWavUrl(): string {
  const sampleRate = 8000;
  const numSamples = sampleRate * 2;
  const dataSize = numSamples * 2;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, "data");
  view.setUint32(40, dataSize, true);

  for (let i = 0; i < numSamples; i++) {
    view.setInt16(44 + i * 2, i % 2 === 0 ? 1 : -1, true);
  }

  const blob = new Blob([buffer], { type: "audio/wav" });
  return URL.createObjectURL(blob);
}

export class MeetingAudioController {
  private sourceStreams: MediaStream[] = [];
  private pcmCtx: AudioContext | null = null;
  private mixBus: GainNode | null = null;
  private processor: ScriptProcessorNode | null = null;
  private analyser: AnalyserNode | null = null;
  private micAnalyser: AnalyserNode | null = null;
  private tabAnalyser: AnalyserNode | null = null;
  private paused = false;
  private stopped = false;
  private startedAt = 0;
  private accumulatedSeconds = 0;
  private mode: AudioSourceMode = "mic";
  private recentPitchSamples: number[] = [];
  private speakerCentroids: number[] = [];
  private lastChannel: "mic" | "tab" = "mic";
  private onPcmBase64: ((base64: string) => void) | null = null;

  // Screen-lock & background resilience handles
  private wakeLockSentinel: WakeLockSentinel | null = null;
  private keepAliveAudio: HTMLAudioElement | null = null;
  private keepAliveUrl: string | null = null;
  private keepAliveTimer: number | null = null;
  private boundVisibilityHandler: (() => void) | null = null;

  async start(
    mode: AudioSourceMode,
    onPcmBase64: (base64: string) => void,
    onExternalStop?: () => void,
    audioInputDeviceId?: string,
    ambientMic?: boolean
  ): Promise<void> {
    this.mode = mode;
    this.onPcmBase64 = onPcmBase64;
    this.paused = false;
    this.stopped = false;
    this.accumulatedSeconds = 0;
    this.recentPitchSamples = [];
    this.speakerCentroids = [];
    this.lastChannel = "mic";

    if (!navigator.mediaDevices) {
      throw new Error(
        "Browser tidak mendukung akses perangkat audio di halaman ini."
      );
    }

    const audioConstraints: MediaTrackConstraints = {
      echoCancellation: !ambientMic,
      noiseSuppression: !ambientMic,
      autoGainControl: true,
      ...(audioInputDeviceId ? { deviceId: { exact: audioInputDeviceId } } : {}),
    };

    // Create AudioContext & unlock background keep-alive audio synchronously within
    // the user click gesture before awaiting getUserMedia/getDisplayMedia dialogs.
    const pcmCtx = new AudioContext();
    this.pcmCtx = pcmCtx;
    if (pcmCtx.state === "suspended") {
      void pcmCtx.resume().catch(() => {});
    }

    try {
      const keepUrl = createBackgroundKeepAliveWavUrl();
      this.keepAliveUrl = keepUrl;
      const keepAudio = new Audio(keepUrl);
      keepAudio.loop = true;
      keepAudio.volume = 0.01;
      keepAudio.setAttribute("playsinline", "true");
      this.keepAliveAudio = keepAudio;
      void keepAudio.play().catch(() => {});
    } catch {
      // Ignore if Audio element init fails
    }

    if (mode === "mic") {
      if (!navigator.mediaDevices.getUserMedia) {
        throw new Error("Akses mikrofon tidak tersedia di browser ini.");
      }
      let micStream: MediaStream;
      try {
        micStream = await navigator.mediaDevices.getUserMedia({
          audio: audioConstraints,
        });
        this.sourceStreams.push(micStream);
      } catch (err) {
        const name = err instanceof Error ? err.name : "";
        if (name === "NotAllowedError" || name === "PermissionDeniedError") {
          throw new Error(
            "Izin mikrofon ditolak. Mohon izinkan akses mikrofon di pengaturan browser lalu coba lagi."
          );
        }
        if (name === "NotFoundError" || name === "DevicesNotFoundError") {
          throw new Error(
            "Perangkat mikrofon tidak ditemukan. Pastikan mikrofon terhubung ke perangkat Anda."
          );
        }
        if (
          name === "NotReadableError" ||
          name === "TrackStartError" ||
          name === "AbortError"
        ) {
          throw new Error(
            "Mikrofon sedang dikunci secara eksklusif oleh aplikasi panggilan lain (seperti telepon WhatsApp di HP). Gunakan browser desktop (PC/Laptop) untuk merekam panggilan WhatsApp, atau hentikan panggilan yang mengunci mikrofon."
          );
        }
        throw err;
      }

      if (pcmCtx.state === "suspended") {
        await pcmCtx.resume().catch(() => {});
      }

      const mixBus = pcmCtx.createGain();
      mixBus.gain.value = 1;
      this.mixBus = mixBus;

      const micSource = pcmCtx.createMediaStreamSource(micStream);
      micSource.connect(mixBus);
    } else {
      if (!navigator.mediaDevices.getDisplayMedia) {
        const isMobile = /Android|iPhone|iPad|iPod/i.test(
          navigator.userAgent || ""
        );
        throw new Error(
          isMobile
            ? "Browser HP (Android/iOS) memblokir situs web menangkap audio internal panggilan WhatsApp demi privasi OS. Untuk merekam panggilan WhatsApp beserta suara Anda, buka aplikasi ini di Chrome/Edge PC/Laptop bersama WhatsApp Desktop atau WhatsApp Web."
            : "Penangkapan audio WhatsApp/aplikasi tidak didukung di browser atau iframe ini. Buka aplikasi di tab Chrome/Edge penuh atau gunakan mode Mikrofon."
        );
      }

      let displayStream: MediaStream;
      try {
        const extendedOptions = {
          video: true,
          audio: {
            echoCancellation: false,
            noiseSuppression: false,
            autoGainControl: false,
          },
          systemAudio: "include",
          surfaceSwitching: "include",
          selfBrowserSurface: "exclude",
        } as DisplayMediaStreamOptions;

        try {
          displayStream =
            await navigator.mediaDevices.getDisplayMedia(extendedOptions);
        } catch (optErr) {
          const optName = optErr instanceof Error ? optErr.name : "";
          if (optName === "TypeError" || optName === "OverconstrainedError") {
            displayStream = await navigator.mediaDevices.getDisplayMedia({
              video: true,
              audio: true,
            });
          } else {
            throw optErr;
          }
        }
      } catch (err) {
        const name = err instanceof Error ? err.name : "";
        if (name === "NotAllowedError" || name === "SecurityError") {
          const inIframe =
            typeof window !== "undefined" && window.self !== window.top;
          throw new Error(
            inIframe
              ? "Penangkapan audio WhatsApp/aplikasi dibatasi oleh iframe preview atau dibatalkan. Klik 'Buka di Tab Penuh' lalu pilih 'Seluruh Layar' + centang 'Bagikan audio sistem'."
              : "Penangkapan audio WhatsApp/aplikasi dibatalkan atau izin belum diberikan."
          );
        }
        throw err;
      }

      // Disable rather than stop display video track so browsers do not terminate the capture session
      for (const videoTrack of displayStream.getVideoTracks()) {
        videoTrack.enabled = false;
      }
      const displayAudioTracks = displayStream.getAudioTracks();
      if (displayAudioTracks.length === 0) {
        displayStream.getTracks().forEach((t) => t.stop());
        throw new Error(
          'Audio aplikasi tidak ikut dibagikan. Untuk WhatsApp Desktop/aplikasi PC pilih "Seluruh Layar" & centang "Bagikan audio sistem", atau untuk WhatsApp Web pilih Tab & centang "Bagikan audio tab".'
        );
      }
      if (onExternalStop) {
        displayAudioTracks[0].addEventListener(
          "ended",
          () => {
            if (!this.stopped) {
              onExternalStop();
            }
          },
          { once: true }
        );
      }
      this.sourceStreams.push(displayStream);

      let micStream: MediaStream | null = null;
      try {
        micStream = await navigator.mediaDevices.getUserMedia({
          audio: audioConstraints,
        });
        this.sourceStreams.push(micStream);
      } catch {
        // Continue with app/system/tab audio if mic permission is not granted
      }

      if (pcmCtx.state === "suspended") {
        await pcmCtx.resume().catch(() => {});
      }

      // Mix WhatsApp/system/tab audio and local microphone directly on the same AudioContext
      // to avoid Chromium cross-context MediaStreamAudioDestination silence issues.
      const mixBus = pcmCtx.createGain();
      mixBus.gain.value = 1;
      this.mixBus = mixBus;

      const tabSource = pcmCtx.createMediaStreamSource(
        new MediaStream(displayAudioTracks)
      );
      const tabAnalyser = pcmCtx.createAnalyser();
      tabAnalyser.fftSize = 64;
      tabSource.connect(tabAnalyser);
      tabSource.connect(mixBus);
      this.tabAnalyser = tabAnalyser;

      if (micStream) {
        const micSource = pcmCtx.createMediaStreamSource(micStream);
        const micAnalyser = pcmCtx.createAnalyser();
        micAnalyser.fftSize = 64;
        micSource.connect(micAnalyser);
        micSource.connect(mixBus);
        this.micAnalyser = micAnalyser;
      } else {
        this.lastChannel = "tab";
      }
    }

    if (!this.mixBus) {
      throw new Error("Stream audio tidak tersedia.");
    }

    pcmCtx.onstatechange = () => {
      if (!this.stopped && !this.paused && pcmCtx.state !== "running") {
        pcmCtx.resume().catch(() => {});
      }
    };

    const analyser = pcmCtx.createAnalyser();
    analyser.fftSize = 64;
    analyser.smoothingTimeConstant = 0.7;
    this.analyser = analyser;

    const processor = pcmCtx.createScriptProcessor(4096, 1, 1);
    this.processor = processor;

    const muteGain = pcmCtx.createGain();
    muteGain.gain.value = 0;

    this.mixBus.connect(analyser);
    this.mixBus.connect(processor);
    processor.connect(muteGain);
    muteGain.connect(pcmCtx.destination);

    processor.onaudioprocess = (event) => {
      if (this.paused || !this.onPcmBase64) return;
      const rawChannel = event.inputBuffer.getChannelData(0);
      const resampled = downsampleTo16k(rawChannel, pcmCtx.sampleRate);

      const pitch = estimatePitchHz(resampled, 16000);
      if (pitch > 0) {
        this.recentPitchSamples.push(pitch);
        if (this.recentPitchSamples.length > 25) {
          this.recentPitchSamples.shift();
        }
      }

      if (this.mode === "tab_and_mic" && this.micAnalyser && this.tabAnalyser) {
        const micBuf = new Uint8Array(this.micAnalyser.frequencyBinCount);
        const tabBuf = new Uint8Array(this.tabAnalyser.frequencyBinCount);
        this.micAnalyser.getByteFrequencyData(micBuf);
        this.tabAnalyser.getByteFrequencyData(tabBuf);
        const micSum = micBuf.reduce((a, b) => a + b, 0);
        const tabSum = tabBuf.reduce((a, b) => a + b, 0);
        if (micSum > tabSum * 1.15 && micSum > 150) {
          this.lastChannel = "mic";
        } else if (tabSum > 150) {
          this.lastChannel = "tab";
        }
      }

      const base64 = float32ToInt16Base64(resampled);
      this.onPcmBase64(base64);
    };

    // Enable Screen Wake Lock + Background Audio Keep-Alive so transcription
    // continues uninterrupted when the screen turns off or is locked.
    await this.enableBackgroundAndLockPersistence();

    this.startedAt = Date.now();
  }

  private async requestScreenWakeLock(): Promise<void> {
    try {
      if ("wakeLock" in navigator && navigator.wakeLock) {
        this.wakeLockSentinel = await navigator.wakeLock.request("screen");
      }
    } catch {
      // WakeLock may be disallowed in some iframes or when battery saver is active;
      // background audio keep-alive below still keeps audio & WebSocket alive.
    }
  }

  private async enableBackgroundAndLockPersistence(): Promise<void> {
    await this.requestScreenWakeLock();

    try {
      if (!this.keepAliveAudio) {
        const url = createBackgroundKeepAliveWavUrl();
        this.keepAliveUrl = url;
        const audio = new Audio(url);
        audio.loop = true;
        audio.volume = 0.01;
        audio.setAttribute("playsinline", "true");
        this.keepAliveAudio = audio;
      }
      if (this.keepAliveAudio.paused) {
        await this.keepAliveAudio.play().catch(() => {});
      }

      if ("mediaSession" in navigator && navigator.mediaSession) {
        navigator.mediaSession.metadata = new MediaMetadata({
          title: "Transkrip Rapat Live Aktif",
          artist: "NotulaSuara",
          album: "Berjalan di Latar Belakang & Layar Terkunci",
        });
        navigator.mediaSession.playbackState = "playing";
      }
    } catch {
      // Ignore if MediaSession is unsupported
    }

    const ensureRunning = () => {
      if (this.stopped || this.paused) return;
      if (this.pcmCtx && this.pcmCtx.state !== "running") {
        this.pcmCtx.resume().catch(() => {});
      }
      if (this.keepAliveAudio && this.keepAliveAudio.paused) {
        this.keepAliveAudio.play().catch(() => {});
      }
      if (
        document.visibilityState === "visible" &&
        (!this.wakeLockSentinel || this.wakeLockSentinel.released)
      ) {
        void this.requestScreenWakeLock();
      }
    };

    this.boundVisibilityHandler = ensureRunning;
    document.addEventListener("visibilitychange", ensureRunning);
    window.addEventListener("focus", ensureRunning);
    this.keepAliveTimer = window.setInterval(ensureRunning, 1500);
  }

  consumeVocalTurnSnapshot(maxSpeakersHint: number | null): VocalTurnSnapshot {
    const samples =
      this.recentPitchSamples.length > 0 ? this.recentPitchSamples : [180];
    const avgPitch = Math.round(
      samples.reduce((a, b) => a + b, 0) / samples.length
    );
    this.recentPitchSamples = [];

    if (this.mode === "tab_and_mic") {
      if (this.lastChannel === "mic") {
        return {
          speakerLabel: "Pembicara 1",
          vocalHint: `Kanal Mikrofon Lokal (~${avgPitch}Hz)`,
        };
      }
      return {
        speakerLabel: "Pembicara 2",
        vocalHint: `Kanal Audio Aplikasi/Tab (~${avgPitch}Hz)`,
      };
    }

    const maxClusters =
      typeof maxSpeakersHint === "number" && maxSpeakersHint > 0
        ? maxSpeakersHint
        : 4;
    const thresholdHz = 38;

    let bestIndex = -1;
    let bestDist = Infinity;
    for (let i = 0; i < this.speakerCentroids.length; i++) {
      const dist = Math.abs(this.speakerCentroids[i] - avgPitch);
      if (dist < bestDist) {
        bestDist = dist;
        bestIndex = i;
      }
    }

    if (
      bestIndex === -1 ||
      (bestDist > thresholdHz && this.speakerCentroids.length < maxClusters)
    ) {
      this.speakerCentroids.push(avgPitch);
      bestIndex = this.speakerCentroids.length - 1;
    } else if (bestIndex >= 0) {
      this.speakerCentroids[bestIndex] = Math.round(
        this.speakerCentroids[bestIndex] * 0.75 + avgPitch * 0.25
      );
    }

    const speakerNum = bestIndex + 1;
    return {
      speakerLabel: `Pembicara ${speakerNum}`,
      vocalHint: `Profil Vokal #${speakerNum} (~${avgPitch}Hz)`,
    };
  }

  getAudioLevels(barCount = 20): number[] {
    if (!this.analyser || this.paused) {
      return Array.from({ length: barCount }, () => 0.08);
    }
    const data = new Uint8Array(this.analyser.frequencyBinCount);
    this.analyser.getByteFrequencyData(data);
    const levels: number[] = [];
    const step = Math.max(1, Math.floor(data.length / barCount));
    for (let i = 0; i < barCount; i++) {
      const val = data[Math.min(i * step, data.length - 1)] / 255;
      levels.push(Math.max(0.08, Math.min(1, val * 1.35)));
    }
    return levels;
  }

  pause(): void {
    if (this.paused) return;
    this.paused = true;
    this.accumulatedSeconds += Math.floor((Date.now() - this.startedAt) / 1000);
    if (this.keepAliveAudio && !this.keepAliveAudio.paused) {
      this.keepAliveAudio.pause();
    }
    if ("mediaSession" in navigator && navigator.mediaSession) {
      navigator.mediaSession.playbackState = "paused";
    }
  }

  resume(): void {
    if (!this.paused) return;
    this.paused = false;
    this.startedAt = Date.now();
    if (this.pcmCtx) {
      this.pcmCtx.resume().catch(() => {});
    }
    if (this.keepAliveAudio && this.keepAliveAudio.paused) {
      this.keepAliveAudio.play().catch(() => {});
    }
    if ("mediaSession" in navigator && navigator.mediaSession) {
      navigator.mediaSession.playbackState = "playing";
    }
  }

  getElapsedSeconds(): number {
    if (this.paused) {
      return this.accumulatedSeconds;
    }
    if (this.startedAt === 0) return 0;
    return (
      this.accumulatedSeconds +
      Math.floor((Date.now() - this.startedAt) / 1000)
    );
  }

  async stop(): Promise<StreamStopResult> {
    const durationSeconds = this.getElapsedSeconds();
    this.paused = true;
    this.stopped = true;
    this.cleanup();
    return { durationSeconds };
  }

  cleanup(): void {
    if (this.keepAliveTimer !== null) {
      window.clearInterval(this.keepAliveTimer);
      this.keepAliveTimer = null;
    }
    if (this.boundVisibilityHandler) {
      document.removeEventListener(
        "visibilitychange",
        this.boundVisibilityHandler
      );
      window.removeEventListener("focus", this.boundVisibilityHandler);
      this.boundVisibilityHandler = null;
    }
    if (this.wakeLockSentinel) {
      this.wakeLockSentinel.release().catch(() => {});
      this.wakeLockSentinel = null;
    }
    if (this.keepAliveAudio) {
      this.keepAliveAudio.pause();
      this.keepAliveAudio.src = "";
      this.keepAliveAudio = null;
    }
    if (this.keepAliveUrl) {
      URL.revokeObjectURL(this.keepAliveUrl);
      this.keepAliveUrl = null;
    }
    if ("mediaSession" in navigator && navigator.mediaSession) {
      navigator.mediaSession.playbackState = "none";
      navigator.mediaSession.metadata = null;
    }
    if (this.processor) {
      this.processor.disconnect();
      this.processor.onaudioprocess = null;
      this.processor = null;
    }
    if (this.analyser) {
      this.analyser.disconnect();
      this.analyser = null;
    }
    if (this.micAnalyser) {
      this.micAnalyser.disconnect();
      this.micAnalyser = null;
    }
    if (this.tabAnalyser) {
      this.tabAnalyser.disconnect();
      this.tabAnalyser = null;
    }
    if (this.mixBus) {
      this.mixBus.disconnect();
      this.mixBus = null;
    }
    if (this.pcmCtx) {
      this.pcmCtx.onstatechange = null;
      this.pcmCtx.close().catch(() => {});
      this.pcmCtx = null;
    }
    for (const stream of this.sourceStreams) {
      stream.getTracks().forEach((track) => track.stop());
    }
    this.sourceStreams = [];
    this.onPcmBase64 = null;
  }
}
