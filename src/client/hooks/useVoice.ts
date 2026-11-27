import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api';

interface SpeechRecognitionInstance {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  start: () => void;
  stop: () => void;
  abort: () => void;
  onresult: ((event: SpeechRecognitionResultEvent) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
}

interface SpeechRecognitionResultEvent {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: {
      isFinal: boolean;
      0: { transcript: string };
    };
  };
}

const VOICE_PRESET_STORAGE_KEY = 'openround.selectedVoicePresetId';

function cleanTextForSpeech(raw: string): string {
  return raw
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/([a-zA-Z0-9_-]+)\.(py|ts|tsx|js|jsx|java|cpp|rs|go|sql|cs|json)\b/g, '$1 dot $2')
    .replace(/[*_#>~]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// Extract a complete natural sentence without splitting on `models.py`, `1. `, `e.g.`, or decimals.
function popReadySentenceChunk(buffer: string): { ready: string; rest: string } | null {
  if (buffer.length < 75) return null;
  // Find sentence-ending punctuation at index >= 60 followed by whitespace and an uppercase start
  const re = /([.!?]+)(\s+)(?=[A-Z"“])/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(buffer)) !== null) {
    const endIdx = match.index + match[1].length;
    if (endIdx < 60) continue;
    const prefix = buffer.slice(0, endIdx);
    // Skip common abbreviations or numbered bullets like `1.` or `e.g.`
    if (/(?:\b(?:e\.g|i\.e|vs|mr|ms|dr|etc)|\b\d+)\.$/i.test(prefix.trim())) {
      continue;
    }
    return {
      ready: prefix.trim(),
      rest: buffer.slice(endIdx + match[2].length),
    };
  }
  return null;
}

function pickSupportedRecorderMime(): { mimeType: string; ext: string } {
  if (typeof MediaRecorder === 'undefined') {
    return { mimeType: '', ext: 'webm' };
  }
  const candidates = [
    { mimeType: 'audio/webm;codecs=opus', ext: 'webm' },
    { mimeType: 'audio/webm', ext: 'webm' },
    { mimeType: 'audio/mp4', ext: 'm4a' },
    { mimeType: 'audio/ogg;codecs=opus', ext: 'ogg' },
  ];
  for (const c of candidates) {
    if (MediaRecorder.isTypeSupported(c.mimeType)) return c;
  }
  return { mimeType: '', ext: 'webm' };
}

export interface VoicePresetOption {
  id: string;
  label: string;
  speakerName?: string;
  model: string;
  voice: string;
}

export interface UseLiveVoiceOptions {
  onUtteranceReady: (spokenText: string) => void;
  silenceMs?: number;
}

interface QueuedSpeechSegment {
  text: string;
  presetId: string;
  blobPromise: Promise<Blob | null> | null;
}

export function useVoice({ onUtteranceReady, silenceMs = 2400 }: UseLiveVoiceOptions) {
  const [micEnabled, setMicEnabled] = useState(true);
  const [isListening, setIsListening] = useState(false);
  const [userSpeakingNow, setUserSpeakingNow] = useState(false);
  const [micLevel, setMicLevel] = useState(0); // 0..100
  const [silenceProgress, setSilenceProgress] = useState(0); // 0..1 countdown ring
  const [isTranscribing, setIsTranscribing] = useState(false);

  const [ttsEnabled, setTtsEnabled] = useState(true);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [liveUserTranscript, setLiveUserTranscript] = useState('');
  const [voiceError, setVoiceError] = useState<string | null>(null);

  const [voiceStudioOnline, setVoiceStudioOnline] = useState(false);
  const [sttBackendName, setSttBackendName] = useState<'whisper-cpp' | 'voicestudio' | 'browser'>(
    'browser'
  );
  const [presets, setPresets] = useState<VoicePresetOption[]>([]);
  const [selectedPresetId, setSelectedPresetIdState] = useState<string>(() => {
    try {
      return localStorage.getItem(VOICE_PRESET_STORAGE_KEY) || 'alex-fast';
    } catch {
      return 'alex-fast';
    }
  });

  const unmountedRef = useRef(false);
  const micEnabledRef = useRef(micEnabled);
  micEnabledRef.current = micEnabled;
  const ttsEnabledRef = useRef(ttsEnabled);
  ttsEnabledRef.current = ttsEnabled;
  const isSpeakingRef = useRef(isSpeaking);
  isSpeakingRef.current = isSpeaking;
  const voiceStudioOnlineRef = useRef(voiceStudioOnline);
  voiceStudioOnlineRef.current = voiceStudioOnline;
  const selectedPresetRef = useRef(selectedPresetId);
  selectedPresetRef.current = selectedPresetId;
  const presetsRef = useRef<VoicePresetOption[]>(presets);
  presetsRef.current = presets;
  const onUtteranceRef = useRef(onUtteranceReady);
  onUtteranceRef.current = onUtteranceReady;

  // Web Audio VAD + MediaRecorder refs
  const micStreamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const vadTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const isCapturingUtteranceRef = useRef(false);
  const speechStartedAtRef = useRef(0);
  const lastVoiceDetectedAtRef = useRef(0);
  const noiseFloorRef = useRef(0.008);

  // Parallel live browser preview transcript (also serves as fallback on laptops without Whisper)
  const recRef = useRef<SpeechRecognitionInstance | null>(null);
  const browserFinalTextRef = useRef('');
  const browserInterimTextRef = useRef('');

  // Locked single-voice TTS queue (1-ahead prefetch so VoiceStudio never hits 429 or mixes voices)
  const playbackGenerationRef = useRef(0);
  const audioQueueRef = useRef<QueuedSpeechSegment[]>([]);
  const queueDrainingRef = useRef(false);
  const activeAudioElRef = useRef<HTMLAudioElement | null>(null);
  const streamSpeechBufRef = useRef('');
  const pendingBlockedAudioRef = useRef<string | null>(null);
  const cachedBrowserVoiceRef = useRef<SpeechSynthesisVoice | null>(null);

  // Discover VoiceStudio & local Whisper status on mount
  useEffect(() => {
    api
      .getVoiceStatus()
      .then((st) => {
        if (unmountedRef.current) return;
        setVoiceStudioOnline(st.voiceStudioOnline);
        voiceStudioOnlineRef.current = st.voiceStudioOnline;
        setSttBackendName(st.sttEngine);
        if (st.presets?.length) {
          setPresets(st.presets);
          presetsRef.current = st.presets;
          const stored = (() => {
            try {
              return localStorage.getItem(VOICE_PRESET_STORAGE_KEY);
            } catch {
              return null;
            }
          })();
          const validStored = stored && st.presets.some((p) => p.id === stored);
          const chosen = validStored ? stored! : st.defaultPresetId || st.presets[0].id;
          setSelectedPresetIdState(chosen);
          selectedPresetRef.current = chosen;
        }
      })
      .catch(() => {});
  }, []);

  // Optional parallel live subtitle preview via SpeechRecognition
  const startBrowserPreviewRec = useCallback(() => {
    if (unmountedRef.current || !micEnabledRef.current || isSpeakingRef.current || recRef.current) {
      return;
    }
    const win = window as unknown as Record<string, unknown>;
    const SpeechRec = (win.SpeechRecognition || win.webkitSpeechRecognition) as
      | (new () => SpeechRecognitionInstance)
      | undefined;
    if (!SpeechRec) return;

    try {
      const rec = new SpeechRec();
      rec.continuous = true;
      rec.interimResults = true;
      rec.lang = 'en-US';
      rec.onresult = (evt) => {
        let interim = '';
        for (let i = evt.resultIndex; i < evt.results.length; i++) {
          const r = evt.results[i];
          const t = r[0]?.transcript || '';
          if (r.isFinal) {
            browserFinalTextRef.current = `${browserFinalTextRef.current} ${t}`
              .replace(/\s+/g, ' ')
              .trim();
          } else {
            interim += t;
          }
        }
        browserInterimTextRef.current = interim.trim();
        const combined = `${browserFinalTextRef.current} ${browserInterimTextRef.current}`
          .replace(/\s+/g, ' ')
          .trim();
        if (combined) {
          setLiveUserTranscript(combined);
        }
      };
      rec.onerror = () => {};
      rec.onend = () => {
        recRef.current = null;
        if (!unmountedRef.current && micEnabledRef.current && !isSpeakingRef.current) {
          setTimeout(() => startBrowserPreviewRec(), 350);
        }
      };
      recRef.current = rec;
      rec.start();
    } catch {
      recRef.current = null;
    }
  }, []);

  const stopBrowserPreviewRec = useCallback(() => {
    try {
      recRef.current?.abort();
    } catch {
      // ignore
    }
    recRef.current = null;
  }, []);

  // Finalize & transcribe an utterance automatically after 2.4s of silence
  const commitRecordedUtterance = useCallback(async () => {
    const rec = recorderRef.current;
    isCapturingUtteranceRef.current = false;
    setUserSpeakingNow(false);
    setSilenceProgress(0);

    const fallbackText = `${browserFinalTextRef.current} ${browserInterimTextRef.current}`
      .replace(/\s+/g, ' ')
      .trim();
    browserFinalTextRef.current = '';
    browserInterimTextRef.current = '';

    if (!rec || rec.state === 'inactive') {
      if (fallbackText.length >= 2) {
        setLiveUserTranscript('');
        onUtteranceRef.current(fallbackText);
      }
      return;
    }

    const mimeInfo = pickSupportedRecorderMime();
    const audioBlob = await new Promise<Blob>((resolve) => {
      rec.onstop = () => {
        const b = new Blob(chunksRef.current, { type: mimeInfo.mimeType || 'audio/webm' });
        chunksRef.current = [];
        resolve(b);
      };
      try {
        rec.stop();
      } catch {
        resolve(new Blob(chunksRef.current, { type: 'audio/webm' }));
      }
    });

    if (unmountedRef.current || !micEnabledRef.current) {
      setLiveUserTranscript('');
      return;
    }

    setIsTranscribing(true);
    try {
      const sttRes = await api.transcribeAudio(audioBlob, mimeInfo.ext);
      const finalSpoken = (sttRes.text || fallbackText).trim();
      setLiveUserTranscript('');
      if (finalSpoken.length >= 2 && !unmountedRef.current) {
        onUtteranceRef.current(finalSpoken);
      }
    } catch {
      setLiveUserTranscript('');
      if (fallbackText.length >= 2 && !unmountedRef.current) {
        onUtteranceRef.current(fallbackText);
      }
    } finally {
      if (!unmountedRef.current) {
        setIsTranscribing(false);
      }
    }
  }, []);

  // Tear down microphone stream & VAD loop cleanly
  const teardownMicPipeline = useCallback(() => {
    if (vadTimerRef.current) {
      clearInterval(vadTimerRef.current);
      vadTimerRef.current = null;
    }
    try {
      if (recorderRef.current && recorderRef.current.state !== 'inactive') {
        recorderRef.current.stop();
      }
    } catch {
      // ignore
    }
    recorderRef.current = null;
    chunksRef.current = [];
    isCapturingUtteranceRef.current = false;

    if (micStreamRef.current) {
      for (const t of micStreamRef.current.getTracks()) t.stop();
      micStreamRef.current = null;
    }
    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    stopBrowserPreviewRec();
    setIsListening(false);
    setUserSpeakingNow(false);
    setMicLevel(0);
    setSilenceProgress(0);
  }, [stopBrowserPreviewRec]);

  // Start Web Audio Acoustic VAD + MediaRecorder pipeline
  const startMicPipeline = useCallback(async () => {
    if (unmountedRef.current || !micEnabledRef.current || micStreamRef.current) {
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      setVoiceError('Microphone API unavailable in this browser.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
        video: false,
      });

      if (unmountedRef.current || !micEnabledRef.current) {
        for (const t of stream.getTracks()) t.stop();
        return;
      }

      micStreamRef.current = stream;
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx();
      audioCtxRef.current = ctx;

      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      analyser.smoothingTimeConstant = 0.35;
      source.connect(analyser);

      const timeData = new Float32Array(analyser.fftSize);
      const mimeInfo = pickSupportedRecorderMime();

      setIsListening(true);
      setVoiceError(null);
      if (!isSpeakingRef.current) {
        startBrowserPreviewRec();
      }

      vadTimerRef.current = setInterval(() => {
        if (unmountedRef.current || !micEnabledRef.current) return;

        // While interviewer is speaking, suppress mic capture so speaker output never loops back
        if (isSpeakingRef.current) {
          setMicLevel(0);
          setUserSpeakingNow(false);
          setSilenceProgress(0);
          return;
        }

        analyser.getFloatTimeDomainData(timeData);
        let sumSq = 0;
        for (let i = 0; i < timeData.length; i++) {
          sumSq += timeData[i] * timeData[i];
        }
        const rms = Math.sqrt(sumSq / timeData.length);

        if (!isCapturingUtteranceRef.current && rms < noiseFloorRef.current * 2.2) {
          noiseFloorRef.current = noiseFloorRef.current * 0.92 + rms * 0.08;
        }
        const threshold = Math.max(0.019, Math.min(0.065, noiseFloorRef.current * 2.8));
        const uiLevel = Math.min(100, Math.round((rms / 0.14) * 100));
        setMicLevel(uiLevel);

        const now = Date.now();

        if (rms >= threshold) {
          lastVoiceDetectedAtRef.current = now;
          setUserSpeakingNow(true);
          setSilenceProgress(0);

          if (!isCapturingUtteranceRef.current) {
            isCapturingUtteranceRef.current = true;
            speechStartedAtRef.current = now;
            chunksRef.current = [];
            browserFinalTextRef.current = '';
            browserInterimTextRef.current = '';
            try {
              const rec = mimeInfo.mimeType
                ? new MediaRecorder(stream, { mimeType: mimeInfo.mimeType })
                : new MediaRecorder(stream);
              rec.ondataavailable = (e) => {
                if (e.data && e.data.size > 0) {
                  chunksRef.current.push(e.data);
                }
              };
              rec.start(200);
              recorderRef.current = rec;
            } catch {
              // fallback to browser SpeechRecognition if MediaRecorder fails
            }
          }
        } else if (isCapturingUtteranceRef.current) {
          const silentFor = now - lastVoiceDetectedAtRef.current;
          const totalDuration = lastVoiceDetectedAtRef.current - speechStartedAtRef.current;

          if (silentFor > 220) {
            setUserSpeakingNow(false);
          }

          if (totalDuration < 260 && silentFor > 700) {
            isCapturingUtteranceRef.current = false;
            setSilenceProgress(0);
            try {
              if (recorderRef.current?.state !== 'inactive') recorderRef.current?.stop();
            } catch {
              // ignore
            }
            chunksRef.current = [];
            return;
          }

          const prog = Math.min(1, Math.max(0, silentFor / silenceMs));
          setSilenceProgress(prog);

          if (silentFor >= silenceMs) {
            commitRecordedUtterance();
          }
        } else {
          setUserSpeakingNow(false);
        }
      }, 65);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setVoiceError(
        msg.toLowerCase().includes('denied') || msg.toLowerCase().includes('notallowed')
          ? 'Microphone permission blocked — allow microphone access in your browser bar.'
          : `Microphone note: ${msg}`
      );
      setIsListening(false);
    }
  }, [commitRecordedUtterance, silenceMs, startBrowserPreviewRec]);

  // Browser fallback TTS ONLY used when VoiceStudio is genuinely offline on the user's machine.
  // Pins one consistent voice instance so browser TTS never changes voice mid-session either.
  const playBrowserFallbackSegment = useCallback((cleanText: string): Promise<void> => {
    return new Promise((resolve) => {
      if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
        resolve();
        return;
      }
      const utter = new SpeechSynthesisUtterance(cleanText);
      utter.rate = 1.01;
      if (!cachedBrowserVoiceRef.current) {
        const voices = window.speechSynthesis.getVoices();
        cachedBrowserVoiceRef.current =
          voices.find(
            (v) =>
              v.lang.startsWith('en') &&
              /Online \(Natural\)|Andrew|Guy|Aria|Ava|Daniel|Samantha|Google US English/i.test(
                v.name
              )
          ) ||
          voices.find((v) => v.lang.startsWith('en')) ||
          null;
      }
      if (cachedBrowserVoiceRef.current) {
        utter.voice = cachedBrowserVoiceRef.current;
      }
      utter.onend = () => resolve();
      utter.onerror = () => resolve();
      window.speechSynthesis.speak(utter);
    });
  }, []);

  const fetchNeuralWavWithRetry = useCallback(
    async (text: string, presetId: string): Promise<Blob | null> => {
      const first = await api.synthesizeSpeech(text, presetId).catch(() => null);
      if (first && first.size > 200) return first;
      // Retry once after a short pause if VoiceStudio was busy
      await new Promise((r) => setTimeout(r, 350));
      return api.synthesizeSpeech(text, presetId).catch(() => null);
    },
    []
  );

  const drainAudioQueue = useCallback(
    async (gen: number) => {
      if (queueDrainingRef.current) return;
      queueDrainingRef.current = true;
      stopBrowserPreviewRec();
      setIsSpeaking(true);
      isSpeakingRef.current = true;

      try {
        while (audioQueueRef.current.length > 0 && playbackGenerationRef.current === gen) {
          const current = audioQueueRef.current.shift()!;
          if (!current.blobPromise) {
            current.blobPromise = fetchNeuralWavWithRetry(current.text, current.presetId);
          }

          const wavBlob = await current.blobPromise;
          if (
            unmountedRef.current ||
            playbackGenerationRef.current !== gen ||
            !ttsEnabledRef.current
          ) {
            break;
          }

          // Start 1-ahead synthesis for the NEXT segment *while* the current WAV plays!
          const nextInLine = audioQueueRef.current[0];
          if (nextInLine && !nextInLine.blobPromise) {
            nextInLine.blobPromise = fetchNeuralWavWithRetry(nextInLine.text, nextInLine.presetId);
          }

          if (wavBlob && wavBlob.size > 200) {
            if (!voiceStudioOnlineRef.current) {
              voiceStudioOnlineRef.current = true;
              setVoiceStudioOnline(true);
            }
            const url = URL.createObjectURL(wavBlob);
            await new Promise<void>((resolve) => {
              const audio = new Audio(url);
              activeAudioElRef.current = audio;
              audio.onended = () => {
                URL.revokeObjectURL(url);
                if (activeAudioElRef.current === audio) activeAudioElRef.current = null;
                resolve();
              };
              audio.onerror = () => {
                URL.revokeObjectURL(url);
                if (activeAudioElRef.current === audio) activeAudioElRef.current = null;
                resolve();
              };
              audio.play().catch((err) => {
                URL.revokeObjectURL(url);
                if (activeAudioElRef.current === audio) activeAudioElRef.current = null;
                // Browser blocked autoplay before first click — remember text to replay on first click
                if (String(err?.name || err).toLowerCase().includes('notallowed')) {
                  pendingBlockedAudioRef.current = current.text;
                }
                resolve();
              });
            });
          } else if (!voiceStudioOnlineRef.current) {
            // ONLY use browser speechSynthesis when VoiceStudio is genuinely offline (never mid-utterance!)
            await playBrowserFallbackSegment(current.text);
          }
        }
      } finally {
        if (playbackGenerationRef.current === gen) {
          queueDrainingRef.current = false;
          setIsSpeaking(false);
          isSpeakingRef.current = false;
          if (!unmountedRef.current && micEnabledRef.current) {
            setTimeout(() => startBrowserPreviewRec(), 220);
          }
        }
      }
    },
    [
      fetchNeuralWavWithRetry,
      playBrowserFallbackSegment,
      startBrowserPreviewRec,
      stopBrowserPreviewRec,
    ]
  );

  const enqueueSpeechSegmentInternal = useCallback(
    (rawSegment: string, overridePresetId?: string) => {
      if (!ttsEnabledRef.current || unmountedRef.current) return;
      const clean = cleanTextForSpeech(rawSegment);
      if (!clean) return;

      const gen = playbackGenerationRef.current;
      const presetId = overridePresetId || selectedPresetRef.current;
      // Only start synthesis immediately if the queue is currently idle; otherwise `drainAudioQueue`
      // prefetches 1-ahead while playing, preventing concurrent bursts against VoiceStudio!
      const shouldStartNow = !queueDrainingRef.current && audioQueueRef.current.length === 0;
      const blobPromise = shouldStartNow ? fetchNeuralWavWithRetry(clean, presetId) : null;

      audioQueueRef.current.push({ text: clean, presetId, blobPromise });
      drainAudioQueue(gen);
    },
    [drainAudioQueue, fetchNeuralWavWithRetry]
  );

  useEffect(() => {
    unmountedRef.current = false;
    startMicPipeline();

    const unlockOnGesture = () => {
      if (audioCtxRef.current?.state === 'suspended') {
        audioCtxRef.current.resume().catch(() => {});
      }
      if (pendingBlockedAudioRef.current) {
        const blockedText = pendingBlockedAudioRef.current;
        pendingBlockedAudioRef.current = null;
        enqueueSpeechSegmentInternal(blockedText);
      }
    };
    window.addEventListener('pointerdown', unlockOnGesture);

    return () => {
      unmountedRef.current = true;
      window.removeEventListener('pointerdown', unlockOnGesture);
      teardownMicPipeline();
      if (activeAudioElRef.current) {
        activeAudioElRef.current.pause();
        activeAudioElRef.current = null;
      }
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const stopSpeaking = useCallback(() => {
    playbackGenerationRef.current += 1;
    streamSpeechBufRef.current = '';
    audioQueueRef.current = [];
    queueDrainingRef.current = false;

    if (activeAudioElRef.current) {
      activeAudioElRef.current.pause();
      activeAudioElRef.current = null;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    setIsSpeaking(false);
    isSpeakingRef.current = false;
    if (!unmountedRef.current && micEnabledRef.current) {
      setTimeout(() => startBrowserPreviewRec(), 180);
    }
  }, [startBrowserPreviewRec]);

  // Change neural voice & play an immediate voice check in the selected voice
  const setSelectedPresetId = useCallback(
    (nextId: string) => {
      setSelectedPresetIdState(nextId);
      selectedPresetRef.current = nextId;
      try {
        localStorage.setItem(VOICE_PRESET_STORAGE_KEY, nextId);
      } catch {
        // ignore storage errors
      }
      stopSpeaking();
      if (ttsEnabledRef.current) {
        const found = presetsRef.current.find((p) => p.id === nextId);
        const name = found?.speakerName || found?.label.split('•')[0]?.trim() || 'Alex';
        enqueueSpeechSegmentInternal(`Hi, ${name} here. Ready whenever you are.`, nextId);
      }
    },
    [enqueueSpeechSegmentInternal, stopSpeaking]
  );

  const speakFullText = useCallback(
    (text: string) => {
      stopSpeaking();
      if (!ttsEnabledRef.current) return;
      pendingBlockedAudioRef.current = null;
      enqueueSpeechSegmentInternal(text);
    },
    [enqueueSpeechSegmentInternal, stopSpeaking]
  );

  const beginStreamingSpeech = useCallback(() => {
    stopSpeaking();
  }, [stopSpeaking]);

  const feedStreamingSpeechToken = useCallback(
    (delta: string) => {
      if (!ttsEnabledRef.current) return;
      streamSpeechBufRef.current += delta;

      let popped = popReadySentenceChunk(streamSpeechBufRef.current);
      while (popped) {
        streamSpeechBufRef.current = popped.rest;
        enqueueSpeechSegmentInternal(popped.ready);
        popped = popReadySentenceChunk(streamSpeechBufRef.current);
      }
    },
    [enqueueSpeechSegmentInternal]
  );

  const finalizeStreamingSpeech = useCallback(() => {
    if (!ttsEnabledRef.current) {
      streamSpeechBufRef.current = '';
      return;
    }
    const tail = streamSpeechBufRef.current.trim();
    streamSpeechBufRef.current = '';
    if (tail) {
      enqueueSpeechSegmentInternal(tail);
    }
  }, [enqueueSpeechSegmentInternal]);

  const toggleMic = useCallback(() => {
    if (micEnabled) {
      setMicEnabled(false);
      micEnabledRef.current = false;
      setLiveUserTranscript('');
      teardownMicPipeline();
    } else {
      if (isSpeakingRef.current) {
        stopSpeaking();
      }
      setMicEnabled(true);
      micEnabledRef.current = true;
      startMicPipeline();
    }
  }, [micEnabled, startMicPipeline, stopSpeaking, teardownMicPipeline]);

  const toggleTts = useCallback(() => {
    if (ttsEnabled) {
      setTtsEnabled(false);
      ttsEnabledRef.current = false;
      stopSpeaking();
    } else {
      setTtsEnabled(true);
      ttsEnabledRef.current = true;
    }
  }, [stopSpeaking, ttsEnabled]);

  const activeSpeakerName =
    presets.find((p) => p.id === selectedPresetId)?.speakerName ||
    presets.find((p) => p.id === selectedPresetId)?.label.split('•')[0]?.trim() ||
    'Alex';

  return {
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
    sttBackendName,
    presets,
    selectedPresetId,
    activeSpeakerName,
    setSelectedPresetId,
    toggleMic,
    toggleTts,
    stopSpeaking,
    speakFullText,
    beginStreamingSpeech,
    feedStreamingSpeechToken,
    finalizeStreamingSpeech,
  };
}
