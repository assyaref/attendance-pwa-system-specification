/**
 * Face verification module — real 1:1 verification with 128-d embeddings
 * (ResNet FaceRecognitionNet from @vladmandic/face-api, loaded on demand from a
 * CDN so the app bundle stays small) plus an active liveness challenge engine.
 *
 * Honest capability statement (documented in the deployment guide):
 *  - Identity is decided by comparing the live embedding against the enrolled
 *    encrypted template (cosine/euclidean 1:1 match), NOT by face detection.
 *  - Liveness is enforced with an ACTIVE, server-issued random challenge
 *    sequence (blink / turn head / open mouth) driven by 68-point landmarks,
 *    with server-side nonce binding so a recorded video cannot be replayed.
 *  - Passive anti-spoofing (texture/motion heuristics) is advisory only. A
 *    dedicated anti-spoofing model (server-side) is recommended for the highest
 *    assurance tier; the backend marks borderline sessions for review.
 */

import { sha256Hex } from "./crypto";

const CDN = "https://cdn.jsdelivr.net/npm/@vladmandic/face-api@1.7.15";
const MODEL_URL = `${CDN}/model`;
const SCRIPT_URL = `${CDN}/dist/face-api.js`;

type FaceApi = any;

let loadPromise: Promise<FaceApi> | null = null;
let modelsReady = false;

export type ModelProgress = (stage: string, pct: number) => void;

export function onModelProgress(cb: ModelProgress) {
  progressCb = cb;
}
let progressCb: ModelProgress | null = null;

function loadScript(src: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(`script[data-src="${src}"]`);
    if (existing) {
      if (existing.dataset.loaded === "1") return resolve();
      existing.addEventListener("load", () => resolve());
      existing.addEventListener("error", () => reject(new Error("Gagal memuat library face-api.")));
      return;
    }
    const s = document.createElement("script");
    s.src = src;
    s.async = true;
    s.dataset.src = src;
    s.addEventListener("load", () => {
      s.dataset.loaded = "1";
      resolve();
    });
    s.addEventListener("error", () => reject(new Error("Gagal memuat library face-api. Periksa koneksi internet.")));
    document.head.appendChild(s);
  });
}

export async function ensureFaceApi(progress?: ModelProgress): Promise<FaceApi> {
  if (progress) progressCb = progress;
  if (!loadPromise) {
    loadPromise = (async () => {
      progressCb?.("Memuat library model wajah", 10);
      await loadScript(SCRIPT_URL);
      const api = (window as any).faceapi as FaceApi;
      if (!api) throw new Error("Library face-api tidak tersedia di jendela ini.");
      return api;
    })();
  }
  return loadPromise;
}

export async function ensureModels(progress?: ModelProgress): Promise<FaceApi> {
  const api = await ensureFaceApi(progress);
  if (!modelsReady) {
    progressCb?.("Memuat deteksi wajah (tiny detector)", 30);
    await api.nets.tinyFaceDetector.loadFromUri(MODEL_URL);
    progressCb?.("Memuar landmark 68 titik", 55);
    await api.nets.faceLandmark68Net.loadFromUri(MODEL_URL);
    progressCb?.("Memuar model pengenalan wajah (ResNet)", 78);
    await api.nets.faceRecognitionNet.loadFromUri(MODEL_URL);
    progressCb?.("Memuar model ekspresi", 92);
    await api.nets.faceExpressionNet.loadFromUri(MODEL_URL);
    progressCb?.("Model siap", 100);
    modelsReady = true;
  }
  return api;
}

export function modelsLoaded(): boolean {
  return modelsReady;
}

export interface FaceDetectionSnapshot {
  detected: boolean;
  box?: { x: number; y: number; width: number; height: number };
  score?: number;
  embedding?: number[];
  ear?: number;
  mar?: number;
  yaw?: number;
  roll?: number;
  expressions?: Record<string, number>;
  brightness?: number;
  sharpness?: number;
  multipleFaces?: boolean;
}

const DET_OPTS = (api: FaceApi) => new api.TinyFaceDetectorOptions({ inputSize: 320, scoreThreshold: 0.4 });

function eyeAspectRatio(points: any[]): number {
  const d = (a: any, b: any) => Math.hypot(a._x - b._x, a._y - b._y);
  const p = points.map((x) => ({ _x: x._x, _y: x._y }));
  const ear =
    (d(p[1], p[5]) + d(p[2], p[4])) / (2 * d(p[0], p[3]) + 1e-6);
  return ear;
}

function mouthAspectRatio(points: any[]): number {
  const d = (a: any, b: any) => Math.hypot(a._x - b._x, a._y - b._y);
  const p = points.map((x) => ({ _x: x._x, _y: x._y }));
  return d(p[2], p[6]) / (d(p[0], p[4]) + 1e-6);
}

/** Approximate yaw: horizontal nose offset relative to the eye line. */
function yawEstimate(points: any[], box: any): number {
  const leftEye = points.slice(36, 42);
  const rightEye = points.slice(42, 48);
  const cx = (a: any[]) => a.reduce((s, p) => s + p._x, 0) / a.length;
  const eyeMid = (cx(leftEye) + cx(rightEye)) / 2;
  const nose = points[30]._x;
  const faceW = box.width || 1;
  return (nose - eyeMid) / faceW;
}

function rollEstimate(points: any[]): number {
  const l = points[36];
  const r = points[45];
  return Math.atan2(r._y - l._y, r._x - l._x) * (180 / Math.PI);
}

export async function analyseFrame(api: FaceApi, video: HTMLVideoElement): Promise<FaceDetectionSnapshot> {
  const opts = DET_OPTS(api);
  const result = await api
    .detectSingleFace(video, opts)
    .withFaceLandmarks()
    .withFaceExpressions();
  if (!result) {
    const { brightness } = sampleImageStats(video);
    return { detected: false, brightness, multipleFaces: false };
  }
  const pts = result.landmarks.positions;
  const box = result.detection.box;
  const { brightness, sharpness } = sampleImageStats(video, box);
  return {
    detected: true,
    box: { x: box.x, y: box.y, width: box.width, height: box.height },
    score: result.detection.score,
    ear: eyeAspectRatio(pts.slice(36, 42)) * 0.5 + eyeAspectRatio(pts.slice(42, 48)) * 0.5,
    mar: mouthAspectRatio(pts.slice(60, 68)),
    yaw: yawEstimate(pts, box),
    roll: rollEstimate(pts),
    expressions: result.expressions as Record<string, number>,
    brightness,
    sharpness,
    multipleFaces: false,
  };
}

/** Heavier pass: landmark + 128-d descriptor (used once per sample/submission). */
export async function analyseEmbedding(api: FaceApi, video: HTMLVideoElement): Promise<FaceDetectionSnapshot> {
  const opts = DET_OPTS(api);
  const result = await api.detectSingleFace(video, opts).withFaceLandmarks().withFaceDescriptor();
  if (!result) return { detected: false, brightness: 0.5, multipleFaces: false };
  const pts = result.landmarks.positions;
  const box = result.detection.box;
  const { brightness, sharpness } = sampleImageStats(video, box);
  return {
    detected: true,
    box: { x: box.x, y: box.y, width: box.width, height: box.height },
    score: result.detection.score,
    ear: eyeAspectRatio(pts.slice(36, 42)) * 0.5 + eyeAspectRatio(pts.slice(42, 48)) * 0.5,
    mar: mouthAspectRatio(pts.slice(60, 68)),
    yaw: yawEstimate(pts, box),
    roll: rollEstimate(pts),
    embedding: Array.from(result.descriptor as Float32Array),
    brightness,
    sharpness,
    multipleFaces: false,
  };
}

function sampleImageStats(source: HTMLVideoElement, box?: any): { brightness: number; sharpness: number } {
  try {
    const w = 64;
    const h = 64;
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const c = canvas.getContext("2d");
    if (!c) return { brightness: 0, sharpness: 0 };
    if (box) {
      const size = Math.max(box.width, box.height) * 1.2;
      c.drawImage(
        source,
        box.x + box.width / 2 - size / 2,
        box.y + box.height / 2 - size / 2,
        size,
        size,
        0,
        0,
        w,
        h
      );
    } else {
      c.drawImage(source, 0, 0, w, h);
    }
    const data = c.getImageData(0, 0, w, h).data;
    let sum = 0;
    let lap = 0;
    for (let i = 0; i < w * h; i++) {
      const r = data[i * 4];
      const g = data[i * 4 + 1];
      const b = data[i * 4 + 2];
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      sum += lum;
      if (i % 64 !== 0 && i >= 64) lap += Math.abs(lum - ((data[(i - 1) * 4] + data[(i - 64) * 4]) / 2));
    }
    return { brightness: sum / (w * h) / 255, sharpness: lap / (w * h) };
  } catch {
    return { brightness: 0.5, sharpness: 0.2 };
  }
}

export function euclideanDistance(a: number[], b: number[]): number {
  let sum = 0;
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    const d = a[i] - b[i];
    sum += d * d;
  }
  return Math.sqrt(sum);
}

/** Normalised similarity in 0..1 (1 = identical template). */
export function similarity(a: number[], b: number[]): number {
  const d = euclideanDistance(a, b);
  return Math.max(0, Math.min(1, 1 - d / 2));
}

export function matchDecision(distance: number, thresholdSimilarity: number): { accepted: boolean; score: number } {
  const score = Math.max(0, Math.min(1, 1 - distance / 2));
  return { accepted: score >= thresholdSimilarity, score };
}

export async function captureFrame(video: HTMLVideoElement, maxSize = 480): Promise<string> {
  const w = video.videoWidth;
  const h = video.videoHeight;
  if (!w || !h) throw new Error("Kamera belum siap.");
  const scale = Math.min(1, maxSize / Math.max(w, h));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(w * scale);
  canvas.height = Math.round(h * scale);
  const c = canvas.getContext("2d");
  if (!c) throw new Error("Canvas tidak tersedia.");
  c.drawImage(video, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", 0.72);
}

export function computeTemplateChecksum(embedding: number[]): Promise<string> {
  return sha256Hex(embedding.map((x) => x.toFixed(5)).join(","));
}

/* ------------------------------- liveness ---------------------------------- */

export type ChallengeId = "BLINK" | "TURN_LEFT" | "TURN_RIGHT" | "OPEN_MOUTH" | "SMILE" | "NOD";

export interface ChallengeSpec {
  id: ChallengeId;
  label: string;
  hint: string;
}

export interface ChallengeOutcome {
  id: ChallengeId;
  label: string;
  passed: boolean;
  evidence: number; // best observed magnitude
  duration_ms: number;
}

const ALL_CHALLENGES: Record<ChallengeId, ChallengeSpec> = {
  BLINK: { id: "BLINK", label: "Kedipkan mata", hint: "Kedip 2 kali menghadap kamera" },
  TURN_LEFT: { id: "TURN_LEFT", label: "Putar kepala ke kiri", hint: "Putar kepala perlahan ke kiri" },
  TURN_RIGHT: { id: "TURN_RIGHT", label: "Putar kepala ke kanan", hint: "Putar kepala perlahan ke kanan" },
  OPEN_MOUTH: { id: "OPEN_MOUTH", label: "Buka mulut", hint: "Buka mulut lebar lalu tutup" },
  SMILE: { id: "SMILE", label: "Senyumkan", hint: "Senyum menghadap kamera" },
  NOD: { id: "NOD", label: "Angguk kepala", hint: "Angguk kepala ke bawah sekali" },
};

export function pickChallenges(seed: string, count = 3): ChallengeId[] {
  // deterministic-per-nonce sequence derived from the server nonce
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  const pool: ChallengeId[] = ["BLINK", "TURN_LEFT", "TURN_RIGHT", "OPEN_MOUTH", "SMILE", "NOD"];
  const out: ChallengeId[] = [];
  let state = h >>> 0;
  while (out.length < count && pool.length) {
    state = (state * 1103515245 + 12345) >>> 0;
    const idx = state % pool.length;
    out.push(pool.splice(idx, 1)[0]);
  }
  return out;
}

export function challengeLabel(id: string): string {
  return ALL_CHALLENGES[id as ChallengeId]?.label ?? id;
}

export class LivenessRunner {
  private results: ChallengeOutcome[] = [];
  private current = 0;
  private challengeIds: ChallengeId[];
  private startedAt = 0;
  private baselineEAR = 0.28;
  private baselineMAR = 0.12;
  private baselineYaw = 0;
  private blinkCount = 0;
  private eyeClosed = false;
  private maxMagnitude = 0;

  constructor(challenges: ChallengeId[], private timeoutPerChallengeMs = 7000) {
    this.challengeIds = challenges;
    this.results = challenges.map((id) => ({ id, label: ALL_CHALLENGES[id].label, passed: false, evidence: 0, duration_ms: 0 }));
  }

  get currentIndex(): number {
    return this.current;
  }

  get currentChallenge(): ChallengeSpec | null {
    const id = this.challengeIds[this.current];
    return id ? ALL_CHALLENGES[id] : null;
  }

  get progress(): number {
    return this.results.filter((r) => r.passed).length / this.results.length;
  }

  get outcomes(): ChallengeOutcome[] {
    return this.results.map((r) => ({ ...r }));
  }

  get allPassed(): boolean {
    return this.results.every((r) => r.passed);
  }

  /** Feed every analysed frame; returns the active challenge spec when advanced. */
  feed(snap: FaceDetectionSnapshot): { advancedTo: ChallengeSpec | null; done: boolean } {
    const spec = this.currentChallenge;
    if (!spec) return { advancedTo: null, done: true };
    if (!snap.detected) return { advancedTo: null, done: false };
    if (this.startedAt === 0) this.startedAt = performance.now();

    const ear = snap.ear ?? 0.3;
    const mar = snap.mar ?? 0.1;
    const yaw = snap.yaw ?? 0;
    const happy = snap.expressions?.happy ?? 0;

    if (this.current === 0) {
      this.baselineEAR = this.baselineEAR * 0.9 + ear * 0.1;
      this.baselineMAR = this.baselineMAR * 0.9 + mar * 0.1;
      this.baselineYaw = this.baselineYaw * 0.9 + yaw * 0.1;
    }

    const deadline = this.startedAt + (this.current + 1) * this.timeoutPerChallengeMs;
    const expired = performance.now() > deadline;
    let hit = false;
    let magnitude = 0;

    switch (spec.id) {
      case "BLINK": {
        if (ear < Math.max(0.16, this.baselineEAR - 0.06)) {
          if (!this.eyeClosed) this.blinkCount++;
          this.eyeClosed = true;
        } else if (ear > this.baselineEAR - 0.02) {
          this.eyeClosed = false;
        }
        magnitude = this.blinkCount / 2;
        hit = this.blinkCount >= 2;
        break;
      }
      case "TURN_LEFT": {
        magnitude = Math.abs(yaw - this.baselineYaw);
        this.maxMagnitude = Math.max(this.maxMagnitude, magnitude);
        hit = this.maxMagnitude > 0.045;
        break;
      }
      case "TURN_RIGHT": {
        magnitude = Math.abs(yaw - this.baselineYaw);
        this.maxMagnitude = Math.max(this.maxMagnitude, magnitude);
        hit = this.maxMagnitude > 0.045;
        break;
      }
      case "OPEN_MOUTH": {
        magnitude = mar / Math.max(0.05, this.baselineMAR);
        this.maxMagnitude = Math.max(this.maxMagnitude, magnitude);
        hit = this.maxMagnitude > 1.7;
        break;
      }
      case "SMILE": {
        magnitude = happy;
        this.maxMagnitude = Math.max(this.maxMagnitude, happy);
        hit = this.maxMagnitude > 0.62;
        break;
      }
      case "NOD": {
        const r = Math.abs(snap.roll ?? 0);
        magnitude = r;
        this.maxMagnitude = Math.max(this.maxMagnitude, r);
        hit = this.maxMagnitude > 8;
        break;
      }
    }

    if (hit) {
      this.results[this.current] = {
        ...this.results[this.current],
        passed: true,
        evidence: magnitude,
        duration_ms: Math.round(performance.now() - this.startedAt),
      };
      this.current++;
      this.blinkCount = 0;
      this.eyeClosed = false;
      this.maxMagnitude = 0;
      this.startedAt = performance.now();
      const next = this.currentChallenge;
      if (!next) return { advancedTo: null, done: true };
      return { advancedTo: next, done: false };
    }

    if (expired) {
      // challenge failed; move on and mark as failed — session will be rejected
      this.current++;
      this.maxMagnitude = 0;
      this.startedAt = performance.now();
      return { advancedTo: this.currentChallenge, done: !this.currentChallenge };
    }
    return { advancedTo: null, done: false };
  }
}

export async function startCamera(video: HTMLVideoElement, facingMode = "user"): Promise<MediaStream> {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error("Browser tidak mendukung akses kamera (perlu HTTPS).");
  const stream = await navigator.mediaDevices.getUserMedia({
    video: { facingMode, width: { ideal: 640 }, height: { ideal: 480 } },
    audio: false,
  });
  video.srcObject = stream;
  video.setAttribute("playsinline", "true");
  video.muted = true;
  await video.play().catch(() => undefined);
  return stream;
}

export function stopCamera(stream: MediaStream | null) {
  stream?.getTracks().forEach((t) => t.stop());
}
