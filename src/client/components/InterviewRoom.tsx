import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Bot,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  FileCode,
  FilePlus2,
  FlaskConical,
  FolderTree,
  Lock,
  Loader2,
  Maximize2,
  Minimize2,
  Minus,
  PanelLeftClose,
  PanelLeftOpen,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Send,
  SendHorizonal,
  ShieldCheck,
  Terminal,
  Video,
  XCircle,
} from 'lucide-react';
import type { ChatMessage, InterviewSession, TestRunRecord, WorkspaceFile } from '../../shared/types';
import { api } from '../api';
import { useCamera } from '../hooks/useCamera';
import { useVideoPresence } from '../hooks/useVideoPresence';
import { useVoice } from '../hooks/useVoice';
import { MarkdownView } from '../utils/markdown';
import { CodeEditor, type CursorPositionInfo } from './CodeEditor';
import { LiveCallPanel } from './LiveCallPanel';

interface InterviewRoomProps {
  initialSession: InterviewSession;
  onExitToLobby: () => void;
  onGraded: (completedSession: InterviewSession) => void;
}

function formatClock(totalSec: number): string {
  const clamped = Math.max(0, Math.floor(totalSec));
  const m = Math.floor(clamped / 60);
  const s = clamped % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

const IDE_AI_QUICK_CHIPS = [
  'Explain the files and where the bug or missing behavior is.',
  'Generate a clean implementation for the open file.',
  'Check why the visible test is failing and suggest a patch.',
];

export function InterviewRoom({
  initialSession,
  onExitToLobby,
  onGraded,
}: InterviewRoomProps) {
  const [session, setSession] = useState<InterviewSession>(initialSession);
  const [files, setFiles] = useState<WorkspaceFile[]>(initialSession.files);
  const [activeFilePath, setActiveFilePath] = useState<string>(
    initialSession.files.find((f) => !f.isTest)?.path || initialSession.files[0]?.path || ''
  );
  const [remainingSeconds, setRemainingSeconds] = useState<number>(initialSession.remainingSeconds);
  const [timerPaused, setTimerPaused] = useState(false);

  // LeetCode-style Left Pane & Editor Controls
  const [showBriefPane, setShowBriefPane] = useState(true);
  const [leftTab, setLeftTab] = useState<'description' | 'files'>('description');
  const [editorFontSize, setEditorFontSize] = useState<number>(14);
  const [wideCodeMode, setWideCodeMode] = useState(false);
  const [cursorInfo, setCursorInfo] = useState<CursorPositionInfo>({
    line: 1,
    col: 1,
    totalLines: 1,
  });

  const [addingFile, setAddingFile] = useState(false);
  const [newFileName, setNewFileName] = useState('');

  const [saveState, setSaveState] = useState<'saved' | 'saving' | 'dirty'>('saved');
  const [runningTests, setRunningTests] = useState(false);
  const [activeTestRun, setActiveTestRun] = useState<TestRunRecord | null>(
    initialSession.testRuns[initialSession.testRuns.length - 1] || null
  );

  const isAiInsideMode = session.config.mode === 'ai-assisted';
  const currentPhase = session.phase || 'coding';
  const defenseTurnCount = session.defenseTurnCount || 0;

  // Start with the bottom dock collapsed so 80%+ of vertical height shows clean code like LeetCode!
  const [workbenchOpen, setWorkbenchOpen] = useState(false);
  const [workbenchExpanded, setWorkbenchExpanded] = useState(false);
  const [workbenchTab, setWorkbenchTab] = useState<'ai' | 'tests'>(
    isAiInsideMode && currentPhase === 'coding' ? 'ai' : 'tests'
  );
  const [copilotInput, setCopilotInput] = useState('');

  const [streamingChannel, setStreamingChannel] = useState<'interviewer' | 'copilot' | null>(null);
  const [streamingDraft, setStreamingDraft] = useState('');
  const [chatError, setChatError] = useState<string | null>(null);

  // Explicit 2-Round Transition Modal & Early-Finish Safety Guard
  const [startingDefense, setStartingDefense] = useState(false);
  const [showRoundTransitionModal, setShowRoundTransitionModal] = useState(false);
  const [confirmEarlyFinishOpen, setConfirmEarlyFinishOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const filesRef = useRef(files);
  filesRef.current = files;
  const remainingRef = useRef(remainingSeconds);
  remainingRef.current = remainingSeconds;
  const streamingChannelRef = useRef(streamingChannel);
  streamingChannelRef.current = streamingChannel;
  const activeStreamAbortRef = useRef<AbortController | null>(null);
  const copilotEndRef = useRef<HTMLDivElement | null>(null);
  const greetedSessionIdRef = useRef<string | null>(null);

  const camera = useCamera(true);

  const triggerChatStreamRef = useRef<
    (
      channel: 'interviewer' | 'copilot',
      messageText: string | undefined,
      trigger?: 'user' | 'proactive-test' | 'proactive-copilot' | 'proactive-video',
      videoMeta?: { presence?: string; event?: string }
    ) => Promise<void>
  >(async () => {});

  const videoTracker = useVideoPresence({
    videoEl: camera.videoEl,
    cameraOn: camera.cameraOn,
    cameraStarting: camera.cameraStarting,
    enabled: !submitting,
    onSustainedAlert: (reason) => {
      if (streamingChannelRef.current || submitting || startingDefense) return;
      triggerChatStreamRef.current('interviewer', undefined, 'proactive-video', {
        presence: reason,
        event: reason,
      });
    },
  });

  const videoStatusRef = useRef(videoTracker.status);
  videoStatusRef.current = videoTracker.status;

  const voice = useVoice({
    onUtteranceReady: (spokenText) => {
      if (submitting || startingDefense) return;
      // Never drop the candidate's spoken answer! If a background check-in or old stream is running, interrupt it cleanly.
      if (activeStreamAbortRef.current) {
        activeStreamAbortRef.current.abort();
        activeStreamAbortRef.current = null;
        streamingChannelRef.current = null;
        setStreamingChannel(null);
      }
      setShowRoundTransitionModal(false);
      triggerChatStreamRef.current('interviewer', spokenText, 'user', {
        presence: videoStatusRef.current,
      });
    },
    silenceMs: 2400,
  });

  const triggerChatStream = useCallback(
    async (
      channel: 'interviewer' | 'copilot',
      messageText: string | undefined,
      trigger: 'user' | 'proactive-test' | 'proactive-copilot' | 'proactive-video' = 'user',
      videoMeta?: { presence?: string; event?: string }
    ) => {
      // Background proactive triggers skip politely if a stream is already active;
      // explicit user actions (spoken voice or IDE AI prompt) supersede any stale background stream!
      if (streamingChannelRef.current) {
        if (trigger !== 'user') return;
        activeStreamAbortRef.current?.abort();
        activeStreamAbortRef.current = null;
      }

      setChatError(null);

      if (trigger === 'user' && messageText?.trim()) {
        const optimisticMsg: ChatMessage = {
          id: `local-${Date.now()}`,
          channel,
          role: 'user',
          content: messageText.trim(),
          timestamp: new Date().toISOString(),
          trigger: 'user',
        };
        setSession((prev) => ({
          ...prev,
          messages: [...prev.messages, optimisticMsg],
          defenseTurnCount:
            channel === 'interviewer' && prev.phase === 'defense'
              ? (prev.defenseTurnCount || 1) + 1
              : prev.defenseTurnCount,
        }));
      }

      const abortCtrl = new AbortController();
      activeStreamAbortRef.current = abortCtrl;
      setStreamingChannel(channel);
      streamingChannelRef.current = channel;
      setStreamingDraft('');

      if (channel === 'interviewer') {
        voice.beginStreamingSpeech();
      }

      try {
        await api.streamChat(
          session.id,
          {
            channel,
            message: messageText,
            trigger,
            videoPresence: videoMeta?.presence || videoStatusRef.current,
            videoEvent: videoMeta?.event,
            activeFilePath,
            files: filesRef.current,
            remainingSeconds: remainingRef.current,
          },
          {
            onToken: (delta) => {
              if (activeStreamAbortRef.current !== abortCtrl) return;
              setStreamingDraft((prev) => prev + delta);
              if (channel === 'interviewer') {
                voice.feedStreamingSpeechToken(delta);
              }
            },
            onDone: (_finalMsg, updatedSession) => {
              if (activeStreamAbortRef.current !== abortCtrl) return;
              setSession(updatedSession);
              if (channel === 'interviewer') {
                voice.finalizeStreamingSpeech();
              }
            },
            onError: (errMsg) => {
              if (activeStreamAbortRef.current !== abortCtrl) return;
              if (channel === 'interviewer') {
                voice.finalizeStreamingSpeech();
              }
              setChatError(errMsg);
            },
          },
          abortCtrl.signal
        );
      } finally {
        if (activeStreamAbortRef.current === abortCtrl) {
          activeStreamAbortRef.current = null;
          streamingChannelRef.current = null;
          setStreamingChannel(null);
          setStreamingDraft('');
        }
      }
    },
    [activeFilePath, session.id, voice]
  );

  triggerChatStreamRef.current = triggerChatStream;

  // Speak opening greeting aloud on fresh session
  useEffect(() => {
    if (greetedSessionIdRef.current === initialSession.id) return;
    greetedSessionIdRef.current = initialSession.id;
    const lastMsg = initialSession.messages[initialSession.messages.length - 1];
    if (lastMsg?.role === 'assistant' && initialSession.messages.length <= 2) {
      const t = setTimeout(() => {
        voice.speakFullText(lastMsg.content);
      }, 450);
      return () => clearTimeout(t);
    }
  }, [initialSession.id, initialSession.messages, voice]);

  useEffect(() => {
    if (timerPaused || submitting || remainingSeconds <= 0) return;
    const id = setInterval(() => {
      setRemainingSeconds((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => clearInterval(id);
  }, [timerPaused, submitting, remainingSeconds <= 0]);

  useEffect(() => {
    if (saveState !== 'dirty' || currentPhase === 'defense') return;
    const t = setTimeout(async () => {
      setSaveState('saving');
      try {
        await api.saveWorkspace(session.id, {
          files: filesRef.current,
          remainingSeconds: remainingRef.current,
        });
        setSaveState('saved');
      } catch {
        setSaveState('dirty');
      }
    }, 2200);
    return () => clearTimeout(t);
  }, [currentPhase, files, saveState, session.id]);

  useEffect(() => {
    if (workbenchTab === 'ai' && workbenchOpen) {
      copilotEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [session.messages.length, streamingDraft, workbenchTab, workbenchOpen]);

  const activeFile = useMemo(
    () => files.find((f) => f.path === activeFilePath) || files[0],
    [files, activeFilePath]
  );

  const starterMap = useMemo(
    () => new Map(session.starterFiles.map((f) => [f.path, f.content])),
    [session.starterFiles]
  );

  const modifiedFilesCount = useMemo(
    () => files.filter((f) => starterMap.get(f.path) !== f.content).length,
    [files, starterMap]
  );

  const updateActiveFileContent = useCallback(
    (nextContent: string) => {
      if (currentPhase === 'defense') return;
      setFiles((prev) =>
        prev.map((f) => (f.path === activeFilePath ? { ...f, content: nextContent } : f))
      );
      setSaveState('dirty');
    },
    [activeFilePath, currentPhase]
  );

  const handleRunTests = useCallback(async () => {
    if (runningTests || submitting) return;
    setRunningTests(true);
    setWorkbenchOpen(true);
    setWorkbenchTab('tests');
    try {
      const res = await api.runVisibleTests(session.id, {
        files: filesRef.current,
        remainingSeconds: remainingRef.current,
      });
      setActiveTestRun(res.testRun);
      setSession(res.session);
      setSaveState('saved');

      if (res.shouldProactiveCheckIn && !streamingChannelRef.current && currentPhase === 'coding') {
        triggerChatStream('interviewer', undefined, 'proactive-test');
      }
    } catch (err) {
      setActiveTestRun({
        id: `err-${Date.now()}`,
        timestamp: new Date().toISOString(),
        scope: 'visible',
        executionMode: 'local',
        passed: false,
        exitCode: 1,
        durationMs: 0,
        stdout: '',
        stderr: err instanceof Error ? err.message : String(err),
        summary: 'Test execution error',
      });
    } finally {
      setRunningTests(false);
    }
  }, [currentPhase, runningTests, session.id, submitting, triggerChatStream]);

  const handleApplyCopilotCode = useCallback(
    async (targetFile: string, newCode: string) => {
      if (currentPhase === 'defense') return;
      let nextFiles: WorkspaceFile[] = [];
      setFiles((prev) => {
        const exists = prev.some((f) => f.path === targetFile);
        nextFiles = exists
          ? prev.map((f) => (f.path === targetFile ? { ...f, content: newCode } : f))
          : [...prev, { path: targetFile, content: newCode, isTest: false }];
        return nextFiles;
      });
      setActiveFilePath(targetFile);

      const saved = await api.saveWorkspace(session.id, {
        files: nextFiles,
        remainingSeconds: remainingRef.current,
        copilotApply: {
          targetFile,
          snippetPreview: newCode.slice(0, 240),
        },
      });
      setSession(saved.session);
      setSaveState('saved');

      if (!streamingChannelRef.current) {
        triggerChatStream('interviewer', undefined, 'proactive-copilot');
      }
    },
    [currentPhase, session.id, triggerChatStream]
  );

  // Transition Round 1 (Coding) -> Round 2 (Live Spoken Question & Answer Round)
  const handleStartCodeDefense = useCallback(async () => {
    if (startingDefense || submitting || currentPhase === 'defense') {
      return;
    }
    // Cancel any in-flight Round 1 background commentary immediately so Submit NEVER feels blocked!
    if (activeStreamAbortRef.current) {
      activeStreamAbortRef.current.abort();
      activeStreamAbortRef.current = null;
    }
    setChatError(null);
    setStartingDefense(true);
    setShowRoundTransitionModal(true);

    const primarySource = filesRef.current.find((f) => !f.isTest);
    if (primarySource) {
      setActiveFilePath(primarySource.path);
    }
    setWorkbenchOpen(false);
    setWideCodeMode(false);
    setFiles((prev) => prev.map((f) => ({ ...f, readOnly: true })));
    setSession((prev) => ({ ...prev, phase: 'defense', defenseTurnCount: 1 }));

    const abortCtrl = new AbortController();
    activeStreamAbortRef.current = abortCtrl;
    setStreamingChannel('interviewer');
    streamingChannelRef.current = 'interviewer';
    setStreamingDraft('');
    voice.beginStreamingSpeech();

    try {
      await api.startCodeDefense(
        session.id,
        {
          files: filesRef.current,
          remainingSeconds: remainingRef.current,
        },
        {
          onToken: (delta) => {
            if (activeStreamAbortRef.current !== abortCtrl) return;
            setStreamingDraft((prev) => prev + delta);
            voice.feedStreamingSpeechToken(delta);
          },
          onDone: (_msg, updatedSession) => {
            if (activeStreamAbortRef.current !== abortCtrl) return;
            setSession(updatedSession);
            setFiles(updatedSession.files);
            voice.finalizeStreamingSpeech();
          },
          onError: (errMsg) => {
            if (activeStreamAbortRef.current !== abortCtrl) return;
            voice.finalizeStreamingSpeech();
            setChatError(errMsg);
          },
        },
        abortCtrl.signal
      );
    } finally {
      setStartingDefense(false);
      if (activeStreamAbortRef.current === abortCtrl) {
        activeStreamAbortRef.current = null;
        streamingChannelRef.current = null;
        setStreamingChannel(null);
        setStreamingDraft('');
      }
    }
  }, [currentPhase, session.id, startingDefense, submitting, voice]);

  const handleResetCurrentFile = () => {
    if (!activeFile || currentPhase === 'defense') return;
    const orig = starterMap.get(activeFile.path);
    if (orig !== undefined) {
      updateActiveFileContent(orig);
    }
  };

  const handleCreateNewFile = () => {
    if (currentPhase === 'defense') return;
    const cleaned = newFileName.trim().replace(/^\/+/, '');
    if (!cleaned) return;
    if (!files.some((f) => f.path === cleaned)) {
      setFiles((prev) => [...prev, { path: cleaned, content: '', isTest: false }]);
      setSaveState('dirty');
    }
    setActiveFilePath(cleaned);
    setNewFileName('');
    setAddingFile(false);
  };

  const handleExit = async () => {
    voice.stopSpeaking();
    camera.stopCamera();
    await api
      .saveWorkspace(session.id, {
        files: filesRef.current,
        remainingSeconds: remainingRef.current,
      })
      .catch(() => {});
    onExitToLobby();
  };

  const executeFinalSubmitAndGrade = async () => {
    if (submitting) return;
    setConfirmEarlyFinishOpen(false);
    setShowRoundTransitionModal(false);
    voice.stopSpeaking();
    camera.stopCamera();
    setSubmitError(null);
    setSubmitting(true);
    try {
      const cameraSummary = videoTracker.buildSummary();
      const res = await api.submitSession(session.id, {
        files: filesRef.current,
        remainingSeconds: remainingRef.current,
        cameraSummary,
      });
      onGraded(res.session);
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : String(err));
      setSubmitting(false);
    }
  };

  const interviewerMessages = useMemo(
    () => session.messages.filter((m) => m.channel === 'interviewer'),
    [session.messages]
  );

  const copilotMessages = useMemo(
    () => session.messages.filter((m) => m.channel === 'copilot'),
    [session.messages]
  );

  const latestInterviewerQuestion = useMemo(() => {
    if (streamingChannel === 'interviewer' && streamingDraft) return streamingDraft;
    const last = [...interviewerMessages].reverse().find((m) => m.role === 'assistant');
    return last?.content || '';
  }, [interviewerMessages, streamingChannel, streamingDraft]);

  const timerUrgent = remainingSeconds <= 300;
  const timerCritical = remainingSeconds <= 60;
  const defenseDone = currentPhase === 'defense' && defenseTurnCount > 3;

  const handleRequestFinishRound2 = () => {
    if (startingDefense || submitting) return;
    if (!defenseDone) {
      setConfirmEarlyFinishOpen(true);
      return;
    }
    executeFinalSubmitAndGrade();
  };

  const toggleWideCode = () => {
    setWideCodeMode((prev) => {
      const next = !prev;
      setShowBriefPane(!next);
      return next;
    });
  };

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-[#f7f9fc] text-slate-900">
      {/* TOP STUDIO HEADER WITH EXPLICIT 2-ROUND STEPPER */}
      <header className="flex h-14 shrink-0 items-center justify-between gap-3 border-b border-slate-200 bg-white px-3.5">
        <div className="flex min-w-0 items-center gap-2">
          <button
            type="button"
            onClick={handleExit}
            className="inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 hover:text-slate-900"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Lobby
          </button>

          <button
            type="button"
            onClick={() => {
              setShowBriefPane((v) => !v);
              setWideCodeMode(false);
            }}
            aria-label={showBriefPane ? 'Hide Problem Panel' : 'Show Problem Panel'}
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-slate-300 bg-white text-slate-700 transition hover:bg-slate-50 hover:text-slate-900"
          >
            {showBriefPane ? (
              <PanelLeftClose className="h-4 w-4" />
            ) : (
              <PanelLeftOpen className="h-4 w-4" />
            )}
          </button>

          <h1 className="max-w-[240px] truncate text-sm font-bold text-slate-900 xl:max-w-[310px]">
            {session.title}
          </h1>

          {/* EXPLICIT TWO-ROUND PROGRESS STEPPER */}
          <div
            className="hidden items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 p-1 lg:flex"
            aria-label="Interview rounds"
          >
            <span
              className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-semibold transition ${
                currentPhase === 'coding'
                  ? 'bg-blue-700 text-white shadow-2xs'
                  : 'bg-green-50 text-green-800'
              }`}
            >
              {currentPhase === 'defense' ? (
                <Check className="h-3.5 w-3.5 text-green-700" />
              ) : (
                <span className="flex h-4 w-4 items-center justify-center rounded-full bg-white/20 font-mono text-[10px]">
                  1
                </span>
              )}
              <span>1. Coding Round</span>
            </span>

            <ArrowRight className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />

            <span
              className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-semibold transition ${
                currentPhase === 'defense'
                  ? 'bg-indigo-700 text-white shadow-2xs'
                  : 'text-slate-600'
              }`}
            >
              <span
                className={`flex h-4 w-4 items-center justify-center rounded-full font-mono text-[10px] ${
                  currentPhase === 'defense' ? 'bg-white/20 text-white' : 'bg-slate-200 text-slate-700'
                }`}
              >
                2
              </span>
              <span>
                2. Code Q&amp;A Round
                {currentPhase === 'defense'
                  ? defenseDone
                    ? ' (Done ✓)'
                    : ` (Q${Math.max(1, defenseTurnCount)}/3)`
                  : ''}
              </span>
            </span>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <div className="hidden items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-700 2xl:flex">
            <span className="h-2 w-2 rounded-full bg-green-600" />
            <span className="font-mono">
              {session.config.engine}
              {session.config.model ? `:${session.config.model.split('/').pop()}` : ''}
            </span>
          </div>

          {/* Countdown Timer */}
          <div
            className={`flex min-h-9 items-center gap-1.5 rounded-lg border px-2.5 py-1 font-mono text-xs font-bold tabular-nums ${
              timerCritical
                ? 'border-red-300 bg-red-50 text-red-800'
                : timerUrgent
                  ? 'border-amber-300 bg-amber-50 text-amber-900'
                  : 'border-slate-300 bg-white text-slate-900'
            }`}
          >
            <Clock className="h-3.5 w-3.5" />
            <span>{formatClock(remainingSeconds)}</span>
            <button
              type="button"
              onClick={() => setTimerPaused((p) => !p)}
              aria-label={timerPaused ? 'Resume timer' : 'Pause timer'}
              className="ml-0.5 rounded p-1 text-slate-600 hover:bg-slate-100 hover:text-slate-900"
            >
              {timerPaused ? <Play className="h-3 w-3" /> : <Pause className="h-3 w-3" />}
            </button>
          </div>

          {/* Round-Specific Primary Header Button (Never blocked by background interviewer thinking!) */}
          {currentPhase === 'coding' ? (
            <button
              type="button"
              onClick={handleStartCodeDefense}
              disabled={startingDefense || submitting}
              className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-blue-700 px-3.5 py-1.5 text-xs font-semibold text-white shadow-2xs transition hover:bg-blue-800 disabled:opacity-50"
            >
              <span>Submit Round 1 &amp; Start Q&amp;A</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          ) : (
            <button
              type="button"
              onClick={handleRequestFinishRound2}
              disabled={submitting || startingDefense}
              className={`inline-flex min-h-9 items-center gap-1.5 rounded-lg border px-3.5 py-1.5 text-xs font-semibold transition disabled:opacity-50 ${
                defenseDone
                  ? 'border-green-700 bg-green-700 text-white shadow-2xs hover:bg-green-800'
                  : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50 hover:text-slate-900'
              }`}
            >
              {submitting ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  Grading...
                </>
              ) : startingDefense ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-indigo-700" />
                  Preparing Round 2...
                </>
              ) : defenseDone ? (
                <>
                  <SendHorizonal className="h-3.5 w-3.5" />
                  Complete &amp; View Scorecard
                </>
              ) : (
                <span>End Q&amp;A Early</span>
              )}
            </button>
          )}
        </div>
      </header>

      {/* MAIN 3-PANE LEETCODE-STYLE DAYLIGHT WORKSPACE */}
      <div className="flex min-h-0 flex-1">
        {/* PANE 1: LeetCode-Style Problem Description & File Explorer Tabs */}
        {showBriefPane && (
          <aside className="flex w-[335px] shrink-0 flex-col border-r border-slate-200 bg-white">
            {/* LeetCode Panel Tabs */}
            <div className="flex h-10 shrink-0 items-center justify-between border-b border-slate-200 bg-slate-50 px-2">
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setLeftTab('description')}
                  className={`inline-flex min-h-7 items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-semibold transition ${
                    leftTab === 'description'
                      ? 'bg-white text-blue-800 shadow-2xs ring-1 ring-slate-200'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <BookOpen className="h-3.5 w-3.5 text-blue-700" />
                  Description
                </button>
                <button
                  type="button"
                  onClick={() => setLeftTab('files')}
                  className={`inline-flex min-h-7 items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-semibold transition ${
                    leftTab === 'files'
                      ? 'bg-white text-blue-800 shadow-2xs ring-1 ring-slate-200'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <FolderTree className="h-3.5 w-3.5 text-slate-600" />
                  Files ({files.length})
                </button>
              </div>

              <span className="rounded border border-slate-200 bg-white px-2 py-0.5 font-mono text-[11px] font-semibold text-slate-700">
                {session.config.language}
              </span>
            </div>

            {leftTab === 'description' ? (
              <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
                {/* LeetCode Metadata Chips */}
                <div className="mb-3.5 flex flex-wrap items-center gap-1.5 border-b border-slate-100 pb-3">
                  <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold uppercase text-emerald-800">
                    {session.config.difficulty}
                  </span>
                  <span className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 text-[11px] font-medium text-slate-700">
                    {session.config.track}
                  </span>
                  {isAiInsideMode && (
                    <span className="rounded-full border border-indigo-200 bg-indigo-50 px-2.5 py-0.5 text-[11px] font-semibold text-indigo-800">
                      AI Assistant Allowed
                    </span>
                  )}
                </div>

                <MarkdownView content={session.problemBriefMarkdown} />
              </div>
            ) : (
              <div className="min-h-0 flex-1 overflow-y-auto p-3.5">
                <div className="mb-3 flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-800">
                    Project Workspace ({files.length} files)
                  </span>
                  {currentPhase === 'coding' && (
                    <button
                      type="button"
                      onClick={() => setAddingFile((v) => !v)}
                      className="inline-flex min-h-7 items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50 hover:text-slate-900"
                    >
                      <FilePlus2 className="h-3.5 w-3.5" />
                      New File
                    </button>
                  )}
                </div>

                {addingFile && currentPhase === 'coding' && (
                  <div className="mb-3 flex gap-1.5">
                    <label htmlFor="new-file-input" className="sr-only">
                      New file name
                    </label>
                    <input
                      id="new-file-input"
                      type="text"
                      value={newFileName}
                      onChange={(e) => setNewFileName(e.target.value)}
                      onKeyDown={(e) => e.key === 'Enter' && handleCreateNewFile()}
                      placeholder="helper.py"
                      className="min-w-0 flex-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 placeholder-slate-500 focus:border-blue-700 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={handleCreateNewFile}
                      className="rounded-md bg-blue-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-800"
                    >
                      Add
                    </button>
                  </div>
                )}

                <div className="space-y-1">
                  {files.map((f) => {
                    const isActive = f.path === activeFile?.path;
                    const isDirty = starterMap.get(f.path) !== f.content;
                    return (
                      <button
                        key={f.path}
                        type="button"
                        onClick={() => setActiveFilePath(f.path)}
                        className={`flex min-h-9 w-full items-center justify-between rounded-lg px-3 py-2 text-left font-mono text-xs transition ${
                          isActive
                            ? 'bg-blue-50 font-semibold text-blue-900 ring-1 ring-blue-200'
                            : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900'
                        }`}
                      >
                        <span className="flex min-w-0 items-center gap-2 truncate">
                          {f.isTest ? (
                            <FlaskConical className="h-3.5 w-3.5 shrink-0 text-blue-700" />
                          ) : (
                            <FileCode className="h-3.5 w-3.5 shrink-0 text-slate-500" />
                          )}
                          <span className="truncate">{f.path}</span>
                        </span>
                        <span className="flex items-center gap-1.5">
                          {f.isTest && (
                            <span className="rounded border border-blue-200 bg-blue-50 px-1.5 py-0.2 font-sans text-[10px] font-semibold text-blue-800">
                              Test
                            </span>
                          )}
                          {isDirty && (
                            <span className="h-2 w-2 rounded-full bg-amber-600" title="Modified" />
                          )}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </aside>
        )}

        {/* PANE 2: Spacious LeetCode Code Editor + Collapsible Test/AI Dock */}
        <main className="flex min-w-0 flex-1 flex-col bg-white">
          {/* ROUND 2 PROMINENT ACTIVE Q&A BANNER */}
          {currentPhase === 'defense' && (
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-indigo-200 bg-indigo-50 px-4 py-2.5 text-xs text-indigo-950">
              <div className="flex items-center gap-2.5">
                <span className="inline-flex items-center gap-1 rounded-md bg-indigo-700 px-2 py-0.5 text-[11px] font-bold text-white">
                  <ShieldCheck className="h-3.5 w-3.5" />
                  ROUND 2: LIVE CODE Q&amp;A
                </span>
                <span className="font-medium">
                  {defenseDone ? (
                    <>
                      All 3 spoken questions completed! Click{' '}
                      <strong>Complete &amp; View Scorecard</strong> whenever you&apos;re ready.
                    </>
                  ) : (
                    <>
                      <Lock className="mr-1 inline h-3.5 w-3.5 text-indigo-700" />
                      Code is locked read-only •{' '}
                      <strong>Question {Math.max(1, defenseTurnCount)} of 3:</strong> Refer to your
                      line numbers below and answer {voice.activeSpeakerName} out loud.
                    </>
                  )}
                </span>
              </div>
              {defenseDone && (
                <button
                  type="button"
                  onClick={executeFinalSubmitAndGrade}
                  className="shrink-0 rounded-lg bg-green-700 px-3.5 py-1.5 text-xs font-semibold text-white shadow-2xs hover:bg-green-800"
                >
                  Complete &amp; View Scorecard →
                </button>
              )}
            </div>
          )}

          {/* LeetCode-Style Editor Tab Bar & Font/Layout Controls */}
          <div className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-slate-200 bg-[#f8fafc] px-2">
            <div className="flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto">
              {files.map((f) => {
                const active = f.path === activeFile?.path;
                const isDirty = starterMap.get(f.path) !== f.content;
                return (
                  <button
                    key={f.path}
                    type="button"
                    onClick={() => setActiveFilePath(f.path)}
                    className={`relative inline-flex h-10 shrink-0 items-center gap-1.5 border-r border-slate-200/80 px-3.5 font-mono text-xs transition ${
                      active
                        ? 'bg-white font-semibold text-blue-800'
                        : 'text-slate-600 hover:bg-slate-200/50 hover:text-slate-900'
                    }`}
                  >
                    {active && (
                      <span className="absolute top-0 right-0 left-0 h-[2px] bg-blue-700" />
                    )}
                    {f.isTest ? (
                      <FlaskConical className="h-3.5 w-3.5 text-blue-700" />
                    ) : (
                      <FileCode className="h-3.5 w-3.5 text-slate-500" />
                    )}
                    <span>{f.path}</span>
                    {isDirty && <span className="h-1.5 w-1.5 rounded-full bg-amber-600" />}
                  </button>
                );
              })}
            </div>

            {/* Editor Toolbar: Font Size, Reset, Wide View */}
            <div className="flex shrink-0 items-center gap-1.5 pr-1">
              <div
                className="hidden items-center rounded-md border border-slate-200 bg-white sm:inline-flex"
                aria-label="Editor font size"
              >
                <button
                  type="button"
                  onClick={() => setEditorFontSize((s) => Math.max(12, s - 1))}
                  aria-label="Decrease code font size"
                  className="px-1.5 py-1 text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                >
                  <Minus className="h-3 w-3" />
                </button>
                <span className="px-1.5 font-mono text-[11px] font-semibold text-slate-700 tabular-nums">
                  {editorFontSize}px
                </span>
                <button
                  type="button"
                  onClick={() => setEditorFontSize((s) => Math.min(19, s + 1))}
                  aria-label="Increase code font size"
                  className="px-1.5 py-1 text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                >
                  <Plus className="h-3 w-3" />
                </button>
              </div>

              {currentPhase === 'coding' &&
                activeFile &&
                starterMap.has(activeFile.path) &&
                starterMap.get(activeFile.path) !== activeFile.content && (
                  <button
                    type="button"
                    onClick={handleResetCurrentFile}
                    title="Reset file to starter template"
                    className="inline-flex min-h-7 items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-0.5 text-xs font-medium text-slate-700 hover:bg-slate-100 hover:text-slate-900"
                  >
                    <RotateCcw className="h-3 w-3" />
                    <span className="hidden xl:inline">Reset</span>
                  </button>
                )}

              <button
                type="button"
                onClick={toggleWideCode}
                title={wideCodeMode ? 'Restore Problem Panel' : 'Wide Code View'}
                className="inline-flex min-h-7 items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-0.5 text-xs font-medium text-slate-700 hover:bg-slate-100 hover:text-slate-900"
              >
                {wideCodeMode ? (
                  <Minimize2 className="h-3.5 w-3.5 text-blue-700" />
                ) : (
                  <Maximize2 className="h-3.5 w-3.5" />
                )}
                <span className="hidden xl:inline">{wideCodeMode ? 'Split' : 'Wide'}</span>
              </button>
            </div>
          </div>

          {/* Spacious Full-Height CodeMirror 6 Surface */}
          <div className="min-h-0 flex-1 overflow-hidden">
            {activeFile && (
              <CodeEditor
                filePath={activeFile.path}
                languageHint={session.config.language}
                value={activeFile.content}
                fontSize={editorFontSize}
                readOnly={currentPhase === 'defense' || Boolean(activeFile.readOnly)}
                onChange={updateActiveFileContent}
                onCursorChange={setCursorInfo}
                onRunShortcut={handleRunTests}
                onSaveShortcut={async () => {
                  if (currentPhase === 'defense') return;
                  setSaveState('saving');
                  await api.saveWorkspace(session.id, {
                    files: filesRef.current,
                    remainingSeconds: remainingRef.current,
                  });
                  setSaveState('saved');
                }}
              />
            )}
          </div>

          {/* Subtle IDE Status Line */}
          <div className="flex h-6 shrink-0 items-center justify-between border-t border-slate-100 bg-[#f8fafc] px-3 font-mono text-[11px] text-slate-600 tabular-nums">
            <div className="flex items-center gap-3">
              <span>
                Ln {cursorInfo.line}, Col {cursorInfo.col}
              </span>
              <span>{cursorInfo.totalLines} lines</span>
            </div>
            <div className="flex items-center gap-3">
              <span>{activeFile?.isTest ? 'Visible Test Suite' : session.config.language}</span>
              <span>
                {currentPhase === 'defense'
                  ? 'Read-Only (Round 2 Q&A)'
                  : saveState === 'saving'
                    ? 'Saving...'
                    : saveState === 'dirty'
                      ? 'Unsaved edits'
                      : 'Saved'}
              </span>
            </div>
          </div>

          {/* COLLAPSIBLE DRAWER BODY (Opens when clicking Test Results or AI Code Assistant) */}
          {workbenchOpen && (
            <div
              className={`flex shrink-0 flex-col border-t border-slate-300 bg-white ${
                workbenchExpanded ? 'h-80' : 'h-56'
              }`}
            >
              <div className="flex h-8 shrink-0 items-center justify-between border-b border-slate-200 bg-slate-50 px-3 text-xs">
                <span className="font-semibold text-slate-800">
                  {workbenchTab === 'ai' && isAiInsideMode && currentPhase === 'coding'
                    ? `AI Code Assistant • Editing ${activeFile?.path || 'workspace'}`
                    : `Test Execution Output${activeTestRun ? ` • ${activeTestRun.durationMs}ms` : ''}`}
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setWorkbenchExpanded((v) => !v)}
                    className="rounded px-2 py-0.5 text-[11px] font-medium text-slate-600 hover:bg-slate-200/70 hover:text-slate-900"
                  >
                    {workbenchExpanded ? 'Compact' : 'Expand'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setWorkbenchOpen(false)}
                    className="inline-flex items-center gap-0.5 rounded px-2 py-0.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-200/70"
                  >
                    <ChevronDown className="h-3.5 w-3.5" />
                    Hide
                  </button>
                </div>
              </div>

              <div className="min-h-0 flex-1 overflow-hidden">
                {workbenchTab === 'ai' && isAiInsideMode && currentPhase === 'coding' ? (
                  <div className="flex h-full flex-col">
                    <div className="min-h-0 flex-1 space-y-2.5 overflow-y-auto px-4 py-2.5">
                      {copilotMessages.length === 0 && streamingChannel !== 'copilot' && (
                        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-indigo-200/80 bg-indigo-50/50 px-3 py-2 text-xs text-slate-700">
                          <span>
                            <strong className="font-semibold text-indigo-900">
                              Built-In AI Code Assistant:
                            </strong>{' '}
                            Ask AI to scaffold, fix bugs, or refactor{' '}
                            <code className="font-mono text-indigo-900">{activeFile?.path}</code>,
                            then click <strong>Apply</strong>. Review every line before Round 2 Q&amp;A!
                          </span>
                          <div className="flex flex-wrap gap-1.5">
                            {IDE_AI_QUICK_CHIPS.map((chip) => (
                              <button
                                key={chip}
                                type="button"
                                onClick={() => setCopilotInput(chip)}
                                className="rounded-full border border-indigo-200 bg-white px-2.5 py-0.5 text-[11px] font-medium text-indigo-800 hover:bg-indigo-100"
                              >
                                {chip}
                              </button>
                            ))}
                          </div>
                        </div>
                      )}

                      {copilotMessages.map((msg) => {
                        const isUser = msg.role === 'user';
                        return (
                          <div
                            key={msg.id}
                            className={`rounded-lg border px-3.5 py-2.5 ${
                              isUser
                                ? 'border-indigo-200 bg-indigo-50/70 text-slate-900'
                                : 'border-slate-200 bg-slate-50/50 text-slate-900'
                            }`}
                          >
                            <div className="mb-1 text-[11px] font-semibold text-slate-600">
                              {isUser ? 'Your Prompt' : 'AI Code Suggestion'}
                            </div>
                            <MarkdownView
                              content={msg.content}
                              availableFiles={files.map((f) => f.path)}
                              activeFilePath={activeFile?.path}
                              onApplyCode={!isUser ? handleApplyCopilotCode : undefined}
                            />
                          </div>
                        );
                      })}

                      {streamingChannel === 'copilot' && (
                        <div className="rounded-lg border border-indigo-200 bg-slate-50/60 px-3.5 py-2.5">
                          <div className="mb-1 flex items-center gap-1.5 text-xs font-semibold text-indigo-800">
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            <span>AI generating code...</span>
                          </div>
                          {streamingDraft ? (
                            <MarkdownView content={streamingDraft} />
                          ) : (
                            <span className="text-xs text-slate-600">
                              Inspecting {activeFile?.path}...
                            </span>
                          )}
                        </div>
                      )}

                      <div ref={copilotEndRef} />
                    </div>

                    <div className="flex items-center gap-2 border-t border-slate-200 bg-slate-50 px-3.5 py-2">
                      <label htmlFor="ide-ai-input" className="sr-only">
                        Prompt Built-In AI Code Assistant
                      </label>
                      <input
                        id="ide-ai-input"
                        type="text"
                        value={copilotInput}
                        onChange={(e) => setCopilotInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && copilotInput.trim() && !streamingChannel) {
                            const text = copilotInput.trim();
                            setCopilotInput('');
                            triggerChatStream('copilot', text, 'user');
                          }
                        }}
                        placeholder={`Ask AI to implement, debug, or explain ${activeFile?.path || 'code'}...`}
                        className="min-h-8 min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-3 py-1 text-xs text-slate-900 placeholder-slate-500 focus:border-indigo-600 focus:outline-none"
                      />
                      <button
                        type="button"
                        disabled={Boolean(streamingChannel) || !copilotInput.trim()}
                        onClick={() => {
                          const text = copilotInput.trim();
                          if (!text) return;
                          setCopilotInput('');
                          triggerChatStream('copilot', text, 'user');
                        }}
                        className="inline-flex min-h-8 shrink-0 items-center gap-1.5 rounded-lg bg-indigo-700 px-3 py-1 text-xs font-semibold text-white transition hover:bg-indigo-800 disabled:opacity-40"
                      >
                        <Send className="h-3.5 w-3.5" />
                        Ask AI
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="h-full overflow-y-auto p-3.5 font-mono text-xs leading-relaxed">
                    {runningTests ? (
                      <div className="flex items-center gap-2 text-slate-600">
                        <Loader2 className="h-4 w-4 animate-spin text-blue-700" />
                        Running visible test suite inside isolated sandbox...
                      </div>
                    ) : activeTestRun ? (
                      <div className="space-y-2">
                        <div
                          className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 font-sans text-xs font-semibold ${
                            activeTestRun.passed
                              ? 'border-green-200 bg-green-50 text-green-800'
                              : 'border-red-200 bg-red-50 text-red-800'
                          }`}
                        >
                          {activeTestRun.passed ? (
                            <CheckCircle2 className="h-4 w-4 text-green-700" />
                          ) : (
                            <XCircle className="h-4 w-4 text-red-700" />
                          )}
                          <span>
                            {activeTestRun.passed ? 'Accepted — All Visible Tests Passed' : 'Wrong Answer / Test Failure'}{' '}
                            ({activeTestRun.durationMs}ms)
                          </span>
                        </div>

                        {activeTestRun.stdout && (
                          <pre className="rounded-lg border border-slate-200 bg-slate-50 p-3 whitespace-pre-wrap text-slate-900">
                            {activeTestRun.stdout}
                          </pre>
                        )}
                        {activeTestRun.stderr && (
                          <pre className="rounded-lg border border-red-200 bg-red-50/60 p-3 whitespace-pre-wrap text-red-800">
                            {activeTestRun.stderr}
                          </pre>
                        )}
                      </div>
                    ) : (
                      <div className="text-slate-600">
                        Click <strong className="font-semibold text-slate-900">Run Code</strong> (or
                        press{' '}
                        <kbd className="rounded border border-slate-300 bg-slate-100 px-1.5 py-0.5 text-slate-800">
                          Cmd/Ctrl + Enter
                        </kbd>
                        ) to test your solution against the visible test suite.
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* PINNED LEETCODE BOTTOM ACTION BAR */}
          <div className="flex h-12 shrink-0 items-center justify-between gap-2 border-t border-slate-200 bg-white px-3">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  if (workbenchOpen && workbenchTab === 'tests') {
                    setWorkbenchOpen(false);
                  } else {
                    setWorkbenchOpen(true);
                    setWorkbenchTab('tests');
                  }
                }}
                className={`inline-flex min-h-8 items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-semibold transition ${
                  workbenchOpen && workbenchTab === 'tests'
                    ? 'border-slate-300 bg-slate-100 text-slate-900'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 hover:text-slate-900'
                }`}
              >
                <Terminal className="h-3.5 w-3.5 text-blue-700" />
                <span>Test Results</span>
                {activeTestRun && (
                  <span
                    className={`inline-flex items-center gap-1 rounded-full px-1.5 py-0.2 text-[10px] font-bold ${
                      activeTestRun.passed
                        ? 'bg-green-100 text-green-800'
                        : 'bg-red-100 text-red-800'
                    }`}
                  >
                    {activeTestRun.passed ? 'Passed' : 'Failed'}
                  </span>
                )}
                {workbenchOpen && workbenchTab === 'tests' ? (
                  <ChevronDown className="h-3 w-3 text-slate-500" />
                ) : (
                  <ChevronUp className="h-3 w-3 text-slate-500" />
                )}
              </button>

              {isAiInsideMode && currentPhase === 'coding' && (
                <button
                  type="button"
                  onClick={() => {
                    if (workbenchOpen && workbenchTab === 'ai') {
                      setWorkbenchOpen(false);
                    } else {
                      setWorkbenchOpen(true);
                      setWorkbenchTab('ai');
                    }
                  }}
                  className={`inline-flex min-h-8 items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-semibold transition ${
                    workbenchOpen && workbenchTab === 'ai'
                      ? 'border-indigo-300 bg-indigo-50 text-indigo-900'
                      : 'border-indigo-200 bg-indigo-50/40 text-indigo-800 hover:bg-indigo-50'
                  }`}
                >
                  <Bot className="h-3.5 w-3.5 text-indigo-700" />
                  <span>AI Code Assistant</span>
                  {workbenchOpen && workbenchTab === 'ai' ? (
                    <ChevronDown className="h-3 w-3" />
                  ) : (
                    <ChevronUp className="h-3 w-3" />
                  )}
                </button>
              )}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleRunTests}
                disabled={runningTests}
                className="inline-flex min-h-8 items-center gap-1.5 rounded-lg border border-slate-300 bg-slate-50 px-3 py-1 text-xs font-semibold text-slate-800 transition hover:bg-slate-100 disabled:opacity-50"
              >
                {runningTests ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-blue-700" />
                    Running...
                  </>
                ) : (
                  <>
                    <Play className="h-3 w-3 fill-current text-slate-700" />
                    Run Code (⌘↵)
                  </>
                )}
              </button>

              {currentPhase === 'coding' ? (
                <button
                  type="button"
                  onClick={handleStartCodeDefense}
                  disabled={startingDefense || submitting}
                  className="inline-flex min-h-8 items-center gap-1.5 rounded-lg bg-emerald-700 px-3.5 py-1 text-xs font-semibold text-white shadow-2xs transition hover:bg-emerald-800 disabled:opacity-50"
                >
                  <span>Submit Coding &amp; Start Round 2 Q&amp;A</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              ) : defenseDone ? (
                <button
                  type="button"
                  onClick={executeFinalSubmitAndGrade}
                  disabled={submitting}
                  className="inline-flex min-h-8 items-center gap-1.5 rounded-lg bg-emerald-700 px-3.5 py-1 text-xs font-semibold text-white shadow-2xs transition hover:bg-emerald-800 disabled:opacity-50"
                >
                  <SendHorizonal className="h-3.5 w-3.5" />
                  <span>Complete &amp; View Scorecard</span>
                </button>
              ) : (
                <span className="hidden rounded-md border border-indigo-200 bg-indigo-50 px-2.5 py-1 text-xs font-semibold text-indigo-900 sm:inline-block">
                  Round 2 Live Q&amp;A ({Math.max(1, defenseTurnCount)}/3)
                </span>
              )}
            </div>
          </div>
        </main>

        {/* PANE 3: ALWAYS-ON Live 1-on-1 Video & Hands-Free Voice Call */}
        <aside className="flex w-[355px] shrink-0 flex-col border-l border-slate-200 bg-[#f7f9fc]">
          <div className="flex h-10 shrink-0 items-center justify-between border-b border-slate-200 bg-white px-3.5">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
              <Video className="h-4 w-4 text-blue-700" />
              <span>Live Interviewer Call</span>
            </div>

            <span className="inline-flex items-center gap-1.5 rounded-full border border-green-200 bg-green-50 px-2.5 py-0.5 text-[11px] font-semibold text-green-800">
              <span className="h-2 w-2 rounded-full bg-green-600" />
              On Call
            </span>
          </div>

          <div className="min-h-0 flex-1 overflow-hidden">
            <LiveCallPanel
              phase={currentPhase}
              defenseTurnCount={defenseTurnCount}
              messages={interviewerMessages}
              isThinking={streamingChannel === 'interviewer'}
              streamingDraft={streamingChannel === 'interviewer' ? streamingDraft : ''}
              chatError={chatError}
              modifiedFilesCount={modifiedFilesCount}
              testRunsCount={session.testRuns.length}
              speakerName={voice.activeSpeakerName}
              micEnabled={voice.micEnabled}
              isListening={voice.isListening}
              userSpeakingNow={voice.userSpeakingNow}
              micLevel={voice.micLevel}
              silenceProgress={voice.silenceProgress}
              isTranscribing={voice.isTranscribing}
              ttsEnabled={voice.ttsEnabled}
              isSpeaking={voice.isSpeaking}
              liveUserTranscript={voice.liveUserTranscript}
              voiceError={voice.voiceError}
              voiceStudioOnline={voice.voiceStudioOnline}
              presets={voice.presets}
              selectedPresetId={voice.selectedPresetId}
              onSelectPreset={voice.setSelectedPresetId}
              onTestVoice={() =>
                voice.speakFullText(
                  `Hi, ${voice.activeSpeakerName} here. Audio is crystal clear and ready for your interview.`
                )
              }
              onToggleMic={voice.toggleMic}
              onToggleTts={voice.toggleTts}
              onInterruptAi={voice.stopSpeaking}
              cameraOn={camera.cameraOn}
              cameraStarting={camera.cameraStarting}
              cameraError={camera.cameraError}
              videoPresence={videoTracker.status}
              cameraBadgeText={videoTracker.badgeText}
              cameraGuidanceText={videoTracker.guidanceText}
              cameraLightingLabel={videoTracker.lightingLabel}
              cameraVisiblePercent={videoTracker.visiblePercent}
              faceBox={videoTracker.faceBox}
              attachVideoRef={camera.attachVideoRef}
              onToggleCamera={camera.toggleCamera}
              onSendManualMessage={(txt) => triggerChatStream('interviewer', txt, 'user')}
            />
          </div>
        </aside>
      </div>

      {/* UNMISTAKABLE ROUND 1 -> ROUND 2 TRANSITION DIALOG */}
      {showRoundTransitionModal && !submitting && (
        <div
          className="fixed inset-0 z-40 flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-labelledby="round2-transition-heading"
        >
          <div className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-6 shadow-xl">
            <h2 id="round2-transition-heading" className="text-lg font-bold text-slate-900">
              Now let&apos;s move to Round 2: Live Question &amp; Answer
            </h2>

            <div className="mt-2.5 flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-green-200 bg-green-50 px-3 py-1 text-xs font-bold text-green-800">
                <CheckCircle2 className="h-4 w-4 text-green-700" />
                Round 1 Coding Submitted
              </span>
              <span className="rounded-full border border-indigo-200 bg-indigo-50 px-3 py-1 text-xs font-bold text-indigo-800">
                Round 2 of 2 Starting
              </span>
            </div>

            <p className="mt-2 text-sm leading-relaxed text-slate-600">
              Your code is now locked on screen so you can inspect exact line numbers.{' '}
              <strong>{voice.activeSpeakerName}</strong> will ask{' '}
              <strong>3 spoken engineering questions</strong> about how your implementation behaves,
              edge cases, and what happens if specific lines change.
            </p>

            <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-4">
              {startingDefense || (streamingChannel === 'interviewer' && !streamingDraft) ? (
                <div className="flex items-center gap-3 text-xs font-semibold text-indigo-900">
                  <Loader2 className="h-4 w-4 shrink-0 animate-spin text-indigo-700" />
                  <span>
                    {voice.activeSpeakerName} is reading your submitted files and preparing Question
                    1 of 3...
                  </span>
                </div>
              ) : (
                <div className="space-y-1.5">
                  <div className="text-xs font-bold text-indigo-800">
                    Question 1 of 3 ({voice.isSpeaking ? 'Speaking aloud now' : 'Ready'}):
                  </div>
                  <p className="text-xs leading-relaxed text-slate-800">
                    {latestInterviewerQuestion}
                  </p>
                </div>
              )}
            </div>

            <div className="mt-5 flex items-center justify-between gap-3">
              <span className="text-xs text-slate-500">
                Just speak naturally — your answer sends automatically when you pause.
              </span>
              <button
                type="button"
                disabled={startingDefense && !streamingDraft}
                onClick={() => setShowRoundTransitionModal(false)}
                className="inline-flex min-h-10 shrink-0 items-center gap-1.5 rounded-lg bg-indigo-700 px-4 py-2 text-xs font-semibold text-white transition hover:bg-indigo-800 disabled:opacity-50"
              >
                <span>View My Code &amp; Answer Q1</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* EARLY-EXIT CONFIRMATION GUARD (Prevents accidentally ending Round 2 before answering Q&A!) */}
      {confirmEarlyFinishOpen && !submitting && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-labelledby="early-finish-heading"
        >
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-xl">
            <h2 id="early-finish-heading" className="text-base font-bold text-slate-900">
              End Round 2 Q&amp;A Early?
            </h2>
            <p className="mt-2 text-xs leading-relaxed text-slate-600">
              You are currently on{' '}
              <strong>Question {Math.max(1, defenseTurnCount)} of 3</strong> in the Live Question
              &amp; Answer round. Answering all 3 spoken questions gives you full credit on Code
              Ownership &amp; Defense.
            </p>
            <div className="mt-5 flex justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setConfirmEarlyFinishOpen(false)}
                className="min-h-9 rounded-lg bg-blue-700 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-800"
              >
                Continue Round 2 Q&amp;A
              </button>
              <button
                type="button"
                onClick={executeFinalSubmitAndGrade}
                className="min-h-9 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                End Now &amp; View Scorecard
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Grading Full-Screen Overlay */}
      {(submitting || submitError) && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/35 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-xl">
            {submitError ? (
              <div className="space-y-4">
                <div className="text-base font-bold text-red-700">Grading Interrupted</div>
                <p className="text-xs leading-relaxed text-slate-700">{submitError}</p>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setSubmitError(null)}
                    className="min-h-9 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700"
                  >
                    Back to Room
                  </button>
                  <button
                    type="button"
                    onClick={executeFinalSubmitAndGrade}
                    className="min-h-9 rounded-lg bg-blue-700 px-4 py-2 text-xs font-semibold text-white"
                  >
                    Retry Grading
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-4 text-center">
                <Loader2 className="mx-auto h-8 w-8 animate-spin text-blue-700" />
                <div>
                  <h2 className="text-base font-bold text-slate-900">
                    Grading Round 1 Code &amp; Round 2 Q&amp;A
                  </h2>
                  <p className="mt-1.5 text-xs leading-relaxed text-slate-600">
                    Running visible and hidden edge-case test suites in an isolated sandbox and
                    evaluating your spoken code-defense answers...
                  </p>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
