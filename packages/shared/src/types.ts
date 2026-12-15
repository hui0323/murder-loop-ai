import type { WorldEvent, WorldState } from './worldTypes';

export type GamePhase =
  | 'intro'
  | 'loop_started'
  | 'investigating'
  | 'killer_pressure'
  | 'police_called'
  | 'false_police_arrived'
  | 'pre_2347_countdown'
  | 'post_2347_escalation'
  | 'escape_attempt'
  | 'confrontation'
  | 'death'
  | 'survived'
  | 'ending';

export type KillerPhase =
  | 'confirming_package'
  | 'package_recovery'
  | 'soft_pressure'
  | 'deception'
  | 'forced_entry'
  | 'evidence_erasure'
  | 'framing'
  | 'violence'
  | 'retreat'
  | 'exposed';

/** 杀手物理状态——规则引擎和 AI 据此判断杀手能做什么 */
export type KillerStatus =
  | 'alive'
  | 'suspicious'
  | 'confronting'
  | 'injured'
  | 'incapacitated'
  | 'dead'
  | 'arrested'
  | 'fled';

export type PolicePhase =
  | 'not_contacted'
  | 'call_started'
  | 'verifying_report'
  | 'dispatch_pending'
  | 'real_police_en_route'
  | 'delayed'
  | 'arrived'
  | 'misled';

export type LinYuePhase =
  | 'unaware'
  | 'received_photo'
  | 'worried'
  | 'calling_player'
  | 'calling_police'
  | 'coming_to_apartment'
  | 'endangered'
  | 'safe'
  | 'injured'
  | 'dead';

export type EvidencePhase =
  | 'package_unnoticed'
  | 'package_seen'
  | 'package_opened'
  | 'package_photographed'
  | 'evidence_shared'
  | 'evidence_backed_up'
  | 'evidence_hidden'
  | 'evidence_destroyed'
  | 'evidence_submitted';

export type StoryTone = 'neutral' | 'memory' | 'clue' | 'threat' | 'death' | 'win' | 'system';
export type StoryChannel = 'ambient' | 'action' | 'memory' | 'system';
export type NarrationChannel = 'phone' | 'doorstep' | 'room';
export type StoryRoute = 'undecided' | 'fortify' | 'leave' | 'surrender';

export type EndingId =
  | 'death'
  | 'escaped_no_evidence'
  | 'escaped_with_evidence';

export type EndingReason =
  | 'deadline_murder'
  | 'opened_package_handoff'
  | 'forced_entry'
  | 'window_route'
  | 'ambient_pressure'
  | 'self_inflicted'
  | 'killer_dead_with_evidence'
  | 'killer_dead_no_evidence'
  | 'deadline_survived_with_evidence'
  | 'police_arrived_with_evidence'
  | 'police_arrived_without_evidence'
  | 'escaped_without_evidence'
  | 'phone_battery_depleted'
  | 'unknown';

export type ScoreRank = 'S' | 'A' | 'B' | 'C' | 'D' | 'F';

/** AI 可以自由创造 intent。常用值: inspect, attack, pick_up, use_item, communicate, wait, escape 等 */
export type ActionIntent = string;

/** AI 可以自由使用任意 target。以下仅为常用值参考。 */
export type ActionTarget = string;

export interface ParsedAction {
  id: string;
  raw: string;
  intent: ActionIntent;
  target: ActionTarget;
  method?: string;
  confidence: number;
  /** 动作分析 agent 评估的本回合耗时，单位分钟，范围 1~5 */
  timeCost: number;
  noise: number;
  risk: 'low' | 'medium' | 'high';
  /** Parser Agent 对与陈怀民沟通渠道的判断；规则层只在缺失时兜底推断。 */
  contactChannel?: 'phone' | 'doorstep' | 'unspecified';
  /** Parser Agent 对拾取物用途的判断；决定是否产生武器线索。 */
  itemKind?: 'weapon' | 'utility' | 'evidence' | 'unknown';
  /** 语义编译器确认的通信正文与附件；NPC 回复不得只依赖可能被截断的 raw。 */
  communication?: {
    content: string;
    attachmentIds: string[];
    channel?: string;
  };
}

export interface ActionPlan {
  id: string;
  raw: string;
  summary: string;
  actions: ParsedAction[];
  confidence: number;
  warnings: string[];
}

export interface StoryLogEntry {
  id: string;
  run: number;
  minute: number;
  title: string;
  text: string;
  tone: StoryTone;
  channel?: StoryChannel;
  presentationChannel?: NarrationChannel;
  isAiNarration?: boolean;
}

export interface DialogueExchange {
  id: string;
  turnId: string;
  run: number;
  minute: number;
  speakerId: string;
  speakerLabel: string;
  recipientIds: string[];
  channel: NarrationChannel;
  text: string;
}

export type MemoryScope = 'short_term' | 'current_run' | 'cross_run' | 'character';
export type MemoryKind = 'observation' | 'action' | 'clue' | 'death' | 'checkpoint' | 'lesson';
export type CharacterMemoryOwner = 'player' | 'linYue' | 'killer';
export type MemorySource = 'rule' | 'ai' | 'system' | 'legacy';

export interface MemoryFragment {
  id: string;
  run: number;
  minute?: number;
  title: string;
  text: string;
  scope?: MemoryScope;
  kind?: MemoryKind;
  owner?: CharacterMemoryOwner;
  importance?: number;
  source?: MemorySource;
}

export interface LoopMemory {
  shortTerm: MemoryFragment[];
  currentRun: MemoryFragment[];
  crossRun: MemoryFragment[];
  characters: {
    player: MemoryFragment[];
    linYue: MemoryFragment[];
    killer: MemoryFragment[];
  };
}

/** A player-visible fact captured from one or more events in the same atomic commit. */
export interface ObservationRecord {
  id: string;
  subject: string;
  predicate: string;
  value: boolean | number | string | null;
  scope: string;
  visibleFactIds: string[];
  sourceEventIds: string[];
  observedAt: { run: number; minute: number };
}

export interface ClueRecord {
  id: string;
  title: string;
  detail: string;
  /** 'ai_generated' 由叙事 AI 动态生成 | 'static_fallback' 来自 clueBook | 'player_discovered' 由规则引擎触发 */
  source: 'ai_generated' | 'static_fallback' | 'player_discovered';
  weight: number;
  /** 发现时间和轮次 */
  discoveredAt: { run: number; minute: number };
  /** 跨循环保留（默认 true，AI 生成的线索在死亡后依然记得） */
  isPersistent: boolean;
  /** Phase-four provenance. Legacy saves may omit these fields. */
  claims?: string[];
  basedOnObservationIds?: string[];
  sourceEventIds?: string[];
}

export interface RoomObjectState {
  id: string;
  name: string;
  location: string;
  visible: boolean;
  inspected: boolean;
  state: Record<string, boolean | number | string | null>;
}

export type GameAssetKind = 'physical' | 'image' | 'audio' | 'document';

export interface GameAsset {
  id: string;
  kind: GameAssetKind;
  label: string;
  ownerId: string;
  location: string;
  aliases: string[];
  sourceEntityIds: string[];
  accessibleToActorIds: string[];
  createdAt: { run: number; minute: number };
  createdByActionId: string;
  createdByEventId: string;
  flags: Record<string, boolean | number | string | null>;
}

export interface KillerKnowledge {
  knowsPackageAt503: boolean;
  knowsPlayerOpenedPackage: boolean | 'uncertain';
  knowsPlayerPhotographedPackage: boolean;
  knowsPlayerContactedLinYue: boolean;
  knowsDoorBarricaded: boolean;
  knowsWindowLocked: boolean;
  knowsPoliceCalled: boolean;
  suspectsPlayerIsAlert: boolean;
  knowsEvidenceLocation: string | null;
}

export interface PlayerCondition {
  injury: 'none' | 'minor' | 'bleeding' | 'leg_injured' | 'critical';
  stress: number;
  hidden: boolean;
}

export interface GameState {
  run: number;
  minute: number;
  route?: StoryRoute;
  phase: GamePhase;
  killerPhase: KillerPhase;
  /** 杀手的物理状态——规则引擎和 AI 据此判断他能做什么 */
  killerStatus: KillerStatus;
  policePhase: PolicePhase;
  /** Confirmed police arrival time; absent until dispatch is confirmed. */
  policeEtaMinute?: number;
  linYuePhase: LinYuePhase;
  evidencePhase: EvidencePhase;
  threat: number;
  suspicion: number;
  player: PlayerCondition;
  /** 当前手持物品 id（用于攻击判定），null 表示空手 */
  playerHolding: string | null;
  /** 本轮是否发生了战斗——战斗发生后触发结局检测 */
  combatTriggered: boolean;
  /** 线索列表——ClueRecord[] 替代旧的 string[]，支持 AI 动态生成 */
  clues: ClueRecord[];
  /** Confirmed player-visible observations used as the only source of phase-four clues. */
  observations: ObservationRecord[];
  /** Loop-scoped physical and digital assets available to agents through a read-only projection. */
  assets: Record<string, GameAsset>;
  room: Record<string, RoomObjectState>;
  killerKnowledge: KillerKnowledge;
  memory: LoopMemory;
  log: StoryLogEntry[];
  /** Player-visible dialogue with stable speaker and recipient identities. */
  dialogue?: DialogueExchange[];
  ending: EndingId | null;
  endingReason: EndingReason | null;
  score: ScoreResult | null;
  /** 手机电量（分钟），独立追踪 */
  phoneBattery: number;
  /** 手机是否可用（电量 > 0 且未被损坏） */
  phoneFunctional: boolean;
  /** 死亡回溯后的首回合保护，保证玩家不会在刚醒来的第一回合再次死亡 */
  reviveProtectionTurns?: number;
  /** Hidden resolver: once real police are confirmed, the background minute when they arrive. */
  policeArrivalMinute?: number;
  /** Optional Behavior Network snapshot while legacy GameState remains authoritative. */
  world?: WorldState;
  /** v3: 跨循环已激活的玩家知识 */
  activatedKnowledge: PlayerKnowledge[];
  /** v3: 本轮新激活的知识 */
  currentRunKnowledge: PlayerKnowledge[];
  /** v3: 跨循环已发现的线索 ID */
  discoveredClueIds: string[];
  /** Loop-scoped flags written only by deterministic storylets and rules. */
  storyFlags?: Record<string, boolean>;
}

export interface RuleEvent {
  kind: 'action' | 'clue' | 'state_change' | 'sound' | 'message' | 'threat' | 'ending';
  subject: string;
  summary: string;
  sensoryHints: string[];
  visibility: 'player' | 'killer' | 'hidden';
  channel?: NarrationChannel;
  npcReply?: boolean;
}

export interface RuleResult {
  title: string;
  text: string;
  tone: StoryTone;
  addedClues: ClueRecord[];
  timePassed: number;
  threatDelta: number;
  events: RuleEvent[];
  state: GameState;
}

export interface RecommendedAction {
  id: string;
  label: string;
  rationale: string;
  intent?: ActionIntent;
  target?: ActionTarget;
}

export interface CombatContext {
  playerWeapon: string | null;
  killerArmed: boolean;
  advantage: 'player' | 'killer' | 'mutual';
}

export interface ConfirmedNarrationFact {
  id: string;
  origin: 'player' | 'killer' | 'world' | 'rule';
  type: string;
  subject: string;
  summary: string;
  facts: string[];
  visibility: 'player' | 'public';
  causationId?: string;
}

export interface ConfirmedWorldNarrationEvent {
  id: string;
  minute: number;
  type: WorldEvent['type'];
  actors: WorldEvent['actors'];
  location?: WorldEvent['location'];
  facts: string[];
  visibility: 'player' | 'public';
  narrationHint?: string;
}

export interface NarrationContext {
  run: number;
  minute: number;
  turnIndex: number;
  playerActionSummary: string;
  events: RuleEvent[];
  /** Player-visible facts confirmed by the rule kernel or world simulator. */
  confirmedFacts: ConfirmedNarrationFact[];
  /** Deterministic titles may guide presentation but carry no state authority. */
  confirmedTitles: { action: string; ambient: string };
  stateSnapshot: {
    phase: GamePhase;
    killerPhase: KillerPhase;
    killerStatus: KillerStatus;
    policePhase: PolicePhase;
    linYuePhase: LinYuePhase;
    evidencePhase: EvidencePhase;
    threat: number;
    suspicion: number;
    injury: PlayerCondition['injury'];
    stress: number;
    clues: ClueRecord[];
    ending: EndingId | null;
    endingReason: EndingReason | null;
    phoneBattery: number;
    phoneFunctional: boolean;
    playerHolding: string | null;
    combatTriggered: boolean;
  };
  /** AI 生成线索时的参考：已有线索标题列表 */
  knownClueTitles: string[];
  /** 战斗上下文（仅在 combatTriggered 时提供） */
  combatContext?: CombatContext;
  /** 当前剧情阶段描述（供 AI 叙事判断节奏） */
  plotPhase: string;
  /** 玩家处境摘要 */
  playerSituation: string;
  /** Confirmed Behavior Network events visible to narration only; these are read-only facts. */
  confirmedWorldEvents?: ConfirmedWorldNarrationEvent[];
  forbiddenFacts: string[];
  styleGuide: string[];
}

export interface NpcReply {
  speaker: 'linyue' | 'police_dispatch' | 'chen_huaimin';
  text: string;
  intent: string;
  riskWarning: string;
  suggestedExternalAction: string;
  /** Asset ids explicitly acknowledged from the confirmed inbound message. */
  observedAssetIds?: string[];
}

export interface KillerStrategy {
  id: string;
  /** AI 自由选择策略类型。常用: spare_key_entry, window_route, landlord_excuse, phone_probe, direct_confrontation, retreat 等 */
  type: string;
  title: string;
  rationale: string;
  responseHint?: string;
  visibleToPlayer: boolean;
  risk: 'low' | 'medium' | 'high';
}

export interface Narration {
  title: string;
  text: string;
  channel?: NarrationChannel;
  /** AI 可直接声明本回合已进入某个明确结局 */
  ending?: EndingId;
  /** AI 判断：这一叙事是否意味着玩家死亡 */
  isFatal?: boolean;
  /** AI 判断：这一叙事是否意味着杀手死亡 */
  killerKilled?: boolean;
  /** AI 动态生成的线索 */
  clue?: {
    id: string;
    title: string;
    detail: string;
    weight: number;
  };
}

export interface ScoreResult {
  total: number;
  rank: ScoreRank;
  survival: number;
  truth: number;
  evidence: number;
  npc: number;
  injury: number;
  riskControl: number;
  notes: string[];
}

export interface TurnResolution {
  plan: ActionPlan;
  playerResult: RuleResult;
  killerStrategy: KillerStrategy;
  killerResult: RuleResult;
  narration: Narration;
  actionNarration?: Narration;
  ambientNarration?: Narration;
  eventNarrations?: Narration[];
  npcReply?: NpcReply | null;
  recommendedActions?: RecommendedAction[];
  worldTickTrace?: WorldEvent[];
  finalState: GameState;
}

export interface AmbientResolution {
  ambientResult: RuleResult;
  killerStrategy: KillerStrategy;
  killerResult: RuleResult;
  narration: Narration;
  finalState: GameState;
}

// ===== v3 结局系统类型 =====

export type DeathPathType = 'suppression' | 'enforcement' | 'cleanup' | 'frameup';

export interface DeathPathResult {
  path: DeathPathType;
  killer: 'chen_huaimin' | 'fake_police' | 'zhao_hongyuan';
  rationale: string;
  triggeredBy: string[];
}

export interface PlayerKnowledge {
  id: string;
  label: string;
  activatedAt: { run: number; minute: number };
  /** All leaf clues supporting this conclusion, including clues inherited through other conclusions. */
  sourceClueIds: string[];
  /** Clues referenced directly by this conclusion's rule. */
  directSourceClueIds?: string[];
  /** Conclusions referenced directly by this conclusion's rule. */
  sourceKnowledgeIds?: string[];
  truthLayerContribution: number;
  excludes: string[];
  category?: KnowledgeCategory;
  stage?: KnowledgeStage;
  ruleVersion?: number;
}

export type KnowledgeCategory = 'conclusion' | 'hypothesis';
export type KnowledgeStage = 0 | 1 | 2 | 3 | 4;
export type TruthStage = 'L0' | 'L1' | 'L2' | 'L3' | 'L4';

export type KnowledgeRequirement =
  | { kind: 'clue'; id: string }
  | { kind: 'knowledge'; id: string }
  | { kind: 'all'; requirements: KnowledgeRequirement[] }
  | { kind: 'any'; requirements: KnowledgeRequirement[]; minimum?: number };

export interface KnowledgeDefinition {
  id: string;
  label: string;
  category: KnowledgeCategory;
  stage: KnowledgeStage;
  requirement: KnowledgeRequirement;
  /** Compatibility fields for old saves and callers; new rules use requirement. */
  requiredClueIds?: string[];
  anyOf?: { clueIds: string[]; count: number };
  excludes: string[];
  invalidatedBy?: KnowledgeRequirement;
  truthLayerContribution: number;
  unlocksDirection: string;
  ruleVersion?: number;
}

export interface TruthDerivation {
  truthLayer: number;
  stage: TruthStage;
  confirmedKnowledgeIds: string[];
  hypothesisIds: string[];
  topLevelKnowledgeIds: string[];
  supportingClueIds: string[];
  unlockedDirections: string[];
}

export type EndingTier = 'S' | 'A' | 'B' | 'C' | 'D';

export interface EndingTierResult {
  tier: EndingTier;
  totalScore: number;
  breakdown: {
    truthLayer: number;
    evidenceStrength: number;
    externalReach: number;
    survivors: number;
    cycleCost: number;
  };
  narrative: string;
  backtrackHint: string | null;
}

export interface DeductionClaim {
  statement: string;
  knowledgeId: string | null;
  verdict: 'confirmed' | 'contradicted' | 'unrecognized';
}

export interface DeductionResult {
  claims: DeductionClaim[];
  confirmedCount: number;
  totalAsked: number;
  passed: boolean;
  consecutiveFailures: number;
}
