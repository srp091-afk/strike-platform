import { normalizeRecordingMimeType } from "@/lib/voice/sessions-utils";

const PREFERRED_RECORDING_MIME_TYPES = [
  "audio/webm;codecs=opus",
  "audio/webm",
  "audio/ogg;codecs=opus",
  "audio/mp4;codecs=mp4a.40.2",
  "audio/mp4",
] as const;

export function selectSupportedRecordingMimeType(isTypeSupported?: (mime: string) => boolean): string {
  const checker =
    isTypeSupported ??
    (typeof MediaRecorder !== "undefined" && typeof MediaRecorder.isTypeSupported === "function"
      ? (mime: string) => MediaRecorder.isTypeSupported(mime)
      : null);

  if (!checker) return "";
  for (const candidate of PREFERRED_RECORDING_MIME_TYPES) {
    try {
      if (checker(candidate)) return candidate;
    } catch {
      // игнорируем сбой проверки конкретного кодека
    }
  }
  return "";
}

export type RecordedSessionAudio = {
  blob: Blob;
  mimeType: string;
  durationSec: number;
};

/**
 * Записывает единый двусторонний трек (микрофон клиента + выходной микс ассистента)
 * через изолированный `MediaStreamAudioDestinationNode` без вывода микрофона на динамики.
 */
export class VoiceSessionRecorder {
  private recorder: MediaRecorder | null = null;
  private destination: MediaStreamAudioDestinationNode | null = null;
  private micSource: MediaStreamAudioSourceNode | null = null;
  private micGain: GainNode | null = null;
  private assistantGain: GainNode | null = null;
  private assistantNode: AudioNode | null = null;
  private chunks: BlobPart[] = [];
  private mimeType = "audio/webm";
  private startedAtMs = 0;
  private stopPromise: Promise<RecordedSessionAudio | null> | null = null;

  start(input: {
    audioContext: AudioContext;
    assistantNode: AudioNode | null;
    micStream: MediaStream;
  }): boolean {
    if (this.recorder || typeof MediaRecorder === "undefined") return false;
    try {
      const destination = input.audioContext.createMediaStreamDestination();
      const micSource = input.audioContext.createMediaStreamSource(input.micStream);
      const micGain = input.audioContext.createGain();
      micGain.gain.value = 1.0;
      micSource.connect(micGain);
      micGain.connect(destination);

      let assistantGain: GainNode | null = null;
      if (input.assistantNode) {
        assistantGain = input.audioContext.createGain();
        assistantGain.gain.value = 0.95;
        input.assistantNode.connect(assistantGain);
        assistantGain.connect(destination);
      }

      const selectedMime = selectSupportedRecordingMimeType();
      const recorder = selectedMime
        ? new MediaRecorder(destination.stream, { mimeType: selectedMime, audioBitsPerSecond: 48_000 })
        : new MediaRecorder(destination.stream, { audioBitsPerSecond: 48_000 });

      this.chunks = [];
      this.mimeType =
        normalizeRecordingMimeType(recorder.mimeType || selectedMime || "audio/webm") || "audio/webm";
      recorder.ondataavailable = (event: BlobEvent) => {
        if (event.data && event.data.size > 0) {
          this.chunks.push(event.data);
        }
      };

      recorder.start(2000);
      this.recorder = recorder;
      this.destination = destination;
      this.micSource = micSource;
      this.micGain = micGain;
      this.assistantGain = assistantGain;
      this.assistantNode = input.assistantNode;
      this.startedAtMs = Date.now();
      return true;
    } catch {
      this.cleanupGraph();
      this.recorder = null;
      return false;
    }
  }

  stop(): Promise<RecordedSessionAudio | null> {
    if (this.stopPromise) return this.stopPromise;
    const recorder = this.recorder;
    if (!recorder) return Promise.resolve(null);

    this.stopPromise = new Promise<RecordedSessionAudio | null>((resolve) => {
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        const durationSec =
          this.startedAtMs > 0 ? Math.max(0, Math.round((Date.now() - this.startedAtMs) / 1000)) : 0;
        const mime = normalizeRecordingMimeType(recorder.mimeType || this.mimeType) || "audio/webm";
        const blob = new Blob(this.chunks, { type: mime });
        this.chunks = [];
        this.recorder = null;
        this.cleanupGraph();
        resolve(blob.size > 0 ? { blob, mimeType: mime, durationSec } : null);
      };

      if (recorder.state === "inactive") {
        finish();
        return;
      }

      const timer = setTimeout(finish, 2000);
      recorder.onstop = () => {
        clearTimeout(timer);
        finish();
      };
      recorder.onerror = () => {
        clearTimeout(timer);
        finish();
      };
      try {
        recorder.stop();
      } catch {
        clearTimeout(timer);
        finish();
      }
    });

    return this.stopPromise;
  }

  dispose(): void {
    const recorder = this.recorder;
    if (recorder && recorder.state !== "inactive") {
      try {
        recorder.stop();
      } catch {
        // ignore
      }
    }
    this.recorder = null;
    this.chunks = [];
    this.cleanupGraph();
  }

  private cleanupGraph(): void {
    try {
      if (this.assistantNode && this.assistantGain) {
        this.assistantNode.disconnect(this.assistantGain);
      }
    } catch {
      // ignore
    }
    try {
      this.micSource?.disconnect();
    } catch {
      // ignore
    }
    try {
      this.micGain?.disconnect();
    } catch {
      // ignore
    }
    try {
      this.assistantGain?.disconnect();
    } catch {
      // ignore
    }
    try {
      this.destination?.disconnect();
    } catch {
      // ignore
    }
    this.micSource = null;
    this.micGain = null;
    this.assistantGain = null;
    this.assistantNode = null;
    this.destination = null;
  }
}
