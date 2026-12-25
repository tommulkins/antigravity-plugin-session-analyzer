export type SessionSort = "recent" | "worst" | "unverified";
export type SearchMode = "title" | "content";
export type ImprovementTarget =
  | "antigravity_rule"
  | "project_rule"
  | "lint_gate"
  | "verification_gap";
export type Severity = "high" | "medium" | "low";
export type VerificationStatus = "verified" | "unverified" | "failed" | "no_edits";

export interface SessionSummaryRow {
  readonly conversationId: string;
  readonly title: string;
  readonly preview: string;
  readonly stepCount: number;
  readonly lastModifiedTime: string;
  readonly workspaceUris: readonly string[];
  readonly workspaceLabel: string;
  readonly status: string;
  readonly source: "desktop" | "cli";
  readonly projectId: string;
  readonly agentName: string;
  readonly parentConversationId: string;
  readonly nestingDepth: number;
  readonly lastUserInputTime: string;
}

export interface SessionListItem {
  readonly conversationId: string;
  readonly title: string;
  readonly lastModifiedTime: string;
  readonly workspaceLabel: string;
  readonly workspacePath: string | null;
  readonly source: "desktop" | "cli";
  readonly stepCount: number;
  readonly parentConversationId: string;
  readonly nestingDepth: number;
  readonly toolCallCount: number;
  readonly failedCallCount: number;
  readonly inputTokens: number;
  readonly cacheReadTokens: number;
  readonly outputTokens: number;
  readonly cacheHitRate: number | null;
  readonly durationSeconds: number | null;
  readonly verificationStatus: VerificationStatus;
  readonly unverifiedEditCount: number;
  readonly learnedInSession: boolean;
  readonly hasTranscript: boolean;
}

export interface SearchMatchItem {
  readonly conversationId: string;
  readonly title: string;
  readonly lastModifiedTime: string;
  readonly workspaceLabel: string;
  readonly snippet: string;
  readonly failedCallCount: number;
  readonly toolCallCount: number;
}

export interface ToolBreakdownEntry {
  readonly name: string;
  readonly count: number;
  readonly failed: number;
  readonly estResultTokens: number;
}

export interface FailedCallRecord {
  readonly stepIndex: number;
  readonly toolName: string;
  readonly mcpTarget: string | null;
  readonly cause: string;
  readonly shortError: string;
  readonly argsPreview: string;
  readonly exitCode: number | null;
  readonly truncated: boolean;
  readonly createdAt: string;
}

export interface RepeatedCallGroup {
  readonly toolName: string;
  readonly argsPreview: string;
  readonly count: number;
  readonly failed: number;
  readonly lastStepIndex: number;
}

export interface FileTouchedRecord {
  readonly path: string;
  readonly fullPath: string | null;
  readonly reads: number;
  readonly writes: number;
}

export interface IdeOption {
  readonly id: string;
  readonly label: string;
}

export interface FilePreviewPayload {
  readonly path: string;
  readonly fullPath: string;
  readonly exists: boolean;
  readonly isBinary: boolean;
  readonly truncated: boolean;
  readonly totalLines: number;
  readonly content: string;
  readonly availableIdes: readonly IdeOption[];
  readonly error?: string;
}

export interface CacheResetEvent {
  readonly stepIndex: number;
  readonly kind: "model_switch" | "compaction" | "cache_drop";
  readonly createdAt: string;
  readonly summary: string;
}

export interface ContextPoint {
  readonly stepIndex: number;
  readonly totalInputTokens: number;
  readonly deltaTokens: number;
  readonly reasoningTokensEst: number;
  readonly tools: readonly string[];
}

export interface VerifyEvent {
  readonly stepIndex: number;
  readonly command: string;
  readonly kind: "test" | "lint" | "typecheck" | "build";
  readonly exitCode: number | null;
  readonly passed: boolean | null;
  readonly createdAt: string;
}

export interface SubagentSummary {
  readonly conversationId: string;
  readonly title: string;
  readonly agentName: string;
  readonly lastModifiedTime: string;
  readonly toolCallCount: number;
  readonly failedCallCount: number;
  readonly inputTokens: number;
  readonly cacheReadTokens: number;
  readonly outputTokens: number;
}

export interface PeerBaseline {
  readonly sampleSize: number;
  readonly cacheHitRateMedian: number | null;
  readonly reasoningShareMedian: number | null;
  readonly failureRateMedian: number | null;
}

export interface SessionDetail {
  readonly conversationId: string;
  readonly title: string;
  readonly about: string;
  readonly source: "desktop" | "cli";
  readonly workspaceLabel: string;
  readonly workspacePath: string | null;
  readonly models: readonly string[];
  readonly startedAt: string | null;
  readonly lastModifiedTime: string;
  readonly durationSeconds: number | null;
  readonly stepCount: number;
  readonly userTurnCount: number;
  readonly toolCallCount: number;
  readonly failedCallCount: number;
  readonly benignNonzeroCount: number;
  readonly unrecordedExitCount: number;
  readonly inputTokens: number;
  readonly cacheReadTokens: number;
  readonly outputTokens: number;
  readonly cacheHitRate: number | null;
  readonly reasoningTokensEst: number;
  readonly reasoningShare: number | null;
  readonly summary: string;
  readonly verificationStatus: VerificationStatus;
  readonly writeCount: number;
  readonly learnedInSession: boolean;
  readonly lastLearnStepIndex: number | null;
  readonly verifyEvents: readonly VerifyEvent[];
  readonly toolBreakdown: readonly ToolBreakdownEntry[];
  readonly failedCalls: readonly FailedCallRecord[];
  readonly repeatedCalls: readonly RepeatedCallGroup[];
  readonly filesTouched: readonly FileTouchedRecord[];
  readonly cacheResetEvents: readonly CacheResetEvent[];
  readonly contextSeries: readonly ContextPoint[];
  readonly biggestContextJump: ContextPoint | null;
  readonly deepestReasoningTurn: ContextPoint | null;
  readonly origin: {
    readonly conversationId: string;
    readonly title: string;
  } | null;
  readonly subagents: readonly SubagentSummary[];
  readonly peerBaseline: PeerBaseline;
  readonly recommendations: readonly RecommendationCard[];
}

export interface StepDetailPayload {
  readonly conversationId: string;
  readonly stepIndex: number;
  readonly toolName: string;
  readonly argsJson: string;
  readonly outputTail: string;
  readonly errorText: string;
  readonly exitCode: number | null;
  readonly fromFullTranscript: boolean;
}

export interface WorkspacePosture {
  readonly workspacePath: string;
  readonly exists: boolean;
  readonly hasAgentsMd: boolean;
  readonly hasReviewMd: boolean;
  readonly hasCiWorkflows: boolean;
  readonly hasLinterConfig: boolean;
  readonly hasTypecheckConfig: boolean;
  readonly hasTestConfig: boolean;
  readonly detectedStacks: readonly string[];
  readonly missingGates: readonly string[];
}

export interface RecommendationEvidence {
  readonly conversationId: string;
  readonly title: string;
  readonly detail: string;
}

export interface RecommendationCard {
  readonly id: string;
  readonly target: ImprovementTarget;
  readonly severity: Severity;
  readonly title: string;
  readonly summary: string;
  readonly suggestedFile: string;
  readonly occurrences: number;
  readonly evidence: readonly RecommendationEvidence[];
}

export interface WindowMetrics {
  readonly label: string;
  readonly sessionCount: number;
  readonly totalToolCalls: number;
  readonly totalFailedCalls: number;
  readonly toolFailureRate: number | null;
  readonly cacheHitRate: number | null;
  readonly verifiedSessionRate: number | null;
  readonly unverifiedSessionCount: number;
  readonly cacheResetCount: number;
}

export interface CheckpointRecord {
  readonly id: string;
  readonly label: string;
  readonly category: ImprovementTarget;
  readonly workspace: string | null;
  readonly createdAt: string;
}

export interface ImprovementSummary {
  readonly workspace: string | null;
  readonly workspaces: readonly string[];
  readonly currentWindow: WindowMetrics;
  readonly previousWindow: WindowMetrics;
  readonly activeCheckpoint: CheckpointRecord | null;
  readonly beforeCheckpoint: WindowMetrics | null;
  readonly afterCheckpoint: WindowMetrics | null;
  readonly checkpoints: readonly CheckpointRecord[];
  readonly posture: WorkspacePosture | null;
  readonly topFailingTools: readonly {
    readonly name: string;
    readonly failed: number;
    readonly total: number;
    readonly rate: number;
  }[];
  readonly recommendations: readonly RecommendationCard[];
}

export type AskAiRequest =
  | { readonly kind: "session"; readonly conversationId: string }
  | {
      readonly kind: "recommendation";
      readonly recommendationId: string;
      readonly workspace?: string;
      readonly conversationId?: string;
    }
  | { readonly kind: "workspace"; readonly workspace?: string };

export interface AskAiPromptResult {
  readonly title: string;
  readonly prompt: string;
}
