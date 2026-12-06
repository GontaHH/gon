import {
  Activity,
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Bookmark,
  ChartColumn,
  Check,
  ChevronDown,
  ChevronRight,
  CircleAlert,
  CircleCheck,
  Clock3,
  Ear,
  Ellipsis,
  Gauge,
  Headphones,
  History,
  House,
  Library,
  LoaderCircle,
  LockKeyhole,
  Menu,
  Mic,
  Pause,
  Play,
  RotateCcw,
  Search,
  Settings,
  ShieldCheck,
  SkipBack,
  SkipForward,
  Sparkles,
  Square,
  Target,
  Trash2,
  TrendingUp,
  Volume2,
  WandSparkles,
  X,
  Zap,
} from "lucide-react";
import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  BrandMark,
  ClockIcon,
  RoundDots,
  ScoreStrip,
} from "./components/common";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "./components/ui/accordion";
import {
  MarkedScript,
  PhraseCompare,
  ReviewSummary,
} from "./components/review";
import { buildDemoReview, buildReview } from "./lib/review";
import {
  deleteAllRecordings,
  loadRecording,
  saveRecording,
} from "./lib/recordings";
import { findPhraseRange } from "./lib/align";
import {
  ensureRunning,
  getAudioContext,
  loadReferenceBuffer,
  playBuffer,
  stretchedBuffer,
  unlockAudioContext,
} from "./lib/referencePlayer";
import { Badge } from "./components/ui/badge";
import { Button } from "./components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "./components/ui/dialog";
import { Input } from "./components/ui/input";
import { Progress } from "./components/ui/progress";
import { Slider } from "./components/ui/slider";
import { Switch } from "./components/ui/switch";
import {
  CATEGORIES,
  CATEGORY_COLORS,
  DEFAULT_THEME_ID,
  THEMES,
  THEME_BY_ID,
} from "./data/themes";
import { callAnalyzeStage, runAnalysisPipeline } from "./lib/api";
import {
  FEEDBACK_STATUS_LABELS,
  FOCUS_CATEGORY_LABELS,
  SOUND_CHECK_STATUS_LABELS,
  SOUND_FEATURE_LABELS,
} from "./lib/labels";
import {
  LEGACY_STORE_KEY,
  MAX_RECORDING_SECONDS,
  STORE_KEY,
  createDefaultStore,
  normalizeStore,
} from "./lib/store";
import {
  buildDemoFeedback,
  computeStats,
  convertToWav16k,
  formatClock,
  formatDateTime,
  getLatestAttempt,
  getThemeStatusLabel,
  isSamePhrase,
  normalizeWord,
  phraseContext,
} from "./lib/utils";

function markRecordingUnavailable(store, themeId, attemptId) {
  const progress = store.progress[themeId];
  if (!progress) return store;
  return {
    ...store,
    progress: {
      ...store.progress,
      [themeId]: {
        ...progress,
        attempts: progress.attempts.map((attempt) =>
          attempt.id === attemptId
            ? { ...attempt, recordingAvailable: false }
            : attempt,
        ),
      },
    },
  };
}

export default function ShadowingApp() {
  let [store, setStore] = useState(createDefaultStore),
    [hydrated, setHydrated] = useState(!1),
    [view, setView] = useState(`home`),
    [themeId, setThemeId] = useState(DEFAULT_THEME_ID),
    [menuOpen, setMenuOpen] = useState(!1),
    [toast, setToastMessage] = useState(null),
    [query, setQuery] = useState(``),
    [categoryFilter, setCategoryFilter] = useState(`すべて`),
    [levelFilter, setLevelFilter] = useState(`すべて`),
    [statusFilter, setStatusFilter] = useState(`すべて`),
    [scriptMode, setScriptMode] = useState(`en_ja`),
    [selectedFeedbackId, setSelectedFeedbackId] = useState(null),
    [playhead, setPlayhead] = useState(0),
    [isPlaying, setIsPlaying] = useState(!1),
    [speed, setSpeed] = useState(0.9),
    [loopStart, setLoopStart] = useState(null),
    [loopEnd, setLoopEnd] = useState(null),
    [recordState, setRecordState] = useState(`idle`),
    [countdown, setCountdown] = useState(3),
    [recordSeconds, setRecordSeconds] = useState(0),
    [micLevel, setMicLevel] = useState(0),
    [recordingUrl, setRecordingUrl] = useState(null),
    [recordingBlob, setRecordingBlob] = useState(null),
    [micError, setMicError] = useState(null),
    [useHeadset, setUseHeadset] = useState(!0),
    [isPreview, setIsPreview] = useState(!1),
    [canUndoDiscard, setCanUndoDiscard] = useState(!1),
    [assessProgress, setAssessProgress] = useState(0),
    [assessMessage, setAssessMessage] = useState(`音声を安全に準備しています`),
    [currentAttempt, setCurrentAttempt] = useState(null),
    [feedbackTab, setFeedbackTab] = useState(`marked`),
    [reviewAudio, setReviewAudio] = useState({}),
    // サーバーで作ったお手本音声（mp3）。Web Audio で鳴らす。読み込めなければブラウザの読み上げに切り替える
    [reference, setReference] = useState({
      themeId: null,
      ready: false,
      duration: null,
    }),
    referenceBufferRef = useRef(null),
    playbackRef = useRef(null),
    [submitError, setSubmitError] = useState(null),
    [onboardEmail, setOnboardEmail] = useState(``),
    [onboardLevel, setOnboardLevel] = useState(`Intermediate`),
    [onboardGoal, setOnboardGoal] = useState(`海外プロジェクト`),
    [consentChecked, setConsentChecked] = useState(!1),
    utteranceRef = useRef(null),
    recorderRef = useRef(null),
    streamRef = useRef(null),
    audioCtxRef = useRef(null),
    rafRef = useRef(null),
    recordTimerRef = useRef(null),
    countdownTimerRef = useRef(null),
    recordStartRef = useRef(0),
    chunksRef = useRef([]),
    levelsRef = useRef([]),
    discardedRef = useRef(null),
    submittingRef = useRef(!1),
    analysisCacheRef = useRef(null),
    toastTimerRef = useRef(null),
    progressTimerRef = useRef(null),
    navTimerRef = useRef(null),
    baseTheme = THEME_BY_ID[themeId] ?? THEME_BY_ID[DEFAULT_THEME_ID],
    referenceReady = reference.ready && reference.themeId === baseTheme.id,
    theme = useMemo(
      () =>
        referenceReady && reference.duration
          ? { ...baseTheme, duration: reference.duration }
          : baseTheme,
      [baseTheme, referenceReady, reference.duration],
    ),
    latestAttempt = getLatestAttempt(store, theme.id),
    themeAttempts = store.progress[theme.id]?.attempts ?? [],
    stats = useMemo(() => computeStats(store), [store]),
    latestFeedback = useMemo(
      () => latestAttempt?.feedback ?? [],
      [latestAttempt],
    ),
    attemptCount = store.progress[themeId]?.attempts.length ?? 0,
    showToast = useCallback((e) => {
      (setToastMessage(e),
        toastTimerRef.current && window.clearTimeout(toastTimerRef.current),
        (toastTimerRef.current = window.setTimeout(
          () => setToastMessage(null),
          3200,
        )));
    }, []);
  (useEffect(() => {
    let e = window.setTimeout(() => {
      try {
        let e =
          window.localStorage.getItem(STORE_KEY) ??
          window.localStorage.getItem(LEGACY_STORE_KEY);
        if (e) {
          let n = normalizeStore(JSON.parse(e));
          (setStore(n), setSpeed(n.settings.speed));
        }
      } catch {
        setStore(createDefaultStore());
      } finally {
        setHydrated(!0);
      }
    }, 0);
    return (
      `serviceWorker` in navigator &&
        navigator.serviceWorker.register(`/sw.js`).catch(() => void 0),
      () => window.clearTimeout(e)
    );
  }, []),
    useEffect(() => {
      hydrated && window.localStorage.setItem(STORE_KEY, JSON.stringify(store));
    }, [store, hydrated]),
    useEffect(() => {
      let e = () => {
        let e = window.location.hash.replace(/^#\/?/, ``);
        if (!e) return;
        let [t, n] = e.split(`/`);
        ([
          `home`,
          `themes`,
          `detail`,
          `practice`,
          `record`,
          `assessing`,
          `feedback`,
          `progress`,
          `settings`,
        ].includes(t) && setView(t),
          n && THEME_BY_ID[n] && setThemeId(n));
      };
      return (
        e(),
        window.addEventListener(`hashchange`, e),
        () => window.removeEventListener(`hashchange`, e)
      );
    }, []),
    useEffect(
      () => () => {
        (toastTimerRef.current && window.clearTimeout(toastTimerRef.current),
          progressTimerRef.current &&
            window.clearInterval(progressTimerRef.current),
          navTimerRef.current && window.clearTimeout(navTimerRef.current),
          (utteranceRef.current = null),
          window.speechSynthesis?.cancel());
      },
      [],
    ));
  let navigate = useCallback(
      (e, t) => {
        let n = t ?? themeId;
        (t && setThemeId(t), setView(e), setMenuOpen(!1), setSubmitError(null));
        let r = [
          `detail`,
          `practice`,
          `record`,
          `assessing`,
          `feedback`,
        ].includes(e);
        ((window.location.hash = r ? `${e}/${n}` : e),
          window.scrollTo({
            top: 0,
            behavior: `auto`,
          }));
      },
      [themeId],
    ),
    stopPlayback = useCallback(() => {
      (playbackRef.current?.handle.stop(),
        (playbackRef.current = null),
        (utteranceRef.current = null),
        typeof window < `u` &&
          `speechSynthesis` in window &&
          window.speechSynthesis.cancel(),
        setIsPlaying(!1));
    }, []),
    startPlayback = useCallback(
      (t, n) => {
        const loaded = referenceBufferRef.current;
        const ctx =
          loaded?.themeId === theme.id ? unlockAudioContext() : null;
        if (ctx) {
          playbackRef.current?.handle.stop();
          playbackRef.current = null;
          utteranceRef.current = null;
          window.speechSynthesis?.cancel();
          const rate = speed;
          const from = Math.max(0, Math.min(t, theme.duration - 0.05));
          const entry = { from, rate, ctx };
          entry.handle = playBuffer(
            ctx,
            stretchedBuffer(ctx, loaded.buffer, rate),
            {
              volume: store.settings.volume,
              offset: from / rate,
              onEnded: () => {
                if (playbackRef.current !== entry) return;
                playbackRef.current = null;
                setIsPlaying(false);
                if (loopStart === null || loopEnd === null)
                  setPlayhead(theme.duration);
                n?.();
              },
            },
          );
          playbackRef.current = entry;
          setPlayhead(from);
          setIsPlaying(true);
          return;
        }
        if (!(`speechSynthesis` in window)) {
          showToast(`このブラウザはお手本音声の再生に対応していません。`);
          return;
        }
        ((utteranceRef.current = null), window.speechSynthesis.cancel());
        let r = Math.min(0.98, Math.max(0, t / theme.duration)),
          i = Math.floor(theme.script.length * r),
          a = theme.script.lastIndexOf(` `, i),
          o = a < 0 ? 0 : a + 1,
          s = new SpeechSynthesisUtterance(theme.script.slice(o));
        ((s.lang = `en-US`),
          (s.rate = speed),
          (s.volume = store.settings.volume),
          (s.pitch = 1),
          (s.onend = () => {
            utteranceRef.current === s &&
              ((utteranceRef.current = null),
              setIsPlaying(!1),
              (loopStart === null || loopEnd === null) &&
                setPlayhead(theme.duration),
              n?.());
          }),
          (s.onerror = () => {
            utteranceRef.current === s &&
              ((utteranceRef.current = null), setIsPlaying(!1));
          }),
          (utteranceRef.current = s),
          setPlayhead(t),
          setIsPlaying(!0),
          window.speechSynthesis.speak(s));
      },
      [
        theme,
        loopStart,
        loopEnd,
        speed,
        showToast,
        store.settings.volume,
      ],
    );
  (useEffect(() => {
    if (!isPlaying) return;
    let e = window.setInterval(() => {
      const entry = playbackRef.current;
      if (entry) {
        const position =
          entry.from +
          (entry.ctx.currentTime - entry.handle.startedAt) * entry.rate;
        if (loopStart !== null && loopEnd !== null && position >= loopEnd) {
          window.setTimeout(() => startPlayback(loopStart), 0);
          setPlayhead(loopStart);
          return;
        }
        setPlayhead(Math.min(theme.duration, position));
        return;
      }
      setPlayhead((e) => {
        let t = e + 0.1 * speed;
        return loopStart !== null && loopEnd !== null && t >= loopEnd
          ? (window.setTimeout(() => startPlayback(loopStart), 0), loopStart)
          : t >= theme.duration
            ? (window.setTimeout(stopPlayback, 0), theme.duration)
            : t;
      });
    }, 100);
    return () => window.clearInterval(e);
  }, [
    theme.duration,
    isPlaying,
    loopStart,
    loopEnd,
    speed,
    startPlayback,
    stopPlayback,
  ]),
    useEffect(() => {
      let e = window.setTimeout(() => {
        (stopPlayback(),
          setPlayhead(0),
          setLoopStart(null),
          setLoopEnd(null),
          setSelectedFeedbackId(null),
          setFeedbackTab(`marked`),
          setScriptMode(attemptCount >= 2 ? `en` : `en_ja`));
      }, 0);
      return () => window.clearTimeout(e);
    }, [attemptCount, themeId, stopPlayback]));
  let togglePlayback = () => {
      isPlaying
        ? stopPlayback()
        : startPlayback(playhead >= theme.duration ? 0 : playhead);
    },
    seekTo = (e) => {
      let t = Math.max(0, Math.min(theme.duration, e));
      isPlaying ? startPlayback(t) : setPlayhead(t);
    },
    toggleLoop = () => {
      if (loopStart === null) {
        (setLoopStart(playhead),
          showToast(`A地点を ${formatClock(playhead)} に設定しました。`));
        return;
      }
      if (loopEnd === null) {
        let e = Math.max(loopStart + 1, playhead);
        (setLoopEnd(Math.min(theme.duration, e)),
          showToast(`B地点を設定しました。区間を繰り返します。`));
        return;
      }
      (setLoopStart(null),
        setLoopEnd(null),
        showToast(`区間リピートを解除しました。`));
    },
    scriptFeedbackMap = useMemo(() => {
      let e = (theme.script.match(/\S+/g) ?? []).map(normalizeWord),
        t = new Map();
      return (
        latestFeedback.forEach((n) => {
          let r = n.targetText.split(/\s+/).map(normalizeWord);
          for (let i = 0; i <= e.length - r.length; i += 1)
            if (r.every((t, n) => e[i + n] === t)) {
              r.forEach((e, r) => t.set(i + r, n));
              break;
            }
        }),
        t
      );
    }, [theme.script, latestFeedback]),
    cleanupRecording = useCallback(() => {
      (recordTimerRef.current && window.clearInterval(recordTimerRef.current),
        countdownTimerRef.current &&
          window.clearInterval(countdownTimerRef.current),
        rafRef.current && cancelAnimationFrame(rafRef.current),
        streamRef.current?.getTracks().forEach((e) => e.stop()),
        (streamRef.current = null),
        (audioCtxRef.current &&=
          (audioCtxRef.current.disconnect(), null)),
        setMicLevel(0));
    }, []);
  useEffect(() => cleanupRecording, [cleanupRecording]);
  // お手本音声をサーバーから読み込んでデコードしておく（課題が変わるたび）
  useEffect(() => {
    let cancelled = false;
    const id = baseTheme.id;
    setReference({ themeId: id, ready: false, duration: null });
    loadReferenceBuffer(id)
      .then((buffer) => {
        if (cancelled) return;
        referenceBufferRef.current = { themeId: id, buffer };
        setReference({
          themeId: id,
          ready: true,
          duration: Math.round(buffer.duration * 10) / 10,
        });
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [baseTheme.id]);
  // 0.75倍・0.9倍の音声は作るのに少し時間がかかるので、速度を選んだ時点で作っておく
  useEffect(() => {
    if (!referenceReady || Math.abs(speed - 1) < 0.01) return undefined;
    const timer = window.setTimeout(() => {
      const ctx = getAudioContext();
      const loaded = referenceBufferRef.current;
      if (ctx && loaded?.themeId === baseTheme.id)
        stretchedBuffer(ctx, loaded.buffer, speed);
    }, 200);
    return () => window.clearTimeout(timer);
  }, [referenceReady, speed, baseTheme.id]);

  // スマホ（特に iPhone）は、タップの処理の中でしか音を出し始められない。
  // 録音ボタンを押した瞬間に音声エンジンを起動しておき、カウントダウン後にお手本を鳴らせるようにする。
  function primeReferenceAudio() {
    unlockAudioContext();
    if (!referenceBufferRef.current && `speechSynthesis` in window) {
      const warmup = new SpeechSynthesisUtterance(` `);
      warmup.volume = 0;
      window.speechSynthesis.speak(warmup);
    }
  }
  // 添削画面では、この回と前回の録音を端末内（IndexedDB）から読み込んで聴き比べに使う
  const shownAttempt =
    view === `feedback` ? (currentAttempt ?? latestAttempt) : null;
  const shownAttemptId = shownAttempt?.id ?? null;
  const shownAttemptNo = shownAttempt?.attemptNo ?? null;
  const previousAttemptId =
    shownAttemptNo === null
      ? null
      : (themeAttempts.find((item) => item.attemptNo === shownAttemptNo - 1)
          ?.id ?? null);
  useEffect(() => {
    if (!shownAttemptId) return undefined;
    let cancelled = false;
    const urls = [];
    Promise.all([
      loadRecording(shownAttemptId),
      previousAttemptId ? loadRecording(previousAttemptId) : null,
    ]).then(([own, before]) => {
      if (cancelled) return;
      const url = own ? URL.createObjectURL(own) : null;
      const previousUrl = before ? URL.createObjectURL(before) : null;
      urls.push(url, previousUrl);
      setReviewAudio({
        attemptId: shownAttemptId,
        url,
        previousId: previousAttemptId,
        previousUrl,
      });
    });
    return () => {
      cancelled = true;
      urls.filter(Boolean).forEach((url) => URL.revokeObjectURL(url));
    };
  }, [shownAttemptId, previousAttemptId]);
  let stopRecording = useCallback(() => {
      stopPlayback();
      let e = recorderRef.current;
      (e && e.state !== `inactive` && e.stop(),
        setRecordSeconds((Date.now() - recordStartRef.current) / 1e3),
        cleanupRecording());
    }, [cleanupRecording, stopPlayback]),
    startRecording = async () => {
      primeReferenceAudio();
      (stopPlayback(),
        setMicError(null),
        setSubmitError(null),
        setIsPreview(!1),
        setRecordState(`requesting`));
      try {
        if (
          !navigator.mediaDevices?.getUserMedia ||
          !(`MediaRecorder` in window)
        )
          throw Error(`unsupported`);
        let e = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: !0,
            noiseSuppression: !0,
            autoGainControl: !0,
          },
        });
        streamRef.current = e;
        let t = [`audio/mp4`, `audio/webm;codecs=opus`, `audio/webm`].find(
            (e) => MediaRecorder.isTypeSupported(e),
          ),
          n = new MediaRecorder(
            e,
            t
              ? {
                  mimeType: t,
                }
              : void 0,
          );
        ((recorderRef.current = n),
          (chunksRef.current = []),
          (levelsRef.current = []),
          (n.ondataavailable = (e) => {
            e.data.size > 0 && chunksRef.current.push(e.data);
          }),
          (n.onstop = () => {
            let e = new Blob(chunksRef.current, {
                type: n.mimeType || `audio/webm`,
              }),
              t = URL.createObjectURL(e);
            (setRecordingBlob(e),
              setRecordingUrl(t),
              setRecordState(`review`),
              (recorderRef.current = null));
          }));
        try {
          let t = getAudioContext(),
            r = t.createAnalyser(),
            source = t.createMediaStreamSource(e);
          ((r.fftSize = 256),
            source.connect(r),
            (audioCtxRef.current = source));
          let i = new Uint8Array(r.frequencyBinCount),
            a = () => {
              r.getByteFrequencyData(i);
              let e = i.reduce((e, t) => e + t, 0) / i.length,
                t = Math.min(1, e / 90);
              (setMicLevel(t),
                n.state === `recording` && levelsRef.current.push(t),
                (rafRef.current = requestAnimationFrame(a)));
            };
          a();
        } catch {}
        (setRecordState(`countdown`), setCountdown(3), setPlayhead(0));
        // マイク開始で止まることがある音声エンジンを動かし直し、お手本の読み込みを待つ
        await ensureRunning(getAudioContext());
        await Promise.race([
          loadReferenceBuffer(theme.id)
            .then((buffer) => {
              referenceBufferRef.current = { themeId: theme.id, buffer };
            })
            .catch(() => undefined),
          new Promise((resolve) => window.setTimeout(resolve, 2500)),
        ]);
        if (streamRef.current !== e) return;
        let r = 3;
        countdownTimerRef.current = window.setInterval(() => {
          (--r,
            r <= 0
              ? (countdownTimerRef.current &&
                  window.clearInterval(countdownTimerRef.current),
                n.start(250),
                (recordStartRef.current = Date.now()),
                setRecordSeconds(0),
                setRecordState(`recording`),
                startPlayback(0),
                (recordTimerRef.current = window.setInterval(() => {
                  setRecordSeconds((Date.now() - recordStartRef.current) / 1e3);
                }, 100)))
              : setCountdown(r));
        }, 850);
      } catch (e) {
        (cleanupRecording(),
          setRecordState(`idle`),
          setMicError(
            e instanceof DOMException && e.name === `NotAllowedError`
              ? `マイクが許可されていません。ブラウザのサイト設定からマイクを許可してください。`
              : `この環境ではマイクを開始できません。NetlifyのHTTPSサイトで開くか、評価プレビューをご利用ください。`,
          ));
      }
    },
    discardRecording = () => {
      (stopPlayback(),
        recordingBlob &&
          recordingUrl &&
          ((discardedRef.current = {
            blob: recordingBlob,
            url: recordingUrl,
            duration: recordSeconds,
          }),
          setCanUndoDiscard(!0),
          window.setTimeout(() => {
            discardedRef.current?.url === recordingUrl &&
              (URL.revokeObjectURL(recordingUrl),
              (discardedRef.current = null),
              setCanUndoDiscard(!1));
          }, 5e3)),
        setRecordingBlob(null),
        setRecordingUrl(null),
        setIsPreview(!1),
        setRecordSeconds(0),
        setRecordState(`idle`),
        showToast(`録音を破棄しました。5秒間は元に戻せます。`));
    },
    undoDiscard = () => {
      let e = discardedRef.current;
      e &&
        (setRecordingBlob(e.blob),
        setRecordingUrl(e.url),
        setRecordSeconds(e.duration),
        setRecordState(`review`),
        setCanUndoDiscard(!1),
        (discardedRef.current = null));
    },
    startPreview = () => {
      (stopPlayback(),
        cleanupRecording(),
        setRecordState(`review`),
        setIsPreview(!0),
        setRecordSeconds(theme.duration + 0.4),
        setRecordingBlob(null),
        setRecordingUrl(null),
        setMicError(null),
        showToast(`評価プレビューを開始します。学習履歴には保存されません。`));
    },
    saveAttempt = useCallback(
      (analysis) => {
        const pastAttempts = (store.progress[theme.id]?.attempts ?? []).filter(
          (attempt) => !attempt.isDemo,
        );
        const previousAttempt = pastAttempts.at(-1);
        const attemptNo = pastAttempts.length + 1;
        const scores = analysis?.scores ?? {
          accuracy: Math.min(92, 72 + attemptNo * 5),
          fluency: Math.min(90, 68 + attemptNo * 5),
          completeness: Math.min(100, 96 + attemptNo),
          prosody: Math.min(88, 65 + attemptNo * 5),
        };
        // 前回の同じ語句と比べて「改善」「継続」を判定する（AI の判定があればそちらを優先）
        const previousResult = (item) =>
          (analysis?.previousResults ?? []).find((result) =>
            isSamePhrase(result.targetText, item.targetText),
          )?.result;
        const feedback = analysis
          ? analysis.feedback.map((item, index) => {
              const before = previousAttempt?.feedback.find((prev) =>
                isSamePhrase(prev.targetText, item.targetText),
              );
              const aiResult = previousResult(item);
              const status =
                item.type === `GOOD`
                  ? before?.type === `IMPROVE` || aiResult === `improved`
                    ? `improved`
                    : before?.type === `GOOD`
                      ? `stable`
                      : `new`
                  : before?.type === `IMPROVE` || aiResult === `continued`
                    ? `continued`
                    : `new`;
              return {
                ...item,
                id: `${theme.id}-${attemptNo}-${item.type.toLowerCase()}-${index}`,
                status,
              };
            })
          : buildDemoFeedback(theme, attemptNo);
        const review = analysis
          ? buildReview(theme.script, analysis)
          : buildDemoReview(theme, attemptNo);
        const demoFocus = theme.focus?.[attemptNo % (theme.focus.length || 1)];
        const attempt = {
          id: `attempt-${theme.id}-${Date.now()}`,
          attemptNo,
          submittedAt: new Date().toISOString(),
          duration: recordSeconds || theme.duration,
          scores,
          feedback,
          transcript: analysis?.transcript,
          soundChecks: analysis?.soundChecks,
          review,
          coachComment: analysis?.coachComment ?? null,
          nextFocus:
            analysis?.nextFocus ??
            (demoFocus
              ? {
                  targetText: demoFocus.phrase,
                  label: demoFocus.label,
                  tip: demoFocus.tip,
                }
              : null),
          previousResults: (analysis?.previousResults ?? []).slice(0, 6),
          recordingAvailable: !!recordingBlob,
          isDemo: isPreview,
        };
        if (!isPreview && recordingBlob) {
          saveRecording(attempt.id, theme.id, recordingBlob).then((saved) => {
            if (!saved) {
              setStore((current) =>
                markRecordingUnavailable(current, theme.id, attempt.id),
              );
            }
          });
        }
        setCurrentAttempt(attempt);
        if (!isPreview) {
          setStore((current) => {
            const progress = current.progress[theme.id] ?? { attempts: [] };
            const mastered =
              attemptNo >= 4 &&
              scores.accuracy >= 80 &&
              scores.fluency >= 75 &&
              scores.completeness >= 95 &&
              scores.prosody >= 70;
            return {
              ...current,
              progress: {
                ...current.progress,
                [theme.id]: {
                  attempts: [...progress.attempts, attempt],
                  mastered,
                },
              },
            };
          });
        }
        submittingRef.current = false;
        setAssessProgress(100);
        setAssessMessage(
          isPreview
            ? `評価画面のプレビューを準備しました`
            : `フィードバックを学習履歴へ保存しました`,
        );
        navTimerRef.current = window.setTimeout(
          () => navigate(`feedback`, theme.id),
          450,
        );
      },
      [
        theme,
        isPreview,
        navigate,
        recordSeconds,
        recordingBlob,
        store.progress,
      ],
    ),
    submitRecording = async () => {
      if (submittingRef.current) return;
      if (!isPreview && recordSeconds < 3) {
        setSubmitError(
          `録音が3秒未満です。全文を通常の声量で録音してください。`,
        );
        return;
      }
      if (!isPreview && recordSeconds > MAX_RECORDING_SECONDS) {
        setSubmitError(
          `録音は90秒以内で提出してください。必要な範囲をもう一度録音してください。`,
        );
        return;
      }
      if (!isPreview && !recordingBlob) {
        setSubmitError(
          `提出する録音を確認できませんでした。もう一度録音してください。`,
        );
        return;
      }
      let t = levelsRef.current,
        n = t.length ? t.reduce((e, t) => e + t, 0) / t.length : 0.25;
      if (!isPreview && n < 0.015) {
        setSubmitError(
          `音量が小さすぎる可能性があります。端末を20〜30cmに近づけ、もう一度録音してください。`,
        );
        return;
      }
      ((submittingRef.current = !0),
        setAssessProgress(6),
        setAssessMessage(`音声を安全に準備しています`),
        navigate(`assessing`, theme.id));
      let r = 6;
      if (
        (isPreview &&
          (progressTimerRef.current = window.setInterval(() => {
            ((r = Math.min(94, r + Math.max(2, Math.round((96 - r) / 7)))),
              setAssessProgress(r),
              setAssessMessage(
                r < 36
                  ? `録音品質を確認しています`
                  : r < 72
                    ? `AIが発音とリズムを聴き取っています`
                    : `Good 3件・Improve 3件を整理しています`,
              ));
          }, 320)),
        isPreview)
      ) {
        navTimerRef.current = window.setTimeout(() => {
          (progressTimerRef.current &&
            window.clearInterval(progressTimerRef.current),
            saveAttempt());
        }, 3200);
        return;
      }
      try {
        setAssessMessage(`録音をAI解析用に変換しています`);
        let r = await convertToWav16k(recordingBlob),
          o = t.length ? t.reduce((e, t) => e + (t - n) ** 2, 0) / t.length : 0,
          s = Math.max(0.018, n * 0.42),
          c = t.length ? t.filter((e) => e >= s).length / t.length : 0,
          l = new FormData();
        (l.set(`audio`, r, `shadowing.wav`),
          l.set(`themeId`, theme.id),
          l.set(`duration`, recordSeconds.toFixed(2)),
          l.set(
            `attemptNo`,
            String(
              (store.progress[theme.id]?.attempts ?? []).filter(
                (e) => !e.isDemo,
              ).length + 1,
            ),
          ),
          l.set(
            `acousticStats`,
            JSON.stringify({
              averageLevel: Number(n.toFixed(4)),
              activeSpeechRatio: Number(c.toFixed(4)),
              levelVariation: Number(Math.sqrt(o).toFixed(4)),
            }),
          ),
          l.set(
            `previousPoints`,
            JSON.stringify(
              (getLatestAttempt(store, theme.id)?.feedback ?? [])
                .filter((item) => item.type === `IMPROVE`)
                .map(({ targetText, label, observation }) => ({
                  targetText,
                  label,
                  observation,
                })),
            ),
          ),
          (!analysisCacheRef.current ||
            analysisCacheRef.current.blob !== recordingBlob ||
            analysisCacheRef.current.themeId !== theme.id) &&
            (analysisCacheRef.current = {
              blob: recordingBlob,
              themeId: theme.id,
              cache: {},
            }));
        let u = await runAnalysisPipeline(
          analysisCacheRef.current.cache,
          (e, t) => {
            let n = e === `audio` ? l : new FormData();
            return (t && n.set(`ticket`, t), callAnalyzeStage(e, n));
          },
          (e, t) => {
            (setAssessProgress(e), setAssessMessage(t));
          },
        );
        if (
          !u ||
          !u.scores ||
          !Array.isArray(u.feedback) ||
          u.feedback.length !== 6 ||
          !Array.isArray(u.soundChecks) ||
          u.soundChecks.length !== 5
        )
          throw Error(
            `AIの評価結果を確認できませんでした。もう一度お試しください。`,
          );
        (progressTimerRef.current &&
          window.clearInterval(progressTimerRef.current),
          saveAttempt(u),
          (analysisCacheRef.current = null));
      } catch (e) {
        (progressTimerRef.current &&
          window.clearInterval(progressTimerRef.current),
          (submittingRef.current = !1),
          setAssessProgress(0),
          navigate(`record`, theme.id),
          setSubmitError(
            e instanceof DOMException && e.name === `AbortError`
              ? `AI解析が時間内に完了しませんでした。通信を確認して、もう一度提出してください。`
              : e instanceof Error
                ? e.message
                : `AI解析中に問題が発生しました。もう一度お試しください。`,
          ));
      }
    },
    toggleBookmark = (e) => {
      setStore((t) => ({
        ...t,
        bookmarks: t.bookmarks.includes(e)
          ? t.bookmarks.filter((t) => t !== e)
          : [...t.bookmarks, e],
      }));
    },
    toggleAcknowledge = (e) => {
      (setCurrentAttempt(
        (t) =>
          t && {
            ...t,
            feedback: t.feedback.map((t) =>
              t.id === e
                ? {
                    ...t,
                    acknowledged: !t.acknowledged,
                  }
                : t,
            ),
          },
      ),
        setStore((t) => {
          let n = t.progress[theme.id];
          return n
            ? {
                ...t,
                progress: {
                  ...t.progress,
                  [theme.id]: {
                    ...n,
                    attempts: n.attempts.map((t, r) =>
                      r === n.attempts.length - 1
                        ? {
                            ...t,
                            feedback: t.feedback.map((t) =>
                              t.id === e
                                ? {
                                    ...t,
                                    acknowledged: !t.acknowledged,
                                  }
                                : t,
                            ),
                          }
                        : t,
                    ),
                  },
                },
              }
            : t;
        }),
        setCurrentAttempt(
          (t) =>
            t && {
              ...t,
              feedback: t.feedback.map((t) =>
                t.id === e
                  ? {
                      ...t,
                      acknowledged: !t.acknowledged,
                    }
                  : t,
              ),
            },
        ));
    },
    filteredThemes = useMemo(() => {
      let t = query.trim().toLowerCase();
      return THEMES.filter((n) => {
        let r =
            !t ||
            `${n.titleJa} ${n.titleEn} ${n.summary}`.toLowerCase().includes(t),
          i = categoryFilter === `すべて` || n.category === categoryFilter,
          a = levelFilter === `すべて` || n.level === levelFilter,
          o = store.progress[n.id]?.attempts.length ?? 0,
          s = store.progress[n.id]?.mastered
            ? `修了`
            : o > 0
              ? `進行中`
              : `未着手`;
        return r && i && a && (statusFilter === `すべて` || statusFilter === s);
      });
    }, [categoryFilter, levelFilter, statusFilter, query, store.progress]),
    NAV_ITEMS = [
      {
        view: `home`,
        label: `ホーム`,
        icon: House,
      },
      {
        view: `themes`,
        label: `テーマ`,
        icon: Library,
      },
      {
        view: `progress`,
        label: `学習実績`,
        icon: ChartColumn,
      },
      {
        view: `settings`,
        label: `設定`,
        icon: Settings,
      },
    ],
    renderThemeCard = (t, n = !1) => {
      let r = store.progress[t.id]?.attempts.length ?? 0,
        i = getThemeStatusLabel(store, t.id),
        a = store.bookmarks.includes(t.id);
      return (
        <article
          key={t.id}
          className={`theme-card ${n ? `theme-card-compact` : ``}`}
        >
          <button
            className="theme-card-main"
            onClick={() => navigate(`detail`, t.id)}
            aria-label={`${t.titleJa}を開く`}
          >
            <div
              className="theme-art"
              style={{
                "--theme-color": t.color,
              }}
              aria-hidden="true"
            >
              <span className="art-ring art-ring-one" />
              <span className="art-ring art-ring-two" />
              <span className="art-bars">
                <i />
                <i />
                <i />
                <i />
                <i />
              </span>
              <span className="theme-number">
                {String(THEMES.indexOf(t) + 1).padStart(2, `0`)}
              </span>
              {r > 0 && <span className="art-status">{i}</span>}
            </div>
            <div className="theme-card-copy">
              <div className="theme-card-kicker">
                <span
                  style={{
                    color: CATEGORY_COLORS[t.category],
                  }}
                >
                  {t.category}
                </span>
                <span>{t.level}</span>
              </div>
              <h3>{t.titleJa}</h3>
              <p className="theme-title-en">{t.titleEn}</p>
              {!n && <p className="theme-summary">{t.summary}</p>}
              <div className="theme-meta">
                <span>
                  <Clock3 size={14} />
                  {` 約`}
                  {t.minutes}分
                </span>
                <span>
                  <Gauge size={14} />
                  {` `}
                  {t.wpm}
                  {` WPM`}
                </span>
                <span>{t.accent}</span>
              </div>
              {r > 0 && <RoundDots count={r} />}
            </div>
          </button>
          <button
            className={`bookmark-button ${a ? `is-bookmarked` : ``}`}
            onClick={() => toggleBookmark(t.id)}
            aria-label={a ? `ブックマークを外す` : `ブックマークする`}
            aria-pressed={a}
          >
            <Bookmark size={18} fill={a ? `currentColor` : `none`} />
          </button>
        </article>
      );
    },
    renderHome = () => {
      let t =
          (stats.latestAttempt
            ? THEME_BY_ID[stats.latestAttempt.themeId]
            : null) ?? THEMES[0],
        r = store.progress[t.id]?.attempts ?? [],
        i = r.at(-1),
        a =
          stats.averageImprovement === null
            ? `—`
            : (stats.averageImprovement >= 0 ? `+` : ``) +
              stats.averageImprovement;
      return (
        <div className="page-stack home-page">
          <section className="welcome-row">
            <div>
              <p className="eyebrow">{hydrated ? stats.todayLabel : `TODAY`}</p>
              <h1>おはようございます。</h1>
              <p>
                {stats.allAttempts.length > 0
                  ? `前回の気づきを、今日の音に変えましょう。`
                  : `最初のテーマを選んで、4回のループを始めましょう。`}
              </p>
            </div>
            <div className="streak-chip">
              <Zap size={17} fill="currentColor" />
              <span>
                <strong>{stats.streak}</strong>
                {` `}
                {stats.streak === 1 ? `day` : `days`}
              </span>
            </div>
          </section>
          <section className="continue-card">
            <div className="continue-visual" aria-hidden="true">
              <span className="continue-orbit orbit-one" />
              <span className="continue-orbit orbit-two" />
              <span className="continue-wave">
                {[14, 28, 46, 32, 66, 40, 76, 52, 34, 58, 30, 18].map(
                  (e, t) => (
                    <i
                      key={t}
                      style={{
                        height: e,
                      }}
                    />
                  ),
                )}
              </span>
            </div>
            <div className="continue-body">
              <div className="continue-topline">
                <Badge className="soft-badge">
                  {i ? `今日の続き` : `最初のおすすめ`}
                </Badge>
                <span>
                  {i
                    ? `前回：` + formatDateTime(i.submittedAt)
                    : `学習履歴はまだありません`}
                </span>
              </div>
              <p className="continue-category">{t.category}</p>
              <h2>{t.titleJa}</h2>
              <p className="theme-title-en">{t.titleEn}</p>
              <div className="continue-progress-row">
                <RoundDots count={r.length} />
                <strong>
                  {`次は `}
                  {r.length + 1}回目
                </strong>
              </div>
              {i && (
                <div className="focus-preview">
                  <span className="focus-preview-icon">
                    <Target size={17} />
                  </span>
                  <div>
                    <small>今回の重点</small>
                    <strong>
                      {i.feedback.find((e) => e.type === `IMPROVE`)?.targetText}
                    </strong>
                    <p>語の強弱差と、句全体のリズムを意識します。</p>
                  </div>
                </div>
              )}
              <Button
                className="primary-cta"
                onClick={() => navigate(`practice`, t.id)}
              >
                {r.length + 1}
                {`回目をはじめる `}
                <ArrowRight />
              </Button>
            </div>
          </section>
          <section className="metric-grid" aria-label="今週の学習実績">
            <article>
              <span className="metric-icon teal">
                <ClockIcon />
              </span>
              <div>
                <strong>{stats.weeklyStudyDays}</strong>
                <small>/ 4日</small>
              </div>
              <p>今週の練習日</p>
            </article>
            <article>
              <span className="metric-icon orange">
                <Mic size={18} />
              </span>
              <div>
                <strong>{stats.currentWeekAttempts.length}</strong>
                <small>回</small>
              </div>
              <p>今週の正式提出</p>
            </article>
            <article>
              <span className="metric-icon violet">
                <TrendingUp size={18} />
              </span>
              <div>
                <strong>{a}</strong>
                {stats.averageImprovement !== null && <small>pt</small>}
              </div>
              <p>平均改善幅</p>
            </article>
            <article>
              <span className="metric-icon blue">
                <CircleCheck size={18} />
              </span>
              <div>
                <strong>{stats.resolvedCount}</strong>
                <small>件</small>
              </div>
              <p>解決した指摘</p>
            </article>
          </section>
          <section className="section-block">
            <div className="section-heading">
              <div>
                <p className="eyebrow">RECOMMENDED FOR YOU</p>
                <h2>次に取り組むテーマ</h2>
              </div>
              <Button
                variant="ghost"
                className="text-link"
                onClick={() => navigate(`themes`)}
              >
                {`すべて見る `}
                <ArrowRight />
              </Button>
            </div>
            <div className="theme-carousel">
              {[THEMES[4], THEMES[0], THEMES[13]].map((e) =>
                renderThemeCard(e, !0),
              )}
            </div>
          </section>
        </div>
      );
    },
    renderThemes = () => (
      <div className="page-stack themes-page">
        <header className="page-heading split-heading">
          <div>
            <p className="eyebrow">
              {THEMES.length}
              {` SHORT LESSONS`}
            </p>
            <h1>テーマを探す</h1>
            <p>いま使いたい英語から、1テーマ約12分で練習できます。</p>
          </div>
          <div className="library-count">
            <strong>{filteredThemes.length}</strong>
            <span>themes</span>
          </div>
        </header>
        <section className="filter-panel" aria-label="テーマの絞り込み">
          <div className="search-wrap">
            <Search size={19} />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="テーマ名・キーワードで検索"
              aria-label="テーマを検索"
            />
            {query && (
              <button onClick={() => setQuery(``)} aria-label="検索をクリア">
                <X size={17} />
              </button>
            )}
          </div>
          <div className="filter-row">
            <label>
              <span>カテゴリ</span>
              <select
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value)}
              >
                <option>すべて</option>
                {CATEGORIES.map((e) => (
                  <option key={e}>{e}</option>
                ))}
              </select>
            </label>
            <label>
              <span>難易度</span>
              <select
                value={levelFilter}
                onChange={(e) => setLevelFilter(e.target.value)}
              >
                <option>すべて</option>
                <option>Basic</option>
                <option>Intermediate</option>
                <option>Advanced</option>
              </select>
            </label>
            <label>
              <span>進捗</span>
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
              >
                <option>すべて</option>
                <option>未着手</option>
                <option>進行中</option>
                <option>修了</option>
              </select>
            </label>
          </div>
          <div className="category-chips scrollbar-none">
            <button
              className={categoryFilter === `すべて` ? `is-active` : ``}
              onClick={() => setCategoryFilter(`すべて`)}
            >
              すべて
            </button>
            {CATEGORIES.map((e) => (
              <button
                key={e}
                className={categoryFilter === e ? `is-active` : ``}
                onClick={() => setCategoryFilter(e)}
              >
                <span
                  style={{
                    background: CATEGORY_COLORS[e],
                  }}
                />
                {e}
              </button>
            ))}
          </div>
        </section>
        {filteredThemes.length ? (
          <section className="theme-grid">
            {filteredThemes.map((e) => renderThemeCard(e))}
          </section>
        ) : (
          <section className="empty-state">
            <Search size={28} />
            <h2>条件に合うテーマがありません</h2>
            <p>検索語または絞り込み条件を変更してください。</p>
            <Button
              variant="outline"
              onClick={() => {
                (setQuery(``),
                  setCategoryFilter(`すべて`),
                  setLevelFilter(`すべて`),
                  setStatusFilter(`すべて`));
              }}
            >
              条件をリセット
            </Button>
          </section>
        )}
      </div>
    ),
    renderDetail = () => {
      let t = themeAttempts.length;
      return (
        <div className="detail-page">
          <button className="back-link" onClick={() => navigate(`themes`)}>
            <ArrowLeft />
            {` テーマ一覧へ`}
          </button>
          <section
            className="detail-hero"
            style={{
              "--theme-color": theme.color,
            }}
          >
            <div className="detail-hero-copy">
              <div className="detail-kicker">
                <span>{theme.category}</span>
                <span>{theme.level}</span>
                <span>{theme.accent}</span>
              </div>
              <h1>{theme.titleJa}</h1>
              <p className="detail-title-en">{theme.titleEn}</p>
              <p className="detail-summary">{theme.summary}</p>
              <div className="detail-meta">
                <span>
                  <Clock3 />
                  {` 約`}
                  {theme.minutes}分
                </span>
                <span>
                  <Gauge />
                  {` `}
                  {theme.wpm}
                  {` WPM`}
                </span>
                <span>
                  <Volume2 />
                  {` 約`}
                  {theme.duration}秒
                </span>
              </div>
              <div className="detail-actions">
                <Button
                  className="primary-cta"
                  onClick={() => navigate(`practice`, theme.id)}
                >
                  {t ? `${t + 1}回目を続ける` : `このテーマをはじめる`}
                  {` `}
                  <ArrowRight />
                </Button>
                <Button
                  variant="outline"
                  className="round-button"
                  onClick={() => toggleBookmark(theme.id)}
                >
                  <Bookmark
                    fill={
                      store.bookmarks.includes(theme.id)
                        ? `currentColor`
                        : `none`
                    }
                  />
                  {store.bookmarks.includes(theme.id) ? `保存済み` : `保存`}
                </Button>
              </div>
            </div>
            <div className="detail-art" aria-hidden="true">
              <span className="detail-disc disc-one" />
              <span className="detail-disc disc-two" />
              <span className="detail-lines">
                {[32, 56, 82, 44, 70, 28, 64, 48].map((e, t) => (
                  <i
                    key={t}
                    style={{
                      height: e,
                    }}
                  />
                ))}
              </span>
              <span className="detail-art-label">
                SHADOW
                <br />
                LOOP
              </span>
            </div>
          </section>
          <div className="detail-content-grid">
            <main className="detail-main">
              <section className="content-card">
                <div className="card-heading">
                  <BookOpen />
                  <div>
                    <p className="eyebrow">SCRIPT PREVIEW</p>
                    <h2>教材スクリプト</h2>
                  </div>
                </div>
                <p className="script-preview">{theme.script}</p>
                <details className="translation-details">
                  <summary>
                    {`日本語訳を見る `}
                    <ChevronDown />
                  </summary>
                  <p>{theme.translation}</p>
                </details>
              </section>
              <section className="content-card">
                <div className="card-heading">
                  <Ear />
                  <div>
                    <p className="eyebrow">FOCUS SOUNDS</p>
                    <h2>このテーマで身につける音</h2>
                  </div>
                </div>
                <div className="focus-list">
                  {theme.focus.map((e, t) => (
                    <article key={e.phrase}>
                      <span className="focus-index">{t + 1}</span>
                      <div>
                        <small>{FOCUS_CATEGORY_LABELS[e.category]}</small>
                        <strong>{e.phrase}</strong>
                        <p>{e.tip}</p>
                      </div>
                    </article>
                  ))}
                </div>
              </section>
            </main>
            <aside className="detail-aside">
              <section className="content-card progress-card">
                <div className="progress-card-top">
                  <div>
                    <p className="eyebrow">YOUR PROGRESS</p>
                    <h2>4回で仕上げる</h2>
                  </div>
                  <strong>
                    {t}
                    <small>/4</small>
                  </strong>
                </div>
                <RoundDots count={t} />
                <div className="round-plan">
                  {[
                    [`1`, `気づく`, `お手本とスクリプトを確認`],
                    [`2`, `直す`, `前回の指摘を音に反映`],
                    [`3`, `つなぐ`, `全体のリズムへ広げる`],
                    [`4`, `仕上げ`, `スクリプトなしで通す`],
                  ].map(([e, n, r], i) => (
                    <div
                      key={e}
                      className={
                        i < t ? `is-done` : i === t ? `is-current` : ``
                      }
                    >
                      <span>{i < t ? <Check size={13} /> : e}</span>
                      <div>
                        <strong>{n}</strong>
                        <small>{r}</small>
                      </div>
                    </div>
                  ))}
                </div>
              </section>
              <section className="mini-note">
                <ShieldCheck />
                <div>
                  <strong>AI音声・AI評価について</strong>
                  <p>
                    お手本はen-USの端末音声、評価は学習用デモです。試験や能力証明には使用しません。
                  </p>
                </div>
              </section>
            </aside>
          </div>
        </div>
      );
    },
    renderPractice = () => {
      let e = theme.script.match(/\S+/g) ?? [],
        t = latestFeedback.find((e) => e.id === selectedFeedbackId),
        n = Math.min(4, themeAttempts.length + 1);
      return (
        <div className="practice-shell">
          <header className="practice-header">
            <button
              onClick={() => {
                (stopPlayback(), navigate(`detail`, theme.id));
              }}
              aria-label="練習を閉じる"
            >
              <X />
            </button>
            <div className="practice-title">
              <small>{theme.titleEn}</small>
              <strong>
                {n}回目：
                {n === 1
                  ? `気づく`
                  : n === 2
                    ? `直す`
                    : n === 3
                      ? `つなぐ`
                      : `仕上げ`}
              </strong>
            </div>
            <RoundDots count={themeAttempts.length} />
            <button
              aria-label="履歴を見る"
              onClick={() => navigate(`feedback`, theme.id)}
            >
              <History />
            </button>
          </header>
          <div className="practice-layout">
            <main className="practice-main">
              {latestFeedback.length > 0 && (
                <section className="previous-feedback-panel">
                  <div className="previous-feedback-heading">
                    <div>
                      <p className="eyebrow">FROM YOUR LAST TRY</p>
                      <h2>前回の6つの気づき</h2>
                    </div>
                    <Badge className="attempt-badge">
                      {themeAttempts.length}回目の結果
                    </Badge>
                  </div>
                  {latestAttempt?.nextFocus && (
                    <div className="practice-next-focus">
                      <Target />
                      <div>
                        <small>今回いちばん意識すること</small>
                        <strong lang="en-US">
                          {latestAttempt.nextFocus.targetText}
                        </strong>
                        <p>{latestAttempt.nextFocus.tip}</p>
                      </div>
                    </div>
                  )}
                  <p>
                    色のついた語句をタップすると、発音のコツを確認できます。
                    {latestAttempt?.review &&
                      ` 点線の語は前回うまく言えなかった語です（前回の再現率 ${latestAttempt.review.rate}%）。`}
                  </p>
                  <div className="feedback-chip-grid">
                    <div>
                      <strong>
                        <CircleCheck />
                        {` Good 3`}
                      </strong>
                      {latestFeedback
                        .filter((e) => e.type === `GOOD`)
                        .slice(0, 3)
                        .map((e) => (
                          <button
                            key={e.id}
                            onClick={() => setSelectedFeedbackId(e.id)}
                            className={
                              selectedFeedbackId === e.id ? `is-active` : ``
                            }
                          >
                            <span>{e.targetText}</span>
                            <small>
                              {e.status === `improved` ? `改善` : `維持`}
                            </small>
                          </button>
                        ))}
                    </div>
                    <div>
                      <strong>
                        <Target />
                        {` Improve 3`}
                      </strong>
                      {latestFeedback
                        .filter((e) => e.type === `IMPROVE`)
                        .slice(0, 3)
                        .map((e) => (
                          <button
                            key={e.id}
                            onClick={() => setSelectedFeedbackId(e.id)}
                            className={
                              selectedFeedbackId === e.id ? `is-active` : ``
                            }
                          >
                            <span>{e.targetText}</span>
                            <small>
                              {e.status === `continued` ? `継続` : `重点`}
                            </small>
                          </button>
                        ))}
                    </div>
                  </div>
                </section>
              )}
              <section className="script-workspace">
                <div className="script-toolbar">
                  <div>
                    <p className="eyebrow">SCRIPT</p>
                    <h2>お手本を聴いて、音の流れをつかむ</h2>
                  </div>
                  <div
                    className="segmented-control"
                    role="group"
                    aria-label="スクリプト表示"
                  >
                    {[`en`, `en_ja`, `hidden`].map((e) => (
                      <button
                        key={e}
                        className={scriptMode === e ? `is-active` : ``}
                        onClick={() => setScriptMode(e)}
                      >
                        {e === `en`
                          ? `英語`
                          : e === `en_ja`
                            ? `英＋日`
                            : `非表示`}
                      </button>
                    ))}
                  </div>
                </div>
                {scriptMode === `hidden` ? (
                  <div className="hidden-script">
                    <Ear />
                    <strong>音だけに集中</strong>
                    <p>
                      仕上げでは、意味のまとまりとリズムを記憶から再現します。
                    </p>
                    <Button
                      variant="outline"
                      onClick={() => setScriptMode(`en`)}
                    >
                      英語を表示
                    </Button>
                  </div>
                ) : (
                  <div className="script-copy">
                    <p lang="en">
                      {e.map((e, t) => {
                        let n = scriptFeedbackMap.get(t);
                        return (
                          <Fragment key={e + `-` + t}>
                            <button
                              className={
                                [
                                  n?.type === `GOOD` ? `is-good` : ``,
                                  n?.type === `IMPROVE` ? `is-improve` : ``,
                                  selectedFeedbackId === n?.id
                                    ? `is-selected`
                                    : ``,
                                  ["unclear", "missing"].includes(
                                    latestAttempt?.review?.words?.[t]?.status,
                                  )
                                    ? `was-missed`
                                    : ``,
                                ]
                                  .filter(Boolean)
                                  .join(` `) || void 0
                              }
                              onClick={() => n && setSelectedFeedbackId(n.id)}
                              disabled={!n}
                              title={n ? n.type + `: ` + n.label : void 0}
                            >
                              {e}
                            </button>
                            {` `}
                          </Fragment>
                        );
                      })}
                    </p>
                    {scriptMode === `en_ja` && (
                      <p className="translation" lang="ja">
                        {theme.translation}
                      </p>
                    )}
                  </div>
                )}
                {t && (
                  <article
                    className={`inline-feedback ${t.type.toLowerCase()}`}
                  >
                    <button
                      className="inline-close"
                      onClick={() => setSelectedFeedbackId(null)}
                      aria-label="詳細を閉じる"
                    >
                      <X />
                    </button>
                    <div className="inline-feedback-title">
                      <span>
                        {t.type === `GOOD` ? <CircleCheck /> : <Target />}
                      </span>
                      <div>
                        <small>
                          {t.type === `GOOD` ? `GOOD` : `NEXT FOCUS`}
                          {` · `}
                          {FOCUS_CATEGORY_LABELS[t.category]}
                        </small>
                        <strong>{t.targetText}</strong>
                      </div>
                    </div>
                    <p>{t.observation}</p>
                    {t.type === `IMPROVE` && t.pronunciationGuide && (
                      <div className="pronunciation-guide compact">
                        <div className="pronunciation-guide-head">
                          <Volume2 />
                          <span>
                            <small>カタカナ発音の目安</small>
                            <strong>{t.pronunciationGuide.katakana}</strong>
                          </span>
                        </div>
                        <div className="sound-feature-tags">
                          {t.pronunciationGuide.features.map((e) => (
                            <span key={e}>{SOUND_FEATURE_LABELS[e]}</span>
                          ))}
                        </div>
                        <p>{t.pronunciationGuide.explanation}</p>
                      </div>
                    )}
                    <div className="tip-box">
                      <Sparkles />
                      <span>{t.action}</span>
                    </div>
                    <Button
                      variant="outline"
                      onClick={() => {
                        let e =
                          theme.script
                            .toLowerCase()
                            .indexOf(t.targetText.toLowerCase()) /
                          theme.script.length;
                        (seekTo(Math.max(0, e * theme.duration)),
                          startPlayback(Math.max(0, e * theme.duration)));
                      }}
                    >
                      <Play />
                      {` この区間を聴く`}
                    </Button>
                  </article>
                )}
              </section>
            </main>
            <aside className="practice-player-card">
              <div className="player-card-heading">
                <div>
                  <small>REFERENCE AUDIO</small>
                  <strong>お手本音声</strong>
                </div>
                <Badge className="ai-voice-badge">AI voice · en-US</Badge>
              </div>
              <div className="waveform" aria-hidden="true">
                {Array.from(
                  {
                    length: 42,
                  },
                  (e, t) => {
                    let n = 14 + ((t * 17) % 38);
                    return (
                      <i
                        key={t}
                        className={
                          t / 41 <= playhead / theme.duration ? `is-played` : ``
                        }
                        style={{
                          height: n,
                        }}
                      />
                    );
                  },
                )}
                {loopStart !== null && (
                  <span
                    className="loop-marker marker-a"
                    style={{
                      left: `${(loopStart / theme.duration) * 100}%`,
                    }}
                  >
                    A
                  </span>
                )}
                {loopEnd !== null && (
                  <span
                    className="loop-marker marker-b"
                    style={{
                      left: `${(loopEnd / theme.duration) * 100}%`,
                    }}
                  >
                    B
                  </span>
                )}
              </div>
              <Slider
                value={[playhead]}
                min={0}
                max={theme.duration}
                step={0.1}
                onValueChange={(e) => seekTo(Number(e[0]))}
                aria-label="お手本音声の再生位置"
              />
              <div className="time-row">
                <span>{formatClock(playhead)}</span>
                <span>{formatClock(theme.duration)}</span>
              </div>
              <div className="player-controls">
                <Button
                  variant="ghost"
                  size="icon-lg"
                  onClick={() => seekTo(playhead - 3)}
                  aria-label="3秒戻る"
                >
                  <SkipBack />
                  <small>3</small>
                </Button>
                <Button
                  className="play-button"
                  size="icon-lg"
                  onClick={togglePlayback}
                  aria-label={isPlaying ? `一時停止` : `再生`}
                >
                  {isPlaying ? (
                    <Pause fill="currentColor" />
                  ) : (
                    <Play fill="currentColor" />
                  )}
                </Button>
                <Button
                  variant="ghost"
                  size="icon-lg"
                  onClick={() => seekTo(playhead + 3)}
                  aria-label="3秒進む"
                >
                  <SkipForward />
                  <small>3</small>
                </Button>
              </div>
              <div className="player-options">
                <div>
                  <span>速度</span>
                  <div className="rate-buttons">
                    {[0.75, 0.9, 1].map((e) => (
                      <button
                        key={e}
                        className={speed === e ? `is-active` : ``}
                        onClick={() => {
                          (setSpeed(e),
                            isPlaying &&
                              window.setTimeout(
                                () => startPlayback(playhead),
                                0,
                              ));
                        }}
                      >
                        {e}×
                      </button>
                    ))}
                  </div>
                </div>
                <div>
                  <span>区間</span>
                  <button
                    className={`loop-button ${loopStart === null ? `` : `is-active`}`}
                    onClick={toggleLoop}
                  >
                    {loopStart === null
                      ? `Aを設定`
                      : loopEnd === null
                        ? `Bを設定`
                        : `A–B 解除`}
                  </button>
                </div>
              </div>
              <div className="practice-tip">
                <Headphones />
                <p>
                  <strong>イヤホン推奨</strong>
                  お手本の音漏れを防ぎ、自分の声を正確に録音します。
                </p>
              </div>
              <Button
                className="primary-cta record-cta"
                onClick={() => {
                  (stopPlayback(), navigate(`record`, theme.id));
                }}
              >
                <Mic />
                {` 録音へ進む `}
                <ArrowRight />
              </Button>
            </aside>
          </div>
        </div>
      );
    },
    renderRecord = () => (
      <div className="record-page">
        <header className="record-header">
          <button
            onClick={() => {
              (stopPlayback(),
                cleanupRecording(),
                navigate(`practice`, theme.id));
            }}
            aria-label="練習へ戻る"
          >
            <ArrowLeft />
          </button>
          <div>
            <small>{theme.titleEn}</small>
            <strong>録音・確認</strong>
          </div>
          <Badge className="attempt-badge">
            {themeAttempts.length + 1}回目
          </Badge>
        </header>
        <main className="record-stage">
          <div className="record-guide">
            <p className="eyebrow">RECORD YOUR SHADOWING</p>
            <h1>
              {recordState === `recording`
                ? `発音し終えたら、自分で停止。`
                : recordState === `review`
                  ? `自分の音を確認しましょう。`
                  : `お手本を聴きながら録音します。`}
            </h1>
            <p>
              {recordState === `review`
                ? `納得できる1本だけを提出します。何度でも取り直せます。`
                : recordState === `recording`
                  ? `お手本が終わっても録音は続きます。発音し終えたら、下の停止ボタンを押してください。`
                  : `3秒後、お手本音声と録音が同時に始まります。少し遅れて発音してください。`}
            </p>
          </div>
          <section className={`recorder-orb state-${recordState}`}>
            <div className="orb-rings" aria-hidden="true">
              <span />
              <span />
              <span />
            </div>
            {recordState === `countdown` ? (
              <div className="countdown-number" aria-live="assertive">
                {countdown}
              </div>
            ) : recordState === `recording` ? (
              <div className="recording-center">
                <span className="live-dot" />
                <strong>{formatClock(recordSeconds)}</strong>
                <small>
                  {isPlaying ? `お手本再生中 · 録音中` : `お手本終了 · 録音中`}
                </small>
              </div>
            ) : recordState === `review` ? (
              <div className="recording-center review-center">
                <CircleCheck />
                <strong>{formatClock(recordSeconds)}</strong>
                <small>{isPreview ? `評価プレビュー` : `録音できました`}</small>
              </div>
            ) : recordState === `requesting` ? (
              <div className="recording-center">
                <LoaderCircle className="spin" />
                <strong>マイクを準備中</strong>
                <small>ブラウザの確認をご覧ください</small>
              </div>
            ) : (
              <button className="record-start-button" onClick={startRecording}>
                <Mic />
                <strong>録音開始</strong>
                <small>タップして3秒カウント</small>
              </button>
            )}
            {recordState === `recording` && (
              <div
                className="level-meter"
                style={{
                  "--level": `${Math.max(4, micLevel * 100)}%`,
                }}
              >
                <span />
              </div>
            )}
          </section>
          {recordState === `recording` && (
            <div className="record-stop-control">
              <Button
                className="stop-button"
                onClick={stopRecording}
                aria-label="録音を停止する"
              >
                <Square fill="currentColor" />
                {` 録音を停止`}
              </Button>
              <small>押すまで録音を続けます（提出は90秒以内）</small>
            </div>
          )}
          {recordState === `review` && (
            <section className="record-review-card">
              {recordingUrl ? (
                <audio src={recordingUrl} controls={!0} preload="metadata">
                  音声を再生できません。
                </audio>
              ) : (
                <div className="demo-audio-row">
                  <WandSparkles />
                  <div>
                    <strong>評価画面のプレビュー</strong>
                    <p>この結果は学習履歴や進捗に加算されません。</p>
                  </div>
                </div>
              )}
              <div className="review-actions">
                <Button variant="outline" onClick={discardRecording}>
                  <RotateCcw />
                  {` 取り直す`}
                </Button>
                <Button className="primary-cta" onClick={submitRecording}>
                  {`この音声を提出 `}
                  <ArrowRight />
                </Button>
              </div>
              <p className="privacy-copy">
                <LockKeyhole />
                {` 提出すると録音をOpenAIのAI解析へ送信します。録音は聴き比べ用にこの端末内だけに保存します。`}
              </p>
            </section>
          )}
          {submitError && (
            <div className="error-banner">
              <CircleAlert />
              <div>
                <strong>録音・提出についてのお知らせ</strong>
                <p>{submitError}</p>
              </div>
              <button onClick={() => setSubmitError(null)}>
                <X />
              </button>
            </div>
          )}
          {micError && (
            <div className="error-banner">
              <CircleAlert />
              <div>
                <strong>マイクを開始できませんでした</strong>
                <p>{micError}</p>
              </div>
            </div>
          )}
          {(recordState === `idle` || micError) && (
            <div className="record-options">
              <label className="headset-toggle">
                <span>
                  <Headphones />
                  <span>
                    <strong>イヤホンを使用</strong>
                    <small>
                      お手本音声の混入を防ぎ、自分の声だけを録音します
                    </small>
                  </span>
                </span>
                <Switch
                  checked={useHeadset}
                  onCheckedChange={setUseHeadset}
                  aria-label="イヤホンを使用"
                />
              </label>
              <button className="demo-link" onClick={startPreview}>
                <WandSparkles />
                {` マイクなしで評価画面を試す`}
              </button>
            </div>
          )}
        </main>
        {canUndoDiscard && (
          <div className="undo-toast">
            録音を破棄しました。<button onClick={undoDiscard}>元に戻す</button>
          </div>
        )}
      </div>
    ),
    renderAssessing = () => (
      <div className="assessing-page">
        <BrandMark />
        <main>
          <div className="analysis-visual" aria-hidden="true">
            <span className="analysis-ring ring-a" />
            <span className="analysis-ring ring-b" />
            <span className="analysis-core">
              <Activity />
            </span>
            <span className="analysis-scan" />
          </div>
          <p className="eyebrow">AI PRONUNCIATION REVIEW</p>
          <h1>音の変化を見つけています。</h1>
          <p>{assessMessage}</p>
          <div className="assessment-progress">
            <Progress value={assessProgress} />
            <div>
              <span>{assessMessage}</span>
              <strong>{assessProgress}%</strong>
            </div>
          </div>
          <div className="analysis-stages">
            {[
              [`品質`, 18],
              [`発音`, 44],
              [`流暢さ`, 68],
              [`抑揚`, 82],
              [`各3点`, 96],
            ].map(([e, t]) => (
              <span
                key={e}
                className={assessProgress >= Number(t) ? `is-done` : ``}
              >
                {assessProgress >= Number(t) ? <Check /> : <LoaderCircle />}
                {` `}
                {e}
              </span>
            ))}
          </div>
          <small>
            {isPreview
              ? `評価プレビューは学習履歴に保存されません。`
              : `録音はAI解析に送信され、結果だけをこの端末の学習履歴に保存します。`}
          </small>
        </main>
      </div>
    ),
    renderFeedback = () => {
      const attempt = currentAttempt ?? getLatestAttempt(store, theme.id);
      if (!attempt)
        return (
          <div className="empty-state">
            <History />
            <h1>まだフィードバックがありません</h1>
            <p>
              最初の録音を提出すると、添削スクリプトと Good・Development
              が表示されます。
            </p>
            <Button onClick={() => navigate(`practice`, theme.id)}>
              練習をはじめる
            </Button>
          </div>
        );
      const allAttempts = store.progress[theme.id]?.attempts ?? [];
      const previous = allAttempts.find(
        (item) => item.attemptNo === attempt.attemptNo - 1,
      );
      const goods = attempt.feedback
        .filter((item) => item.type === `GOOD`)
        .slice(0, 3);
      const improves = attempt.feedback
        .filter((item) => item.type === `IMPROVE`)
        .slice(0, 3);
      const acknowledgedCount = attempt.feedback.filter(
        (item) => item.acknowledged,
      ).length;
      const improvedCount = goods.filter(
        (item) => item.status === `improved`,
      ).length;
      const soundIssues = (attempt.soundChecks ?? [])
        .filter((check) => check.status === `improve`)
        .map((check) => SOUND_FEATURE_LABELS[check.feature]);
      const nextTheme =
        soundIssues.length > 0
          ? [...new Set(soundIssues)].slice(0, 2).join(`・`)
          : FOCUS_CATEGORY_LABELS[improves[0]?.category ?? `rhythm`];
      const audioForAttempt =
        reviewAudio.attemptId === attempt.id ? reviewAudio.url : null;
      const ownUrl =
        audioForAttempt ??
        (recordingUrl && currentAttempt?.id === attempt.id
          ? recordingUrl
          : null);
      const previousUrl =
        previous && reviewAudio.previousId === previous.id
          ? reviewAudio.previousUrl
          : null;
      const speech = { rate: speed, volume: store.settings.volume };
      const scriptTokens = theme.script.match(/\S+/g) ?? [];
      const feedbackAtWord = new Map();
      attempt.feedback.forEach((item) => {
        const range = findPhraseRange(theme.script, item.targetText);
        if (range)
          for (let i = range.start; i <= range.end; i += 1)
            feedbackAtWord.set(i, item);
      });
      const phraseWithContext = (text) => {
        const context = phraseContext(theme.script, text);
        return (
          <p className="correction-phrase" lang="en-US">
            <span aria-hidden="true">–</span>
            {context.before && <>{context.before} </>}
            <mark>[{context.target}]</mark>
            {context.after && <> {context.after}</>}
          </p>
        );
      };
      const compareProps = {
        script: theme.script,
        review: attempt.review,
        previousReview: previous?.review,
        recordingUrl: ownUrl,
        previousRecordingUrl: previousUrl,
        speech,
      };
      const ackButton = (item) => (
        <div className="card-action-row">
          <button
            className={
              item.acknowledged ? `ack-button is-checked` : `ack-button`
            }
            onClick={() => toggleAcknowledge(item.id)}
          >
            <Check /> {item.acknowledged ? `確認済み` : `確認する`}
          </button>
        </div>
      );
      const tabs = [
        { key: `marked`, label: `添削スクリプト` },
        { key: `points`, label: `Good・Development` },
        { key: `script`, label: `原文・聞き取り` },
      ];
      const activeTab = tabs.some((tab) => tab.key === feedbackTab)
        ? feedbackTab
        : `marked`;
      return (
        <div className="feedback-page correction-page">
          <header className="correction-topbar">
            <button onClick={() => navigate(`detail`, theme.id)}>
              <ArrowLeft /> 課題詳細
            </button>
            <div>
              <strong>{theme.titleEn}</strong>
              <small>
                課題 {THEMES.findIndex((item) => item.id === theme.id) + 1} ·{" "}
                {attempt.attemptNo}回目
              </small>
            </div>
            <Badge className="attempt-badge">添削結果</Badge>
          </header>
          <main className="correction-content">
            <section className="correction-meta-card">
              <div className="correction-title-row">
                <div>
                  <p className="eyebrow">YOUR REVIEW</p>
                  <h1>{theme.titleEn}</h1>
                </div>
                <span className="coach-avatar" aria-label="AI添削者">
                  AI
                </span>
              </div>
              <dl>
                <div>
                  <dt>添削日</dt>
                  <dd>
                    {new Date(attempt.submittedAt).toLocaleDateString(`ja-JP`, {
                      year: `numeric`,
                      month: `2-digit`,
                      day: `2-digit`,
                    })}
                  </dd>
                </div>
                <div>
                  <dt>添削者</dt>
                  <dd>Shadow Loop AI Coach</dd>
                </div>
                <div>
                  <dt>確認済み</dt>
                  <dd>{acknowledgedCount} / 6</dd>
                </div>
              </dl>
            </section>
            <section className="coach-message-card">
              <Sparkles />
              <p>
                {attempt.coachComment ?? (
                  <>
                    今回も学習おつかれさまでした。
                    {attempt.attemptNo > 1
                      ? improvedCount > 0
                        ? ` 前回の課題から${improvedCount}件、改善が確認できました。`
                        : ` 前回のポイントを意識して取り組めています。`
                      : ` まずは今回の音から、できていた点と改善点を整理しました。`}
                    {` 次は${nextTheme}を意識して、同じ課題をもう一度練習しましょう。`}
                  </>
                )}
              </p>
            </section>
            {attempt.review && (
              <ReviewSummary
                review={attempt.review}
                attempts={
                  allAttempts.some((item) => item.id === attempt.id)
                    ? allAttempts
                    : [...allAttempts, attempt]
                }
                currentAttemptNo={attempt.attemptNo}
              />
            )}
            {attempt.previousResults?.length > 0 && (
              <section className="previous-results-card">
                <h3>前回の課題の振り返り</h3>
                <ul>
                  {attempt.previousResults.map((result) => (
                    <li
                      key={result.targetText}
                      className={`result-${result.result}`}
                    >
                      <span className="result-badge">
                        {result.result === `improved`
                          ? `改善できました`
                          : result.result === `continued`
                            ? `継続課題`
                            : `判定できず`}
                      </span>
                      <strong lang="en-US">{result.targetText}</strong>
                      <p>{result.comment}</p>
                    </li>
                  ))}
                </ul>
              </section>
            )}
            {attempt.nextFocus && (
              <section className="next-focus-card">
                <Target />
                <div>
                  <small>NEXT FOCUS · 次の1回で意識すること</small>
                  <strong lang="en-US">{attempt.nextFocus.targetText}</strong>
                  <p>
                    <b>{attempt.nextFocus.label}</b> {attempt.nextFocus.tip}
                  </p>
                </div>
              </section>
            )}
            <div
              className="correction-tabs review-tabs"
              role="tablist"
              aria-label="添削結果の表示"
            >
              {tabs.map((tab) => (
                <button
                  key={tab.key}
                  role="tab"
                  aria-selected={activeTab === tab.key}
                  className={activeTab === tab.key ? `is-active` : ``}
                  onClick={() => setFeedbackTab(tab.key)}
                >
                  {tab.label}
                </button>
              ))}
            </div>
            {activeTab === `marked` &&
              (attempt.review ? (
                <MarkedScript
                  script={theme.script}
                  translation={theme.translation}
                  review={attempt.review}
                  feedback={attempt.feedback}
                  previousReview={previous?.review}
                  recordingUrl={ownUrl}
                  previousRecordingUrl={previousUrl}
                  speech={speech}
                />
              ) : (
                <section className="marked-script-card">
                  <p className="marked-hint">
                    この回は添削スクリプトの機能を追加する前に提出されたため、単語ごとの書き込みがありません。「Good・Development」タブで添削を確認できます。
                  </p>
                </section>
              ))}
            {activeTab === `points` && (
              <div className="correction-review-panel" role="tabpanel">
                <ScoreStrip
                  scores={attempt.scores}
                  previous={previous?.scores}
                />
                <Accordion
                  type="multiple"
                  defaultValue={[`good`, `development`]}
                  className="correction-accordions"
                >
                  <AccordionItem
                    value="good"
                    className="correction-accordion good-section"
                  >
                    <AccordionTrigger className="correction-section-trigger">
                      <span>
                        <strong>Good Point</strong>
                        <small>今回よかった点 · 3件</small>
                      </span>
                    </AccordionTrigger>
                    <AccordionContent className="correction-section-content">
                      <div className="shadoten-feedback-list">
                        {goods.map((item) => (
                          <article
                            key={item.id}
                            className="shadoten-feedback-item"
                          >
                            <div className="feedback-label-row">
                              <Badge className="feedback-kind good">
                                <Check /> Good
                              </Badge>
                              {(item.status === `improved` ||
                                item.status === `stable`) && (
                                <Badge className="progress-label">
                                  {FEEDBACK_STATUS_LABELS[item.status]}
                                </Badge>
                              )}
                            </div>
                            {phraseWithContext(item.targetText)}
                            <p className="feedback-explanation">
                              {item.observation}
                            </p>
                            {item.pronunciationGuide?.heardKatakana && (
                              <div className="pronunciation-comparison good-pronunciation">
                                <div className="target-sound">
                                  <small>できていた音（カタカナ目安）</small>
                                  <strong>
                                    {item.pronunciationGuide.heardKatakana}
                                  </strong>
                                </div>
                                <div className="sound-process-explanation">
                                  <div className="sound-feature-tags">
                                    {item.pronunciationGuide.features.map(
                                      (feature) => (
                                        <span key={feature}>
                                          {SOUND_FEATURE_LABELS[feature]}
                                        </span>
                                      ),
                                    )}
                                  </div>
                                  <small>できていた発音のポイント</small>
                                  <p>{item.pronunciationGuide.explanation}</p>
                                </div>
                              </div>
                            )}
                            <PhraseCompare
                              phrase={item.targetText}
                              {...compareProps}
                            />
                            {ackButton(item)}
                          </article>
                        ))}
                      </div>
                    </AccordionContent>
                  </AccordionItem>
                  <AccordionItem
                    value="development"
                    className="correction-accordion development-section"
                  >
                    <AccordionTrigger className="correction-section-trigger">
                      <span>
                        <strong>Development Point</strong>
                        <small>次に改善する点 · 3件</small>
                      </span>
                    </AccordionTrigger>
                    <AccordionContent className="correction-section-content">
                      <div className="shadoten-feedback-list">
                        {improves.map((item) => (
                          <article
                            key={item.id}
                            className="shadoten-feedback-item"
                          >
                            <div className="feedback-label-row">
                              <Badge className="feedback-kind development">
                                <Zap /> Development
                              </Badge>
                              {item.status === `continued` && (
                                <Badge className="continued-label">
                                  継続課題
                                </Badge>
                              )}
                            </div>
                            {phraseWithContext(item.targetText)}
                            <p className="feedback-explanation">
                              {item.observation}
                            </p>
                            {item.pronunciationGuide && (
                              <div className="pronunciation-comparison">
                                {item.pronunciationGuide.heardKatakana && (
                                  <div className="heard-sound">
                                    <small>録音で聞こえた音</small>
                                    <strong>
                                      {item.pronunciationGuide.heardKatakana}
                                    </strong>
                                  </div>
                                )}
                                <div className="target-sound">
                                  <small>目指す音（カタカナ目安）</small>
                                  <strong>
                                    {item.pronunciationGuide.katakana}
                                  </strong>
                                </div>
                                <div className="sound-process-explanation">
                                  <div className="sound-feature-tags">
                                    {item.pronunciationGuide.features.map(
                                      (feature) => (
                                        <span key={feature}>
                                          {SOUND_FEATURE_LABELS[feature]}
                                        </span>
                                      ),
                                    )}
                                  </div>
                                  <p>{item.pronunciationGuide.explanation}</p>
                                </div>
                              </div>
                            )}
                            <PhraseCompare
                              phrase={item.targetText}
                              {...compareProps}
                            />
                            <div className="coaching-box">
                              <Sparkles />
                              <div>
                                <strong>こう意識する</strong>
                                <p>{item.action}</p>
                              </div>
                            </div>
                            <div className="micro-drill">
                              <small>5–10秒ドリル</small>
                              <p>{item.drill}</p>
                            </div>
                            {ackButton(item)}
                          </article>
                        ))}
                      </div>
                      {attempt.soundChecks && (
                        <section className="sound-audit-panel">
                          <div className="sound-audit-heading">
                            <div>
                              <small>CONNECTED SPEECH REVIEW</small>
                              <h3>5つの音声変化を全文から確認</h3>
                            </div>
                            <span>フラップ・連結・弱形・脱落・同化</span>
                          </div>
                          <div className="sound-audit-list">
                            {attempt.soundChecks.map((check) => (
                              <details
                                key={check.feature}
                                className={`sound-audit-item status-${check.status}`}
                                open={check.status === `improve`}
                              >
                                <summary>
                                  <strong>
                                    {SOUND_FEATURE_LABELS[check.feature]}
                                  </strong>
                                  <span>
                                    {check.targetText || `対象箇所なし`}
                                  </span>
                                  <Badge variant="outline">
                                    {SOUND_CHECK_STATUS_LABELS[check.status]}
                                  </Badge>
                                </summary>
                                <div>
                                  <p>
                                    <strong>録音の評価：</strong>
                                    {check.observation}
                                  </p>
                                  {(check.heardKatakana || check.katakana) && (
                                    <div className="compact-sound-comparison">
                                      {check.heardKatakana && (
                                        <span>
                                          <small>聞こえた音</small>
                                          <strong>{check.heardKatakana}</strong>
                                        </span>
                                      )}
                                      {check.katakana && (
                                        <span>
                                          <small>目指す音</small>
                                          <strong>{check.katakana}</strong>
                                        </span>
                                      )}
                                    </div>
                                  )}
                                  {check.explanation && (
                                    <p>{check.explanation}</p>
                                  )}
                                  {check.targetText && (
                                    <PhraseCompare
                                      phrase={check.targetText}
                                      {...compareProps}
                                    />
                                  )}
                                  {check.drill && (
                                    <div className="micro-drill">
                                      <small>5–10秒ドリル</small>
                                      <p>{check.drill}</p>
                                    </div>
                                  )}
                                </div>
                              </details>
                            ))}
                          </div>
                        </section>
                      )}
                    </AccordionContent>
                  </AccordionItem>
                </Accordion>
              </div>
            )}
            {activeTab === `script` && (
              <section className="correction-script-panel" role="tabpanel">
                <div className="script-result-legend">
                  <span className="good">Good Point</span>
                  <span className="improve">Development Point</span>
                </div>
                <p className="corrected-script" lang="en-US">
                  {scriptTokens.map((token, index) => {
                    const item = feedbackAtWord.get(index);
                    return (
                      <Fragment key={`${token}-${index}`}>
                        <mark
                          className={
                            item?.type === `GOOD`
                              ? `is-good`
                              : item?.type === `IMPROVE`
                                ? `is-improve`
                                : undefined
                          }
                        >
                          {token}
                        </mark>{" "}
                      </Fragment>
                    );
                  })}
                </p>
                <p className="script-translation">{theme.translation}</p>
                {attempt.transcript && (
                  <div className="heard-transcript">
                    <div>
                      <Ear />
                      <span>
                        <small>AI TRANSCRIPT</small>
                        <strong>AIが聞き取った内容</strong>
                      </span>
                    </div>
                    <p lang="en-US">{attempt.transcript}</p>
                    <small>
                      原文との差と音のつながりを、添削項目の根拠として確認しています。
                    </small>
                  </div>
                )}
              </section>
            )}
          </main>
          <footer
            className={`feedback-action-dock ${ownUrl ? `has-audio` : ``}`}
          >
            {ownUrl && (
              <audio src={ownUrl} controls preload="metadata">
                音声を再生できません。
              </audio>
            )}
            <div>
              <Button variant="outline" onClick={() => navigate(`themes`)}>
                課題一覧
              </Button>
              <Button
                className="primary-cta"
                onClick={() => navigate(`practice`, theme.id)}
              >
                同じ課題をシャドーイング
              </Button>
            </div>
          </footer>
        </div>
      );
    },
    renderProgress = () => {
      let {
          allAttempts: e,
          currentWeekAttempts: t,
          previousWeekAttempts: n,
          weeklyStudyDays: r,
          streak: i,
          resolvedCount: a,
          resolvedBreakdown: o,
          attemptedThemeCount: s,
          completedThemeCount: c,
          completionRate: l,
          trendTheme: u,
          trendAttempts: d,
          focusStats: f,
        } = stats,
        p =
          o.length > 0
            ? o
                .slice(0, 3)
                .map(([e, t]) => e + ` ` + t)
                .join(` · `)
            : `改善判定がつくと内訳を表示します`;
      return (
        <div className="progress-page page-stack">
          <header className="page-heading split-heading">
            <div>
              <p className="eyebrow">YOUR LEARNING SIGNALS</p>
              <h1>学習実績</h1>
              <p>実際に正式提出した履歴から、学習量と変化を集計します。</p>
            </div>
            <div className="streak-large">
              <Zap fill="currentColor" />
              <div>
                <strong>{i}</strong>
                <span>{i === 1 ? `day streak` : `days streak`}</span>
              </div>
            </div>
          </header>
          <section className="progress-summary-grid">
            <article>
              <small>今週の学習日</small>
              <strong>
                {r}
                <span>/4日</span>
              </strong>
              <Progress value={Math.min(100, r * 25)} />
            </article>
            <article>
              <small>正式提出</small>
              <strong>
                {e.length}
                <span>回</span>
              </strong>
              <p>
                {`今週 `}
                {t.length}
                {`回 · 先週 `}
                {n.length}回
              </p>
            </article>
            <article>
              <small>解決した指摘</small>
              <strong>
                {a}
                <span>件</span>
              </strong>
              <p>{p}</p>
            </article>
            <article>
              <small>4回完了率</small>
              <strong>
                {l}
                <span>%</span>
              </strong>
              <Progress value={l} />
              <p>
                {c}/{s || 0}テーマ
              </p>
            </article>
          </section>
          <div className="analytics-grid">
            <section className="content-card score-trend-card">
              <div className="section-heading">
                <div>
                  <p className="eyebrow">SCORE TREND</p>
                  <h2>同一テーマ内の変化</h2>
                </div>
                <Badge className="soft-badge">
                  {u?.titleEn ?? `提出履歴なし`}
                </Badge>
              </div>
              {d.length > 0 ? (
                <>
                  <div
                    className="trend-chart"
                    role="img"
                    aria-label="AccuracyとFluencyの実績推移"
                  >
                    <div className="chart-y">
                      <span>100</span>
                      <span>75</span>
                      <span>50</span>
                      <span>25</span>
                    </div>
                    <div className="chart-grid">
                      <i />
                      <i />
                      <i />
                      <i />
                    </div>
                    {d.map((e, t) => (
                      <div
                        key={`accuracy-` + e.id}
                        className="chart-point accuracy"
                        style={{
                          left:
                            (d.length === 1
                              ? 50
                              : 14 + t * (72 / (d.length - 1))) + `%`,
                          bottom: e.scores.accuracy + `%`,
                        }}
                      >
                        <span>{e.scores.accuracy}</span>
                      </div>
                    ))}
                    {d.map((e, t) => (
                      <div
                        key={`fluency-` + e.id}
                        className="chart-point fluency"
                        style={{
                          left:
                            (d.length === 1
                              ? 50
                              : 14 + t * (72 / (d.length - 1))) + `%`,
                          bottom: e.scores.fluency + `%`,
                        }}
                      >
                        <span>{e.scores.fluency}</span>
                      </div>
                    ))}
                    <div className="chart-x">
                      {d.map((e) => (
                        <span key={e.id}>{e.attemptNo}回目</span>
                      ))}
                    </div>
                  </div>
                  <div className="chart-legend">
                    <span>
                      <i className="accuracy" />
                      {` Accuracy`}
                    </span>
                    <span>
                      <i className="fluency" />
                      {` Fluency`}
                    </span>
                    <small>
                      {d.length >= 2
                        ? `正式提出の実績値`
                        : `2回目以降に変化を比較できます`}
                    </small>
                  </div>
                </>
              ) : (
                <div className="analytics-empty">
                  <TrendingUp />
                  <strong>まだスコア履歴がありません</strong>
                  <p>録音を正式提出すると、テーマ別の推移が表示されます。</p>
                </div>
              )}
            </section>
            <section className="content-card sound-stats-card">
              <div>
                <p className="eyebrow">SOUND PATTERNS</p>
                <h2>音現象別の現在地</h2>
              </div>
              {f.length > 0 ? (
                <div className="sound-stat-list">
                  {f.map((e) => (
                    <div key={e.category}>
                      <div>
                        <strong>{e.label}</strong>
                        <span className={`sound-status status-` + e.status}>
                          {e.status}
                        </span>
                      </div>
                      <Progress value={e.value} />
                      <small>{e.value}%</small>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="analytics-empty compact">
                  <Ear />
                  <strong>音の傾向はまだありません</strong>
                  <p>最初の正式提出後に、重点別の状態を集計します。</p>
                </div>
              )}
            </section>
          </div>
          <section className="content-card history-table-card">
            <div className="section-heading">
              <div>
                <p className="eyebrow">RECENT ATTEMPTS</p>
                <h2>最近の正式提出</h2>
              </div>
              <Badge className="soft-badge">{e.length}件</Badge>
            </div>
            <div className="history-list">
              {e.length > 0 ? (
                e
                  .slice()
                  .reverse()
                  .slice(0, 8)
                  .map((e) => {
                    let t = THEME_BY_ID[e.themeId];
                    return t ? (
                      <button
                        key={e.id}
                        onClick={() => {
                          (setCurrentAttempt(e),
                            navigate(`feedback`, e.themeId));
                        }}
                      >
                        <span
                          className="history-icon"
                          style={{
                            background: t.color,
                          }}
                        >
                          <Mic />
                        </span>
                        <div>
                          <strong>{t.titleJa}</strong>
                          <small>
                            {e.attemptNo}
                            {`回目 · `}
                            {formatDateTime(e.submittedAt)}
                          </small>
                        </div>
                        <span className="history-score">
                          {e.scores.accuracy}
                          <small>Accuracy</small>
                        </span>
                        <ChevronRight />
                      </button>
                    ) : null;
                  })
              ) : (
                <div className="history-empty">
                  <History />
                  <strong>正式提出はまだありません</strong>
                  <p>
                    録音を提出すると、ここから過去のフィードバックを開けます。
                  </p>
                </div>
              )}
            </div>
          </section>
        </div>
      );
    },
    renderSettings = () => (
      <div className="settings-page page-stack">
        <header className="page-heading">
          <p className="eyebrow">PREFERENCES & PRIVACY</p>
          <h1>設定</h1>
          <p>再生、録音データ、表示方法をこの端末で管理します。</p>
        </header>
        <div className="settings-grid">
          <section className="content-card profile-card">
            <div className="profile-avatar">SL</div>
            <div>
              <h2>Shadow Learner</h2>
              <p>{store.email || `この端末の学習者`}</p>
              <Badge className="soft-badge">{store.level}</Badge>
            </div>
            <Button variant="outline">プロフィール編集</Button>
          </section>
          <section className="content-card settings-section">
            <div className="card-heading">
              <Volume2 />
              <div>
                <p className="eyebrow">AUDIO</p>
                <h2>再生設定</h2>
              </div>
            </div>
            <div className="setting-row">
              <div>
                <strong>標準の再生速度</strong>
                <p>練習画面でも個別に変更できます。</p>
              </div>
              <div className="rate-buttons">
                {[0.75, 0.9, 1].map((n) => (
                  <button
                    key={n}
                    className={store.settings.speed === n ? `is-active` : ``}
                    onClick={() => {
                      (setStore((e) => ({
                        ...e,
                        settings: {
                          ...e.settings,
                          speed: n,
                        },
                      })),
                        setSpeed(n));
                    }}
                  >
                    {n}×
                  </button>
                ))}
              </div>
            </div>
            <div className="setting-row slider-setting">
              <div>
                <strong>お手本音声の音量</strong>
                <p>{Math.round(store.settings.volume * 100)}%</p>
              </div>
              <Slider
                value={[store.settings.volume * 100]}
                onValueChange={(e) =>
                  setStore((t) => ({
                    ...t,
                    settings: {
                      ...t.settings,
                      volume: Number(e[0]) / 100,
                    },
                  }))
                }
                aria-label="お手本音声の音量"
              />
            </div>
          </section>
          <section className="content-card settings-section">
            <div className="card-heading">
              <ShieldCheck />
              <div>
                <p className="eyebrow">PRIVACY</p>
                <h2>録音とデータ</h2>
              </div>
            </div>
            <div className="setting-row">
              <div>
                <strong>学習履歴</strong>
                <p>
                  提出日時・スコア・フィードバックをこのブラウザに保存します。
                </p>
              </div>
              <Badge className="soft-badge">端末内</Badge>
            </div>
            <div className="setting-row">
              <div>
                <strong>録音音声</strong>
                <p>
                  聴き比べのため、提出した録音をこのブラウザ内に保存します（最大60件・90日）。サーバーには保存しません。
                </p>
              </div>
              <Button
                variant="outline"
                onClick={() => {
                  (recordingUrl && URL.revokeObjectURL(recordingUrl),
                    setRecordingUrl(null),
                    setRecordingBlob(null),
                    deleteAllRecordings(),
                    setReviewAudio({}),
                    showToast(`保存した録音をすべて削除しました。`));
                }}
              >
                <Trash2 />
                {` 録音を削除`}
              </Button>
            </div>
            <div className="privacy-note">
              <LockKeyhole />
              <p>
                マイク音声は提出時だけOpenAIのAI解析へ送信します（サーバーには残しません）。提出した録音は、前回の自分と聴き比べるためにこの端末のブラウザ内に保存されます。
              </p>
            </div>
          </section>
          <section className="content-card settings-section">
            <div className="card-heading">
              <Settings />
              <div>
                <p className="eyebrow">ACCESSIBILITY</p>
                <h2>表示と操作</h2>
              </div>
            </div>
            <label className="setting-row">
              <div>
                <strong>動きを減らす</strong>
                <p>装飾アニメーションと画面遷移を抑えます。</p>
              </div>
              <Switch
                checked={store.settings.reducedMotion}
                onCheckedChange={(e) =>
                  setStore((t) => ({
                    ...t,
                    settings: {
                      ...t.settings,
                      reducedMotion: e,
                    },
                  }))
                }
              />
            </label>
          </section>
          <section className="content-card danger-section">
            <div>
              <h2>学習データをリセット</h2>
              <p>この端末の進捗・提出履歴・設定を初期状態に戻します。</p>
            </div>
            <Button
              variant="outline"
              onClick={() => {
                if (
                  window.confirm(
                    `この端末の学習データをすべてリセットしますか？`,
                  )
                ) {
                  let e = createDefaultStore();
                  ((e.onboarded = !0),
                    setStore(e),
                    setCurrentAttempt(null),
                    deleteAllRecordings(),
                    showToast(`学習データと保存した録音をリセットしました。`),
                    navigate(`home`));
                }
              }}
            >
              <RotateCcw />
              {` 学習データをリセット`}
            </Button>
          </section>
        </div>
      </div>
    ),
    renderView = () =>
      view === `themes`
        ? renderThemes()
        : view === `detail`
          ? renderDetail()
          : view === `practice`
            ? renderPractice()
            : view === `record`
              ? renderRecord()
              : view === `assessing`
                ? renderAssessing()
                : view === `feedback`
                  ? renderFeedback()
                  : view === `progress`
                    ? renderProgress()
                    : view === `settings`
                      ? renderSettings()
                      : renderHome(),
    isFocusMode = [`practice`, `record`, `assessing`, `feedback`].includes(
      view,
    );
  return (
    <div
      className={`app-root ${store.settings.reducedMotion ? `reduce-motion` : ``}`}
    >
      {!isFocusMode && (
        <>
          <aside className={`desktop-sidebar ${menuOpen ? `is-open` : ``}`}>
            <div className="sidebar-top">
              <BrandMark />
              <button className="sidebar-close" onClick={() => setMenuOpen(!1)}>
                <X />
              </button>
            </div>
            <nav aria-label="メインナビゲーション">
              {NAV_ITEMS.map((e) => {
                const NavIcon = e.icon;
                return (
                  <button
                    key={e.view}
                    className={view === e.view ? `is-active` : ``}
                    onClick={() => navigate(e.view)}
                  >
                    <NavIcon />
                    <span>{e.label}</span>
                    {view === e.view && <i />}
                  </button>
                );
              })}
            </nav>
            <div className="sidebar-practice-card">
              <span>
                <Sparkles />
              </span>
              <p>
                <strong>4回のループ</strong>
                同じ文章を繰り返し、直せた音を積み上げます。
              </p>
            </div>
            <button
              className="sidebar-profile"
              onClick={() => navigate(`settings`)}
            >
              <span>SL</span>
              <div>
                <strong>Shadow Learner</strong>
                <small>{store.level}</small>
              </div>
              <Ellipsis />
            </button>
          </aside>
          {menuOpen && (
            <button
              className="sidebar-scrim"
              onClick={() => setMenuOpen(!1)}
              aria-label="メニューを閉じる"
            />
          )}
          <header className="mobile-topbar">
            <button onClick={() => setMenuOpen(!0)} aria-label="メニューを開く">
              <Menu />
            </button>
            <BrandMark />
            <button
              className="avatar-button"
              onClick={() => navigate(`settings`)}
            >
              SL
            </button>
          </header>
        </>
      )}
      <div className={isFocusMode ? `full-screen-content` : `app-content`}>
        {renderView()}
      </div>
      {!isFocusMode && (
        <nav className="mobile-bottom-nav" aria-label="モバイルナビゲーション">
          {NAV_ITEMS.map((e) => {
            const NavIcon = e.icon;
            return (
              <button
                key={e.view}
                className={view === e.view ? `is-active` : ``}
                onClick={() => navigate(e.view)}
              >
                <NavIcon />
                <span>{e.label}</span>
              </button>
            );
          })}
        </nav>
      )}
      {toast && (
        <div className="global-toast" role="status">
          <CircleCheck />
          {toast}
        </div>
      )}
      <Dialog open={hydrated && !store.onboarded}>
        <DialogContent showCloseButton={!1} className="onboarding-dialog">
          <div className="onboarding-brand">
            <BrandMark />
            <Badge className="demo-badge">LOCAL</Badge>
          </div>
          <DialogHeader>
            <DialogTitle>4回で、英語を「できる音」に。</DialogTitle>
            <DialogDescription>
              レベルと目的に合わせ、短い文章を繰り返して改善します。
            </DialogDescription>
          </DialogHeader>
          <div className="onboarding-steps">
            <span className="is-active">1</span>
            <i />
            <span>2</span>
            <i />
            <span>3</span>
          </div>
          <div className="onboarding-form">
            <label>
              <span>メールアドレス</span>
              <Input
                type="email"
                value={onboardEmail}
                onChange={(e) => setOnboardEmail(e.target.value)}
                placeholder="you@example.com"
              />
              <small>
                プロフィール表示にのみ使用し、この端末内に保存します。
              </small>
            </label>
            <div className="onboarding-field">
              <span>現在のレベル</span>
              <div className="choice-cards">
                {[`Basic`, `Intermediate`, `Advanced`].map((e) => (
                  <button
                    key={e}
                    className={onboardLevel === e ? `is-active` : ``}
                    onClick={() => setOnboardLevel(e)}
                  >
                    <strong>{e}</strong>
                    <small>
                      {e === `Basic`
                        ? `ゆっくり基礎から`
                        : e === `Intermediate`
                          ? `実務表現を中心に`
                          : `自然な速度と抑揚`}
                    </small>
                  </button>
                ))}
              </div>
            </div>
            <label>
              <span>主な目的</span>
              <select
                value={onboardGoal}
                onChange={(e) => setOnboardGoal(e.target.value)}
              >
                <option>海外プロジェクト</option>
                <option>会議・プレゼン</option>
                <option>旅行・日常会話</option>
                <option>総合的な発音改善</option>
              </select>
            </label>
            <label className="consent-check">
              <input
                type="checkbox"
                checked={consentChecked}
                onChange={(e) => setConsentChecked(e.target.checked)}
              />
              <span>
                <strong>録音データの扱いを確認しました</strong>
                <small>
                  録音は提出時だけOpenAIのAI解析へ送信されます。結果と録音はこのブラウザ内に保存され、聴き比べに使います。
                </small>
              </span>
            </label>
          </div>
          <DialogFooter>
            <Button
              className="primary-cta onboarding-cta"
              disabled={!consentChecked || !onboardEmail}
              onClick={() =>
                setStore((e) => ({
                  ...e,
                  onboarded: !0,
                  email: onboardEmail,
                  level: onboardLevel,
                  goal: onboardGoal,
                }))
              }
            >
              {`学習を始める `}
              <ArrowRight />
            </Button>
          </DialogFooter>
          <p className="onboarding-footnote">
            <ShieldCheck />
            {` 学習履歴はこのブラウザに保存され、別の端末とは同期されません。`}
          </p>
        </DialogContent>
      </Dialog>
    </div>
  );
}
