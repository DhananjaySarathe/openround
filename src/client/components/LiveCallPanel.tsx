import { useState } from 'react';
import {
  AlertTriangle,
  Camera,
  CameraOff,
  ChevronDown,
  ChevronUp,
  Eye,
  Hand,
  Loader2,
  MessageSquareText,
  Mic,
  MicOff,
  Play,
  Radio,
  Send,
  User,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { ChatMessage } from '../../shared/types';
import type { VideoPresenceStatus } from '../hooks/useVideoPresence';
import type { VoicePresetOption } from '../hooks/useVoice';

interface LiveCallPanelProps {
  phase: 'coding' | 'defense';
  defenseTurnCount: number;
  messages: ChatMessage[];
  isThinking: boolean;
  streamingDraft: string;
  chatError: string | null;
  modifiedFilesCount: number;
  testRunsCount: number;
  // Voice & VAD props
  speakerName: string;
  micEnabled: boolean;
  isListening: boolean;
  userSpeakingNow: boolean;
  micLevel: number;
  silenceProgress: number;
  isTranscribing: boolean;
  ttsEnabled: boolean;
  isSpeaking: boolean;
  liveUserTranscript: string;
  voiceError: string | null;
  voiceStudioOnline: boolean;
  presets: VoicePresetOption[];
  selectedPresetId: string;
  onSelectPreset: (id: string) => void;
  onTestVoice: () => void;
  onToggleMic: () => void;
  onToggleTts: () => void;
  onInterruptAi: () => void;
  // Camera & Video Presence props
  cameraOn: boolean;
  cameraStarting: boolean;
  cameraError: string | null;
  videoPresence: VideoPresenceStatus;
  cameraBadgeText: string;
  cameraGuidanceText: string;
  cameraLightingLabel: 'Good Lighting' | 'Low Lighting' | 'Camera Off';
  cameraVisiblePercent: number;
  faceBox: { x: number; y: number; w: number; h: number } | null;
  attachVideoRef: (el: HTMLVideoElement | null) => void;
  onToggleCamera: () => void;
  // Quiet-room accessibility fallback
  onSendManualMessage: (text: string) => void;
}

export function LiveCallPanel({
  phase,
  defenseTurnCount,
  messages,
  isThinking,
  streamingDraft,
  chatError,
  modifiedFilesCount,
  testRunsCount,
  speakerName,
  micEnabled,
  isListening,
  userSpeakingNow,
  micLevel,
  silenceProgress,
  isTranscribing,
  ttsEnabled,
  isSpeaking,
  liveUserTranscript,
  voiceError,
  voiceStudioOnline,
  presets,
  selectedPresetId,
  onSelectPreset,
  onTestVoice,
  onToggleMic,
  onToggleTts,
  onInterruptAi,
  cameraOn,
  cameraStarting,
  cameraError,
  videoPresence,
  cameraBadgeText,
  cameraGuidanceText,
  cameraLightingLabel,
  cameraVisiblePercent,
  faceBox,
  attachVideoRef,
  onToggleCamera,
  onSendManualMessage,
}: LiveCallPanelProps) {
  const [showTranscriptDrawer, setShowTranscriptDrawer] = useState(false);
  const [fallbackText, setFallbackText] = useState('');

  const lastAssistantMsg = [...messages].reverse().find((m) => m.role === 'assistant');
  const activeCaption = isThinking
    ? streamingDraft || 'Reviewing your live code and camera feed...'
    : lastAssistantMsg?.content ||
      'Hi! Speak naturally anytime — once you pause for two seconds I will respond right away.';

  const interviewerState = isSpeaking
    ? {
        label: 'Speaking',
        dot: 'bg-green-600 animate-ping',
        badge: 'border-green-200 bg-green-50 text-green-800',
        frame: 'border-green-300',
      }
    : isThinking || isTranscribing
      ? {
          label: isTranscribing ? 'Hearing You...' : 'Thinking',
          dot: 'bg-blue-600 animate-pulse',
          badge: 'border-blue-200 bg-blue-50 text-blue-800',
          frame: 'border-blue-300',
        }
      : isListening
        ? {
            label: userSpeakingNow ? 'Hearing You Speak' : 'Listening Live',
            dot: 'bg-green-600',
            badge: 'border-green-200 bg-green-50 text-green-800',
            frame: 'border-slate-200',
          }
        : {
            label: 'Mic Muted',
            dot: 'bg-slate-500',
            badge: 'border-slate-200 bg-slate-100 text-slate-700',
            frame: 'border-slate-200',
          };

  const presenceBadge =
    videoPresence === 'in_frame'
      ? {
          text: cameraBadgeText,
          cls: 'border-green-200 bg-white/95 text-green-800',
          border: userSpeakingNow ? 'border-green-500 ring-1 ring-green-500' : 'border-slate-200',
        }
      : videoPresence === 'edge_of_frame'
        ? {
            text: cameraBadgeText,
            cls: 'border-amber-300 bg-amber-50/95 text-amber-900',
            border: 'border-amber-400',
          }
        : videoPresence === 'out_of_frame' || videoPresence === 'camera_covered'
          ? {
              text: cameraBadgeText,
              cls: 'border-red-300 bg-red-50/95 text-red-900',
              border: 'border-red-400 ring-1 ring-red-400',
            }
          : {
              text: cameraBadgeText,
              cls: 'border-slate-200 bg-white/95 text-slate-700',
              border: 'border-slate-200',
            };

  return (
    <div className="flex h-full flex-col justify-between overflow-y-auto bg-[#f7f9fc] p-3">
      <div className="space-y-3">
        {/* Live Round & Telemetry Strip */}
        <div className="flex items-center justify-between rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs">
          <div className="flex items-center gap-1.5 font-semibold text-blue-800">
            <Radio className="h-3.5 w-3.5 text-blue-700" />
            <span>
              {phase === 'defense' ? 'Round 2: Code Q&A' : 'Round 1: Coding Round'}
            </span>
          </div>
          <span className="text-slate-600 tabular-nums">
            {phase === 'defense' ? (
              defenseTurnCount <= 3 ? (
                <strong className="font-semibold text-indigo-800">
                  Question {Math.max(1, defenseTurnCount)} of 3
                </strong>
              ) : (
                <strong className="font-semibold text-green-800">Q&amp;A Complete ✓</strong>
              )
            ) : (
              <>
                <strong className="font-semibold text-slate-900">{modifiedFilesCount}</strong> edited
                • <strong className="font-semibold text-slate-900">{testRunsCount}</strong> test(s)
              </>
            )}
          </span>
        </div>

        {/* TILE 1: AI Staff Engineer Presence Tile (Single Locked Neural Voice) */}
        <div
          className={`overflow-hidden rounded-xl border bg-white p-3.5 shadow-xs transition-colors ${interviewerState.frame}`}
        >
          <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <span className="text-xs font-bold text-slate-900">
                {speakerName} • Staff Engineer
              </span>
              <span
                className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${
                  voiceStudioOnline
                    ? 'border-blue-200 bg-blue-50 text-blue-800'
                    : 'border-slate-200 bg-slate-100 text-slate-700'
                }`}
              >
                {voiceStudioOnline ? 'Neural Voice' : 'System Voice'}
              </span>
            </div>

            <span
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${interviewerState.badge}`}
            >
              <span className={`h-2 w-2 rounded-full ${interviewerState.dot}`} />
              {interviewerState.label}
            </span>
          </div>

          {/* VoiceStudio Neural Voice Selector + Instant Test Button */}
          {voiceStudioOnline && presets.length > 0 && (
            <div className="mb-2.5 flex items-center gap-1.5">
              <label htmlFor="voice-preset-select" className="sr-only">
                Interviewer neural voice
              </label>
              <select
                id="voice-preset-select"
                value={selectedPresetId}
                onChange={(e) => onSelectPreset(e.target.value)}
                className="min-h-8 min-w-0 flex-1 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-800 focus:border-blue-700 focus:outline-none"
              >
                {presets.map((p) => (
                  <option key={p.id} value={p.id}>
                    Voice: {p.label}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={onTestVoice}
                title="Play a quick sample of the selected neural voice"
                className="inline-flex min-h-8 shrink-0 items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 transition hover:bg-slate-50 hover:text-slate-900"
              >
                <Play className="h-3 w-3 fill-current text-blue-700" />
                Test
              </button>
            </div>
          )}

          {/* Expressive Neural Voice Stage */}
          <div className="my-1 flex flex-col items-center justify-center rounded-lg bg-slate-50 py-3.5">
            <div className="relative flex items-center justify-center">
              {isSpeaking && (
                <span className="absolute h-18 w-18 animate-ping rounded-full bg-blue-500/15" />
              )}
              <div
                className={`relative z-10 flex h-13 w-13 items-center justify-center rounded-full border-2 bg-white transition-all ${
                  isSpeaking
                    ? 'border-blue-600 shadow-sm'
                    : isThinking || isTranscribing
                      ? 'border-blue-400'
                      : 'border-slate-300'
                }`}
              >
                <div className="flex items-center gap-1" aria-hidden="true">
                  {[0, 1, 2, 3, 4].map((bar) => (
                    <span
                      key={bar}
                      className={`w-1 rounded-full transition-all duration-150 ${
                        isSpeaking
                          ? 'eq-bar-speaking bg-blue-700'
                          : isThinking || isTranscribing
                            ? 'animate-pulse bg-blue-500'
                            : 'bg-slate-400'
                      }`}
                      style={{
                        height: isSpeaking ? '20px' : isThinking || isTranscribing ? '10px' : '6px',
                        animationDelay: `${bar * 110}ms`,
                      }}
                    />
                  ))}
                </div>
              </div>
            </div>

            {isSpeaking && (
              <button
                type="button"
                onClick={onInterruptAi}
                className="mt-2.5 inline-flex min-h-8 items-center gap-1.5 rounded-full border border-amber-300 bg-amber-50 px-3 py-1 text-xs font-semibold text-amber-900 transition hover:bg-amber-100"
              >
                <Hand className="h-3.5 w-3.5" />
                Interrupt {speakerName}
              </button>
            )}
          </div>

          {/* Live Spoken Captions */}
          <div className="mt-2.5 border-t border-slate-200 pt-2.5">
            <div className="mb-1 flex items-center justify-between text-xs font-semibold text-slate-600">
              <span>Live Spoken Captions</span>
              {(isThinking || isTranscribing) && (
                <Loader2 className="h-3.5 w-3.5 animate-spin text-blue-700" />
              )}
            </div>
            <p className="max-h-36 overflow-y-auto text-[13px] leading-relaxed text-slate-900">
              {activeCaption}
            </p>
          </div>
        </div>

        {/* TILE 2: Candidate Live Camera + Vision Tracking + Hands-Free Voice Meter */}
        <div
          className={`overflow-hidden rounded-xl border bg-white shadow-xs transition-colors ${presenceBadge.border}`}
        >
          <div className="relative aspect-video w-full bg-slate-100">
            <video
              ref={attachVideoRef}
              autoPlay
              playsInline
              muted
              className={`h-full w-full -scale-x-100 object-cover ${cameraOn ? 'block' : 'hidden'}`}
            />

            {cameraOn && faceBox && videoPresence === 'in_frame' && (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute rounded-lg border border-green-400/75 transition-all duration-300"
                style={{
                  left: `${faceBox.x * 100}%`,
                  top: `${faceBox.y * 100}%`,
                  width: `${faceBox.w * 100}%`,
                  height: `${faceBox.h * 100}%`,
                }}
              />
            )}

            {!cameraOn && (
              <div className="flex h-full w-full flex-col items-center justify-center gap-1.5 bg-slate-100 p-4 text-center">
                <div className="flex h-10 w-10 items-center justify-center rounded-full border border-slate-300 bg-white">
                  {cameraStarting ? (
                    <Loader2 className="h-5 w-5 animate-spin text-blue-700" />
                  ) : (
                    <User className="h-5 w-5 text-slate-600" />
                  )}
                </div>
                <div className="text-xs font-semibold text-slate-800">
                  {cameraStarting
                    ? 'Starting camera...'
                    : `Camera Off (${speakerName} monitors video)`}
                </div>
                {cameraError && (
                  <p className="max-w-[260px] text-xs leading-snug text-slate-600">{cameraError}</p>
                )}
              </div>
            )}

            <div className="absolute top-2.5 right-2.5 left-2.5 flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-md border border-slate-200/90 bg-white/95 px-2 py-0.5 text-xs font-semibold text-slate-900 shadow-2xs">
                <span
                  className={`h-2 w-2 rounded-full ${
                    micEnabled
                      ? userSpeakingNow
                        ? 'bg-green-600 animate-ping'
                        : 'bg-green-600'
                      : 'bg-red-600'
                  }`}
                />
                You
              </span>

              <span
                className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-xs font-semibold shadow-2xs ${presenceBadge.cls}`}
              >
                {videoPresence === 'out_of_frame' || videoPresence === 'camera_covered' ? (
                  <AlertTriangle className="h-3.5 w-3.5 text-red-700" />
                ) : (
                  <Eye className="h-3.5 w-3.5 text-green-700" />
                )}
                {presenceBadge.text}
              </span>
            </div>

            {(userSpeakingNow || silenceProgress > 0.05 || isTranscribing || liveUserTranscript) &&
              micEnabled && (
                <div className="absolute right-2.5 bottom-2.5 left-2.5 overflow-hidden rounded-lg border border-slate-200 bg-white/95 px-3 py-2 shadow-sm">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="truncate font-medium text-slate-900">
                      {isTranscribing
                        ? 'Sending your spoken answer...'
                        : liveUserTranscript
                          ? `“${liveUserTranscript}”`
                          : userSpeakingNow
                            ? 'Listening to you speak...'
                            : 'Pause detected — sending automatically...'}
                    </span>
                    <span className="shrink-0 font-mono text-[11px] font-semibold text-blue-700 tabular-nums">
                      {isTranscribing
                        ? 'Sending'
                        : silenceProgress > 0.08
                          ? `${Math.max(0.1, (1 - silenceProgress) * 2.4).toFixed(1)}s`
                          : 'Live'}
                    </span>
                  </div>

                  <div className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-slate-200">
                    <div
                      className={`h-full transition-all duration-75 ${
                        isTranscribing
                          ? 'w-full animate-pulse bg-blue-700'
                          : silenceProgress > 0.05
                            ? 'bg-blue-600'
                            : 'bg-green-600'
                      }`}
                      style={{
                        width: isTranscribing
                          ? '100%'
                          : silenceProgress > 0.05
                            ? `${Math.round(silenceProgress * 100)}%`
                            : `${Math.max(12, micLevel)}%`,
                      }}
                    />
                  </div>
                </div>
              )}
          </div>

          {/* Plain-English Webcam & Lighting Feedback Footer */}
          <div className="border-t border-slate-200 bg-white px-3 py-2.5">
            <div className="mb-1 flex flex-wrap items-center justify-between gap-1.5 text-[11px] font-semibold">
              <span className="text-slate-800">Webcam Check (Private on Laptop)</span>
              <span className="text-slate-600 tabular-nums">
                {cameraOn ? `${cameraLightingLabel} • ${cameraVisiblePercent}% visible` : 'Camera Off'}
              </span>
            </div>
            <p className="text-xs leading-snug text-slate-600">{cameraGuidanceText}</p>
          </div>
        </div>

        {(voiceError || chatError) && (
          <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
            {chatError || voiceError}
          </div>
        )}
      </div>

      {/* BOTTOM CALL DOCK — Prominent Mute/Unmute Mic */}
      <div className="mt-3 space-y-2.5 border-t border-slate-200 pt-2.5">
        <div className="grid grid-cols-12 gap-2">
          <button
            type="button"
            onClick={onToggleMic}
            aria-pressed={micEnabled}
            className={`col-span-6 inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border px-3 py-2 text-xs font-bold transition ${
              micEnabled
                ? 'border-green-300 bg-green-50 text-green-900 hover:bg-green-100'
                : 'border-red-300 bg-red-600 text-white hover:bg-red-700'
            }`}
          >
            {micEnabled ? <Mic className="h-4 w-4 text-green-700" /> : <MicOff className="h-4 w-4" />}
            <span>{micEnabled ? 'Mute Mic' : 'Unmute Mic'}</span>
          </button>

          <button
            type="button"
            onClick={onToggleCamera}
            aria-pressed={cameraOn}
            aria-label={cameraOn ? 'Turn camera off' : 'Turn camera on'}
            className={`col-span-2 flex min-h-11 flex-col items-center justify-center gap-0.5 rounded-lg border py-1.5 text-[11px] font-semibold transition ${
              cameraOn
                ? 'border-slate-300 bg-white text-slate-900 hover:bg-slate-50'
                : 'border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100'
            }`}
          >
            {cameraOn ? (
              <Camera className="h-4 w-4 text-green-700" />
            ) : (
              <CameraOff className="h-4 w-4 text-amber-800" />
            )}
            <span>Cam</span>
          </button>

          <button
            type="button"
            onClick={onToggleTts}
            aria-pressed={ttsEnabled}
            aria-label={ttsEnabled ? 'Mute interviewer speaker' : 'Unmute interviewer speaker'}
            className={`col-span-2 flex min-h-11 flex-col items-center justify-center gap-0.5 rounded-lg border py-1.5 text-[11px] font-semibold transition ${
              ttsEnabled
                ? 'border-slate-300 bg-white text-slate-900 hover:bg-slate-50'
                : 'border-amber-300 bg-amber-50 text-amber-900'
            }`}
          >
            {ttsEnabled ? (
              <Volume2 className="h-4 w-4 text-blue-700" />
            ) : (
              <VolumeX className="h-4 w-4 text-amber-800" />
            )}
            <span>Audio</span>
          </button>

          <button
            type="button"
            onClick={() => setShowTranscriptDrawer((v) => !v)}
            aria-expanded={showTranscriptDrawer}
            aria-label="Toggle spoken transcript log"
            className={`col-span-2 flex min-h-11 flex-col items-center justify-center gap-0.5 rounded-lg border py-1.5 text-[11px] font-semibold transition ${
              showTranscriptDrawer
                ? 'border-blue-600 bg-blue-50 text-blue-900'
                : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            <MessageSquareText className="h-4 w-4" />
            <span className="inline-flex items-center">
              Log
              {showTranscriptDrawer ? (
                <ChevronDown className="h-3 w-3" />
              ) : (
                <ChevronUp className="h-3 w-3" />
              )}
            </span>
          </button>
        </div>

        {showTranscriptDrawer && (
          <div className="rounded-lg border border-slate-200 bg-white p-3">
            <div className="mb-2 max-h-36 space-y-1.5 overflow-y-auto pr-1 text-xs">
              {messages.map((m) => (
                <div key={m.id} className="leading-snug">
                  <span
                    className={`font-semibold ${
                      m.role === 'user' ? 'text-green-800' : 'text-blue-800'
                    }`}
                  >
                    {m.role === 'user' ? 'You: ' : `${speakerName}: `}
                  </span>
                  <span className="text-slate-700">{m.content}</span>
                </div>
              ))}
            </div>

            <div className="flex items-center gap-1.5 border-t border-slate-200 pt-2">
              <label htmlFor="quiet-room-input" className="sr-only">
                Quiet room text fallback
              </label>
              <input
                id="quiet-room-input"
                type="text"
                value={fallbackText}
                onChange={(e) => setFallbackText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && fallbackText.trim() && !isThinking) {
                    onSendManualMessage(fallbackText.trim());
                    setFallbackText('');
                  }
                }}
                placeholder="No mic available? Type fallback note..."
                className="min-h-8 min-w-0 flex-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs text-slate-900 placeholder-slate-500 focus:border-blue-700 focus:outline-none"
              />
              <button
                type="button"
                aria-label="Send fallback note"
                disabled={!fallbackText.trim() || isThinking}
                onClick={() => {
                  if (!fallbackText.trim()) return;
                  onSendManualMessage(fallbackText.trim());
                  setFallbackText('');
                }}
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-blue-700 text-white hover:bg-blue-800 disabled:opacity-40"
              >
                <Send className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
