import { useCallback, useEffect, useRef, useState } from "react";
import {
  LivenessRunner,
  analyseEmbedding,
  analyseFrame,
  captureFrame,
  challengeLabel,
  ensureModels,
  startCamera,
  stopCamera,
  type FaceDetectionSnapshot,
} from "@/lib/face";
import { Badge, Button, Card, CardBody, Progress } from "@/components/ui";
import { cn } from "@/utils/cn";

export interface LivenessReport {
  verified: boolean;
  score: number;
  challenges: Array<{ id: string; label: string; passed: boolean; evidence: number }>;
  nonce: string;
  frames: number;
  duration_ms: number;
}

export interface CaptureResult {
  embedding: number[];
  quality: number;
  liveness: LivenessReport;
  evidence: string;
}

type Phase = "boot" | "camera" | "run" | "capturing" | "done" | "error";

export function FaceCapture({
  mode,
  challenges,
  nonce = "",
  samplesRequired = 5,
  onDone,
  onCancel,
}: {
  mode: "verify" | "enroll";
  challenges: string[];
  nonce?: string;
  samplesRequired?: number;
  onDone: (res: CaptureResult) => void;
  onCancel: () => void;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const runnerRef = useRef<LivenessRunner | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const cancelled = useRef(false);
  const phaseRef = useRef<Phase>("boot");
  const lastSnapRef = useRef<FaceDetectionSnapshot | null>(null);

  const [phase, setPhase] = useState<Phase>("boot");
  const [modelPct, setModelPct] = useState(0);
  const [modelStage, setModelStage] = useState("Menyiapkan model verifikasi wajah");
  const [error, setError] = useState("");
  const [snap, setSnap] = useState<FaceDetectionSnapshot | null>(null);
  const [challengeIdx, setChallengeIdx] = useState(0);
  const [challengeProgress, setChallengeProgress] = useState(0);
  const [samples, setSamples] = useState(0);
  const [frames, setFrames] = useState(0);
  const [elapsed, setElapsed] = useState(0);
  const [notice, setNotice] = useState("");

  phaseRef.current = phase;

  useEffect(() => {
    return () => {
      cancelled.current = true;
      stopCamera(streamRef.current);
    };
  }, []);

  const qualityOf = useCallback((s: FaceDetectionSnapshot, vw: number, vh: number): number => {
    if (!s.detected || !s.box) return 0;
    let q = 0.35;
    q += Math.min(0.18, (s.box.width / Math.max(1, vw)) * 0.45);
    q += (s.score ?? 0) * 0.18;
    const b = s.brightness ?? 0;
    if (b > 0.28 && b < 0.9) q += 0.14;
    else q -= 0.1;
    if ((s.sharpness ?? 0) > 6) q += 0.12;
    const cx = (s.box.x + s.box.width / 2) / Math.max(1, vw);
    const cy = (s.box.y + s.box.height / 2) / Math.max(1, vh);
    if (Math.abs(cx - 0.5) < 0.22 && cy > 0.25 && cy < 0.8) q += 0.12;
    if (s.box.width / Math.max(1, vh) < 0.12) q -= 0.15;
    return Math.max(0, Math.min(1, q));
  }, []);

  const finish = useCallback(
    async (liveness: LivenessReport) => {
      setPhase("capturing");
      setNotice("Mengambil embedding wajah 128-dimensi…");
      try {
        const api = await ensureModels();
        const video = videoRef.current!;
        const result = await analyseEmbedding(api, video);
        if (!result.detected || !result.embedding) throw new Error("Wajah tidak terdeteksi saat pengambilan embedding. Ulangi.");
        const quality = qualityOf(result, video.videoWidth, video.videoHeight);
        const evidence = await captureFrame(video, 640);
        stopCamera(streamRef.current);
        streamRef.current = null;
        setPhase("done");
        onDone({
          embedding: result.embedding,
          quality,
          liveness,
          evidence,
        });
      } catch (e) {
        stopCamera(streamRef.current);
        streamRef.current = null;
        setError((e as Error).message);
        setPhase("error");
      }
    },
    [onDone, qualityOf]
  );

  const start = useCallback(async () => {
    setPhase("boot");
    setError("");
    try {
      const api = await ensureModels((stage, pct) => {
        setModelStage(stage);
        setModelPct(pct);
      });
      if (cancelled.current) return;
      setNotice("Meminta izin kamera depan…");
      const stream = await startCamera(videoRef.current!, "user");
      streamRef.current = stream;
      setPhase("run");
      setNotice("");
      runnerRef.current = mode === "verify" ? new LivenessRunner(challenges as any) : null;
      setChallengeIdx(0);

      let last = performance.now();
      let lastEmbed = 0;
      let collected = 0;
      const startedAt = performance.now();

      while (!cancelled.current && phaseRef.current !== "done") {
        await new Promise((r) => setTimeout(r, 180));
        if (cancelled.current) break;
        const video = videoRef.current;
        if (!video || video.readyState < 2) continue;
        const s = await analyseFrame(api, video);
        setSnap(s);
        setFrames((f) => f + 1);
        const vw = video.videoWidth || 640;
        const vh = video.videoHeight || 480;
        const q = qualityOf(s, vw, vh);

        if (mode === "enroll") {
          if (q > 0.62 && s.detected && Date.now() - lastEmbed > 900) {
            const emb = await analyseEmbedding(api, video);
            if (emb.detected && emb.embedding && qualityOf(emb, vw, vh) > 0.55) {
              lastEmbed = Date.now();
              collected += 1;
              setSamples(collected);
              lastSnapRef.current = emb;
              if (collected >= samplesRequired) {
                const evidence = await captureFrame(video, 640);
                stopCamera(streamRef.current);
                streamRef.current = null;
                setPhase("done");
                onDone({
                  embedding: emb.embedding!,
                  quality: qualityOf(emb, vw, vh),
                  liveness: {
                    verified: true,
                    score: 1,
                    challenges: [],
                    nonce: "",
                    frames: frames + 1,
                    duration_ms: Math.round(performance.now() - startedAt),
                  },
                  evidence,
                });
                return;
              }
              setNotice(`${collected}/${samplesRequired} sampel wajah tersimpan. Ubah sedikit sudut kepala untuk variasi.`);
            }
          }
        } else {
          const runner = runnerRef.current;
          if (!runner) break;
          const res = runner.feed(s);
          setChallengeProgress(runner.progress);
          const idx = Math.min(runner.currentIndex, challenges.length - 1);
          setChallengeIdx(idx);
          if (res.done || runner.allPassed) {
            const outcomes = runner.outcomes;
            const passedCount = outcomes.filter((o) => o.passed).length;
            await finish({
              verified: passedCount === outcomes.length && outcomes.length > 0,
              score: passedCount / Math.max(1, outcomes.length),
              challenges: outcomes.map((o) => ({ id: o.id, label: o.label, passed: o.passed, evidence: o.evidence })),
              nonce,
              frames: frames + 1,
              duration_ms: Math.round(performance.now() - startedAt),
            });
            return;
          }
        }
        const now = performance.now();
        if (now - last > 1000) {
          setElapsed(Math.round((now - startedAt) / 1000));
          last = now;
        }
      }
    } catch (e) {
      stopCamera(streamRef.current);
      streamRef.current = null;
      setError((e as Error).message);
      setPhase("error");
    }
  }, [challenges, finish, frames, mode, nonce, onDone, qualityOf, samplesRequired]);

  const currentChallenge = challenges[challengeIdx];

  return (
    <div className="space-y-3">
      <div className="relative overflow-hidden rounded-2xl bg-slate-900">
        <video ref={videoRef} className="aspect-[4/3] w-full scale-x-[-1] object-cover sm:aspect-video" playsInline muted autoPlay />
        {snap?.detected && snap.box && (
          (() => {
            const video = videoRef.current;
            const vw = video?.videoWidth || 640;
            const vh = video?.videoHeight || 480;
            return (
              <div
                className="pointer-events-none absolute rounded-xl border-2"
                style={{
                  left: `${(1 - (snap.box!.x + snap.box!.width) / vw) * 100}%`,
                  top: `${(snap.box!.y / vh) * 100}%`,
                  width: `${(snap.box!.width / vw) * 100}%`,
                  height: `${(snap.box!.height / vh) * 100}%`,
                  borderColor: (snap.score ?? 0) > 0.55 ? "#10b981" : "#f59e0b",
                }}
              />
            );
          })()
        )}
        {phase === "boot" && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-slate-900/90 px-6 text-center">
            <p className="text-sm font-medium text-white">{modelStage}</p>
            <div className="w-full max-w-xs">
              <Progress value={modelPct / 100} />
            </div>
            <p className="max-w-xs text-[11px] leading-relaxed text-slate-300">
              Model deteksi wajah, landmark 68 titik, pengenalan wajah (128-d) dan ekspresi diunduh sekali lalu di-cache browser.
            </p>
          </div>
        )}
        {phase === "error" && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-slate-900/92 px-6 text-center">
            <p className="text-sm font-semibold text-rose-300">Verifikasi gagal dijalankan</p>
            <p className="max-w-sm text-xs text-rose-100/80">{error}</p>
            <div className="flex gap-2">
              <Button size="sm" variant="outline" onClick={onCancel}>Tutup</Button>
              <Button size="sm" onClick={start}>Coba lagi</Button>
            </div>
          </div>
        )}
        {phase === "done" && (
          <div className="absolute inset-0 flex items-center justify-center bg-slate-900/80 px-6 text-center">
            <p className="text-sm font-medium text-emerald-300">Data biometrik terkumpul. Mengirim ke backend…</p>
          </div>
        )}
        <div className="absolute left-3 top-3 flex flex-wrap gap-1.5">
          <Badge tone={snap?.detected ? "green" : "red"}>{snap?.detected ? "Wajah terdeteksi" : "Cari wajah"}</Badge>
          {mode === "enroll" && <Badge tone="indigo">Sampel {samples}/{samplesRequired}</Badge>}
          {mode === "verify" && <Badge tone="violet">Liveness {Math.round(challengeProgress * 100)}%</Badge>}
          {frames > 0 && <Badge tone="slate">{frames} frame · {elapsed}s</Badge>}
        </div>
      </div>

      {mode === "verify" && (
        <Card>
          <CardBody className="space-y-3">
            {currentChallenge ? (
              <div className="flex items-center gap-3">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-indigo-600 text-sm font-bold text-white">
                  {challengeIdx + 1}
                </span>
                <div>
                  <p className="text-sm font-semibold text-slate-900">{challengeLabel(currentChallenge)}</p>
                  <p className="text-xs text-slate-500">
                    Lakukan gerakan saat diminta — urutan dibuat server dari nonce {nonce.slice(0, 8)}…
                  </p>
                </div>
              </div>
            ) : (
              <p className="text-sm text-slate-600">Menunggu tantangan liveness…</p>
            )}
            <div className="flex flex-wrap gap-1.5">
              {challenges.map((c, i) => (
                <Badge key={c + i} tone={i < challengeIdx ? "green" : i === challengeIdx ? "indigo" : "slate"}>
                  {i < challengeIdx ? "✓ " : ""}
                  {challengeLabel(c)}
                </Badge>
              ))}
            </div>
            <Progress value={challengeProgress} tone={challengeProgress === 1 ? "green" : "indigo"} />
            <div className="grid grid-cols-2 gap-2 text-[11px] text-slate-500 sm:grid-cols-4">
              <span>Akuisisi: {(snap?.brightness ?? 0).toFixed(2)}</span>
              <span>EAR: {(snap?.ear ?? 0).toFixed(3)}</span>
              <span>Yaw: {(snap?.yaw ?? 0).toFixed(3)}</span>
              <span>Det. score: {(snap?.score ?? 0).toFixed(2)}</span>
            </div>
          </CardBody>
        </Card>
      )}

      {mode === "enroll" && (
        <Card>
          <CardBody className="space-y-2">
            <p className="text-sm font-semibold text-slate-900">Enrolment template wajah</p>
            <ul className="list-inside list-disc space-y-1 text-xs text-slate-600">
              <li>Hadir di tempat terang, wajah mengisi bingkai, tanpa topi/masker.</li>
              <li>{samplesRequired} sampel embedding diambil otomatis saat kualitas memenuhi standar.</li>
              <li>Template dienkripsi AES-256-GCM sebelum dikirim — tidak pernah disimpan sebagai teks terbuka.</li>
            </ul>
            <Progress value={samples / samplesRequired} tone={samples >= samplesRequired ? "green" : "indigo"} />
          </CardBody>
        </Card>
      )}

      {notice && <p className="rounded-xl bg-sky-50 px-3 py-2 text-xs text-sky-800">{notice}</p>}

      <div className="flex gap-2">
        {phase === "boot" || phase === "error" ? (
          <Button className="flex-1" onClick={start} disabled={phase === "boot"}>
            {phase === "boot" ? "Menyiapkan…" : "Mulai kamera"}
          </Button>
        ) : (
          <p className="flex-1 rounded-xl bg-slate-50 px-3 py-2 text-xs text-slate-500">
            Proses berjalan. Jangan tutup halaman — setiap tantangan diikat ke nonce server sehingga rekaman video tidak dapat diputar ulang.
          </p>
        )}
        <Button variant="outline" onClick={onCancel}>Batal</Button>
      </div>
    </div>
  );
}

export function FaceWarning({ className }: { className?: string }) {
  return (
    <p className={cn("rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] leading-relaxed text-amber-900", className)}>
      <strong>Batasan teknis yang dinyatakan secara jujur:</strong> verifikasi identitas memakai pencocokan embedding 1:1
      (bukan sekadar deteksi wajah), liveness diikat nonce server. Deteksi fake-GPS dan anti-spoofing pasif di browser
      bersifat heuristik — untuk assurance tertinggi gunakan model anti-spoofing di sisi server dan audit manual.
    </p>
  );
}
