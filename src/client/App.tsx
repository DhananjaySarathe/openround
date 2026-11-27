import { useCallback, useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import type {
  EnvironmentReport,
  InterviewSession,
  SessionConfig,
  SessionSummaryItem,
} from '../shared/types';
import { api } from './api';
import { InterviewRoom } from './components/InterviewRoom';
import { LobbyScreen } from './components/LobbyScreen';
import { ScorecardView } from './components/ScorecardView';
import { SetupScreen } from './components/SetupScreen';

type ScreenName = 'setup' | 'lobby' | 'room' | 'scorecard';

const SETUP_DISMISSED_KEY = 'openround_setup_seen_v1';

export function App() {
  const [loadingBoot, setLoadingBoot] = useState(true);
  const [bootError, setBootError] = useState<string | null>(null);
  const [env, setEnv] = useState<EnvironmentReport | null>(null);
  const [refreshingEnv, setRefreshingEnv] = useState(false);

  const [sessions, setSessions] = useState<SessionSummaryItem[]>([]);
  const [activeSession, setActiveSession] = useState<InterviewSession | null>(null);
  const [prefillConfig, setPrefillConfig] = useState<Partial<SessionConfig> | null>(null);
  const [screen, setScreen] = useState<ScreenName>('setup');

  const refreshSessions = useCallback(async () => {
    const { sessions: list } = await api.listSessions();
    setSessions(list);
  }, []);

  const boot = useCallback(async () => {
    setLoadingBoot(true);
    setBootError(null);
    try {
      const [envReport, sessionRes] = await Promise.all([
        api.getEnvironment(false),
        api.listSessions(),
      ]);
      setEnv(envReport);
      setSessions(sessionRes.sessions);

      const hasSeenSetup = localStorage.getItem(SETUP_DISMISSED_KEY) === '1';
      if (envReport.hasReadyEngine && (hasSeenSetup || sessionRes.sessions.length > 0)) {
        setScreen('lobby');
      } else {
        setScreen('setup');
      }
    } catch (err) {
      setBootError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoadingBoot(false);
    }
  }, []);

  useEffect(() => {
    boot();
  }, [boot]);

  const handleRefreshEnv = async () => {
    setRefreshingEnv(true);
    try {
      const fresh = await api.getEnvironment(true);
      setEnv(fresh);
    } finally {
      setRefreshingEnv(false);
    }
  };

  const handleOpenExistingSession = async (id: string) => {
    const { session } = await api.getSession(id);
    setActiveSession(session);
    if (session.status === 'completed') {
      setScreen('scorecard');
    } else {
      setScreen('room');
    }
  };

  const handleDeleteSession = async (id: string) => {
    await api.deleteSession(id);
    await refreshSessions();
  };

  if (loadingBoot) {
    return (
      <main className="flex min-h-screen flex-col items-center justify-center gap-3 bg-[#f7f9fc] text-slate-700">
        <Loader2 className="h-6 w-6 animate-spin text-blue-700" />
        <p className="text-sm font-medium">Checking local AI CLIs and compilers...</p>
      </main>
    );
  }

  if (bootError || !env) {
    return (
      <main className="flex min-h-screen flex-col items-center justify-center gap-4 bg-[#f7f9fc] p-6 text-center">
        <h1 className="text-base font-semibold text-red-700">
          Could not connect to the local OpenRound server
        </h1>
        <p className="max-w-md text-sm text-slate-600">{bootError}</p>
        <button
          type="button"
          onClick={boot}
          className="rounded-lg bg-blue-700 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-blue-800"
        >
          Retry Connection
        </button>
      </main>
    );
  }

  if (screen === 'room' && activeSession) {
    return (
      <InterviewRoom
        initialSession={activeSession}
        onExitToLobby={async () => {
          await refreshSessions();
          setScreen('lobby');
        }}
        onGraded={async (gradedSession) => {
          setActiveSession(gradedSession);
          await refreshSessions();
          setScreen('scorecard');
        }}
      />
    );
  }

  if (screen === 'scorecard' && activeSession) {
    return (
      <div className="min-h-screen bg-[#f7f9fc]">
        <ScorecardView
          session={activeSession}
          onBackToLobby={async () => {
            await refreshSessions();
            setScreen('lobby');
          }}
          onPracticeWeakArea={(prefill) => {
            setPrefillConfig(prefill);
            setScreen('lobby');
          }}
        />
      </div>
    );
  }

  if (screen === 'setup') {
    return (
      <div className="min-h-screen bg-[#f7f9fc]">
        <SetupScreen
          env={env}
          refreshing={refreshingEnv}
          onRefresh={handleRefreshEnv}
          onContinue={() => {
            localStorage.setItem(SETUP_DISMISSED_KEY, '1');
            setScreen('lobby');
          }}
        />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#f7f9fc]">
      <LobbyScreen
        env={env}
        sessions={sessions}
        prefill={prefillConfig}
        onClearPrefill={() => setPrefillConfig(null)}
        onOpenSetup={() => setScreen('setup')}
        onSessionStarted={async (newSession) => {
          setActiveSession(newSession);
          await refreshSessions();
          setScreen('room');
        }}
        onOpenExistingSession={handleOpenExistingSession}
        onDeleteSession={handleDeleteSession}
      />
    </div>
  );
}
