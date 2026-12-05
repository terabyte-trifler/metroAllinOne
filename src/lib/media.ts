"use client";

import { authedFetch, ensureSignedIn, getClientStorage } from "./firebase-client";
import { getStoredSound } from "./client-session";
import type { PhotoFolder } from "./storage";

export interface WavRecordingSession {
  stop: () => Promise<{ base64: string; mimeType: "audio/wav"; durationMs: number }>;
  cancel: () => void;
}

function encodeMono16BitWav(samples: Float32Array, sampleRate: number): ArrayBuffer {
  const numSamples = samples.length;
  const buffer = new ArrayBuffer(44 + numSamples * 2);
  const view = new DataView(buffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, "RIFF");
  view.setUint32(4, 36 + numSamples * 2, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // byte rate
  view.setUint16(32, 2, true); // block align
  view.setUint16(34, 16, true); // bits per sample
  writeStr(36, "data");
  view.setUint32(40, numSamples * 2, true);

  let offset = 44;
  for (let i = 0; i < numSamples; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
    offset += 2;
  }
  return buffer;
}

function downsampleBuffer(
  buffer: Float32Array,
  inputSampleRate: number,
  targetSampleRate: number
): Float32Array {
  if (targetSampleRate >= inputSampleRate) {
    return buffer;
  }
  const ratio = inputSampleRate / targetSampleRate;
  const newLength = Math.round(buffer.length / ratio);
  const result = new Float32Array(newLength);
  let offsetResult = 0;
  let offsetBuffer = 0;
  while (offsetResult < result.length) {
    const nextOffsetBuffer = Math.round((offsetResult + 1) * ratio);
    let accum = 0;
    let count = 0;
    for (let i = offsetBuffer; i < nextOffsetBuffer && i < buffer.length; i++) {
      accum += buffer[i];
      count++;
    }
    result[offsetResult] = count > 0 ? accum / count : 0;
    offsetResult++;
    offsetBuffer = nextOffsetBuffer;
  }
  return result;
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const sub = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...sub);
  }
  return btoa(binary);
}

/**
 * Records microphone audio via ScriptProcessorNode, downsampled to 16 kHz mono 16-bit WAV base64 (§3.4A & §7.1).
 */
export async function startWavRecording(): Promise<WavRecordingSession> {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const audioCtx = new AudioCtx();
  const source = audioCtx.createMediaStreamSource(stream);
  const processor = audioCtx.createScriptProcessor(4096, 1, 1);
  const chunks: Float32Array[] = [];
  const startedAt = Date.now();

  processor.onaudioprocess = (e) => {
    const input = e.inputBuffer.getChannelData(0);
    chunks.push(new Float32Array(input));
  };

  source.connect(processor);
  processor.connect(audioCtx.destination);

  const cleanup = () => {
    try {
      processor.disconnect();
      source.disconnect();
    } catch {
      // ignore
    }
    for (const track of stream.getTracks()) {
      track.stop();
    }
    void audioCtx.close().catch(() => {});
  };

  return {
    stop: async () => {
      const sampleRate = audioCtx.sampleRate;
      cleanup();
      const totalLen = chunks.reduce((sum, c) => sum + c.length, 0);
      const merged = new Float32Array(totalLen);
      let offset = 0;
      for (const c of chunks) {
        merged.set(c, offset);
        offset += c.length;
      }
      const downsampled = downsampleBuffer(merged, sampleRate, 16_000);
      const wavBuffer = encodeMono16BitWav(downsampled, 16_000);
      return {
        base64: arrayBufferToBase64(wavBuffer),
        mimeType: "audio/wav",
        durationMs: Date.now() - startedAt,
      };
    },
    cancel: () => {
      cleanup();
    },
  };
}

/**
 * Resizes an image on the client to <= 1280 px JPEG quality 0.85 (§7.1).
 */
export async function resizeImageToJpeg(
  file: Blob,
  maxDim = 1280,
  quality = 0.85
): Promise<{ blob: Blob; dataUrl: string }> {
  const bitmapUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Could not decode image"));
      el.src = bitmapUrl;
    });

    const scale = Math.min(1, maxDim / Math.max(img.width, img.height, 1));
    const width = Math.max(1, Math.round(img.width * scale));
    const height = Math.max(1, Math.round(img.height * scale));

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("2D canvas unavailable");
    ctx.drawImage(img, 0, 0, width, height);

    const dataUrl = canvas.toDataURL("image/jpeg", quality);
    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error("JPEG encoding failed"))),
        "image/jpeg",
        quality
      );
    });
    return { blob, dataUrl };
  } finally {
    URL.revokeObjectURL(bitmapUrl);
  }
}

export async function uploadPhoto(
  folder: PhotoFolder,
  file: Blob
): Promise<{ path: string; dataUrl: string }> {
  const user = await ensureSignedIn();
  const { blob, dataUrl } = await resizeImageToJpeg(file, 1280, 0.85);
  const rand = Math.random().toString(36).slice(2, 8);
  const path = `${folder}/${user.uid}/${Date.now()}-${rand}.jpg`;
  const [{ ref, uploadBytes }, storage] = await Promise.all([
    import("firebase/storage"),
    getClientStorage(),
  ]);
  await uploadBytes(ref(storage, path), blob, { contentType: "image/jpeg" });
  return { path, dataUrl };
}

export async function playSpokenConfirmation(
  text: string,
  language?: string,
  voice = "Kore"
): Promise<boolean> {
  if (!text || !getStoredSound()) return false;
  try {
    const res = await authedFetch("/api/speak", {
      method: "POST",
      body: JSON.stringify({
        text: text.slice(0, 400),
        language,
        voice,
      }),
    });
    if (!res.ok) return false;
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const audio = new Audio(url);
    audio.onended = () => URL.revokeObjectURL(url);
    audio.onerror = () => URL.revokeObjectURL(url);
    await audio.play();
    return true;
  } catch {
    return false;
  }
}
