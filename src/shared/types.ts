export type EngineId = 'claude' | 'codex' | 'gemini' | 'opencode' | 'ollama';

export type OSPlatform = 'macos' | 'windows' | 'linux';

export interface EngineStatus {
  id: EngineId;
  name: string;
  tagline: string;
  installed: boolean;
  ready: boolean;
  version?: string;
  binaryPath?: string;
  models: string[];
  recommendedModel?: string;
  statusNote: string;
}

export interface RuntimeStatus {
  id: string;
  label: string;
  extensions: string[];
  installed: boolean;
  version?: string;
  command?: string;
  executionMode: 'local' | 'ai-fallback';
}

export interface EnvironmentReport {
  os: OSPlatform;
  arch: string;
  nodeVersion: string;
  dataDir: string;
  engines: EngineStatus[];
  runtimes: RuntimeStatus[];
  hasReadyEngine: boolean;
  defaultEngine?: EngineId;
  defaultModel?: string;
  checkedAt: string;
}

export type InterviewMode = 'interviewer' | 'ai-assisted';

export type DifficultyLevel = 'intern' | 'sde1' | 'sde2' | 'senior';

export type DurationMinutes = 20 | 30 | 45;

export interface SessionConfig {
  language: string;
  track: string;
  customTopic?: string;
  mode: InterviewMode;
  difficulty: DifficultyLevel;
  durationMinutes: DurationMinutes;
  engine: EngineId;
  model?: string;
}

export interface WorkspaceFile {
  path: string;
  content: string;
  isTest?: boolean;
  readOnly?: boolean;
}

export interface PrivateRubric {
  expectedApproach: string;
  targetTimeComplexity: string;
  targetSpaceComplexity: string;
  keyEdgeCases: string[];
  probingQuestions: string[];
  hintsLadder: string[];
  copilotSubtleTrap?: string;
  ownershipDefensePrompts?: string[];
}

export interface TestRunRecord {
  id: string;
  timestamp: string;
  scope: 'visible' | 'hidden';
  executionMode: 'local' | 'ai-fallback';
  passed: boolean;
  exitCode: number;
  durationMs: number;
  stdout: string;
  stderr: string;
  summary: string;
}

export type InterviewPhase = 'coding' | 'defense';

export interface ChatMessage {
  id: string;
  channel: 'interviewer' | 'copilot';
  role: 'user' | 'assistant';
  content: string;
  timestamp: string;
  trigger?:
    | 'user'
    | 'welcome'
    | 'proactive-test'
    | 'proactive-copilot'
    | 'proactive-video'
    | 'defense-start'
    | 'defense-followup';
  appliedToFile?: string;
  modelUsed?: string;
}

export interface CopilotEvent {
  id: string;
  timestamp: string;
  type: 'prompt' | 'apply-code';
  summary: string;
  targetFile?: string;
  snippetPreview?: string;
}

export type ReadinessSignal = 'Strong Hire' | 'Lean Hire' | 'Needs Practice';

export interface SubScoreItem {
  id: string;
  label: string;
  score: number;
  verdict: 'Strong' | 'Solid' | 'Developing' | 'Needs Focus';
  evidence: string;
}

export interface ImprovementItem {
  title: string;
  detail: string;
  codeOrMomentRef: string;
  practiceFocus: string;
}

export interface CameraPresenceSummary {
  visiblePercent: number;
  centeredPercent: number;
  lightingLabel: 'Good Lighting' | 'Low Lighting' | 'Camera Off';
  awayAlertsCount: number;
  verdictLabel: string;
  summaryNote: string;
}

export interface Scorecard {
  generatedAt: string;
  readiness: ReadinessSignal;
  overallScore: number;
  executiveSummary: string;
  visibleTestsPassed: boolean;
  hiddenTestsPassed: boolean;
  visibleTestOutput: string;
  hiddenTestOutput: string;
  executionMode: 'local' | 'ai-fallback';
  subScores: SubScoreItem[];
  improvements: ImprovementItem[];
  optimalSolutionNotes: string;
  cameraSummary?: CameraPresenceSummary;
  weakestSkillArea: {
    track: string;
    customTopic: string;
    subScoreLabel: string;
  };
}

export interface InterviewSession {
  id: string;
  createdAt: string;
  updatedAt: string;
  completedAt?: string;
  status: 'active' | 'grading' | 'completed';
  phase?: InterviewPhase;
  defenseTurnCount?: number;
  config: SessionConfig;
  title: string;
  summary: string;
  problemBriefMarkdown: string;
  starterFiles: WorkspaceFile[];
  files: WorkspaceFile[];
  runHintCommand?: string;
  remainingSeconds: number;
  testRuns: TestRunRecord[];
  messages: ChatMessage[];
  copilotEvents: CopilotEvent[];
  scorecard?: Scorecard;
  revealedRubric?: PrivateRubric;
  revealedHiddenTestFiles?: WorkspaceFile[];
}

export interface StoredInterviewSession extends InterviewSession {
  hiddenTestFiles: WorkspaceFile[];
  rubric: PrivateRubric;
}

export interface SessionSummaryItem {
  id: string;
  createdAt: string;
  completedAt?: string;
  status: 'active' | 'grading' | 'completed';
  title: string;
  config: SessionConfig;
  overallScore?: number;
  readiness?: ReadinessSignal;
  weakestSubScore?: string;
}
