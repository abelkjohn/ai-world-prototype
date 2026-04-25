export type StoryGenre =
  | "fantasy"
  | "sci-fi"
  | "horror"
  | "mystery"
  | "post-apocalyptic"
  | "custom";

export type WorldEntityType =
  | "person"
  | "place"
  | "object"
  | "faction"
  | "quest"
  | "event";

export type WorldFactKind =
  | "observed"
  | "claim"
  | "rumor"
  | "player-belief"
  | "secret";

export type WorldFact = {
  id: string;
  text: string;
  kind: WorldFactKind;
  confidence: number;
  sourceTurnIds: string[];
  createdAt: number;
  updatedAt: number;
};

export type WorldEntityRelationship = {
  entityId: string;
  relation: string;
  confidence: number;
};

export type WorldEntity = {
  id: string;
  sessionId: string;
  type: WorldEntityType;
  name: string;
  aliases: string[];
  shortDescription: string;
  facts: WorldFact[];
  relationships: WorldEntityRelationship[];
  lastSeenTurnIndex?: number;
  lastKnownLocationId?: string;
  openThreads: string[];
  createdAt: number;
  updatedAt: number;
};

export type PlayerStatus = {
  summary: string;
  inventory: string[];
  conditions: string[];
};

export type StoryWorldState = {
  entityIds: string[];
  openThreadIds: string[];
};

export type StorySession = {
  id: string;
  title: string;
  premise: string;
  genre: StoryGenre;
  createdAt: number;
  updatedAt: number;

  currentLocationId?: string;
  currentLocationName?: string;

  playerStatus: PlayerStatus;
  openThreads: string[];

  world?: StoryWorldState;
};

export type StoryStatePatchEntityMention = {
  name: string;
  type: WorldEntityType;
  description?: string;
  aliases?: string[];
};

export type StoryStatePatchFactUpdate = {
  entityName: string;
  fact: string;
  kind: WorldFactKind;
  confidence?: number;
};

export type StoryStatePatch = {
  currentLocationName?: string;

  playerStatusSummary?: string;

  inventoryAdd?: string[];
  inventoryRemove?: string[];

  playerConditionsAdd?: string[];
  playerConditionsRemove?: string[];

  mentionedEntities?: StoryStatePatchEntityMention[];

  entityFactUpdates?: StoryStatePatchFactUpdate[];

  openThreadsAdd?: string[];
  openThreadsResolve?: string[];

  estimatedTimeAdvance?: string;
};

export type StoryTurnModelOutput = {
  narration: string;
  suggestedActions?: string[];
  statePatch: StoryStatePatch;
};

export type StoryTurn = {
  id: string;
  sessionId: string;
  index: number;
  playerText: string;
  narratorText: string;
  createdAt: number;
  updatedAt: number;

  estimatedTimeAdvance?: string;
  mentionedEntityIds?: string[];
  statePatch?: StoryStatePatch;
  statePatchApplied?: boolean;
  statePatchParseError?: string;
};

export type StoryRecentTurn = {
  playerText: string;
  narratorText: string;
};

export type StoryPromptMemoryFact = {
  text: string;
  kind: WorldFactKind;
  confidence: number;
};

export type StoryPromptMemoryEntity = {
  id: string;
  type: WorldEntityType;
  name: string;
  aliases: string[];
  shortDescription: string;
  facts: StoryPromptMemoryFact[];
  lastSeenTurnIndex?: number;
  openThreads: string[];
};

export type StoryPromptCampaignSummary = {
  summary: string;
  majorEvents: string[];
  unresolvedThreads: string[];
  lastCoveredTurnIndex: number;
};

export type StoryPromptPlayerState = {
  summary: string;
  inventory: string[];
  conditions: string[];
  currentLocationName?: string;
  openThreads: string[];
};

export type StoryMemoryContext = {
  campaignSummary?: StoryPromptCampaignSummary;
  playerState?: StoryPromptPlayerState;
  currentLocationEntity?: StoryPromptMemoryEntity;
  relevantEntities: StoryPromptMemoryEntity[];
  openThreads: string[];

  /**
   * Kept for internal inspection/backward compatibility.
   * The prompt builder intentionally does not include these notes,
   * because debug-flavored text does not belong in the story prompt.
   */
  retrievalNotes?: string[];
};

export type StorySummaryTurn = {
  id?: string;
  index: number;
  playerText: string;
  narratorText: string;
};

export type StoryChunkSummary = {
  id: string;
  sessionId: string;
  turnStartIndex: number;
  turnEndIndex: number;
  summary: string;
  keyEvents: string[];
  importantEntities: string[];
  unresolvedThreads: string[];
  createdAt: number;
};

export type StoryChunkSummaryRequest = {
  sessionId: string;
  premise?: string;
  genre?: StoryGenre;
  turnStartIndex: number;
  turnEndIndex: number;
  turns: StorySummaryTurn[];
  openThreads?: string[];
};

export type StoryChunkSummaryResponse = {
  ok: true;
  summary: StoryChunkSummary;
};

export type StoryCampaignSummary = {
  sessionId: string;
  summary: string;
  majorEvents: string[];
  unresolvedThreads: string[];
  lastCoveredTurnIndex: number;
  createdAt: number;
  updatedAt: number;
};

export type StoryCampaignSummaryRequest = {
  sessionId: string;
  premise?: string;
  genre?: StoryGenre;
  previousSummary?: StoryCampaignSummary | null;
  chunkSummary: StoryChunkSummary;
};

export type StoryCampaignSummaryResponse = {
  ok: true;
  campaignSummary: StoryCampaignSummary;
};

export type StoryTurnRequest = {
  sessionId: string;
  premise?: string;
  genre?: StoryGenre;
  playerText: string;
  recentTurns?: StoryRecentTurn[];
  memoryContext?: StoryMemoryContext;
};

export type StoryTurnResponse = {
  ok: true;
  narration: string;
  model: string;
  provider: string;
};

export type StoryTurnErrorResponse = {
  ok: false;
  error: {
    code: string;
    message: string;
    developerMessage?: string;
  };
};

export type StoryTurnStreamEvent =
  | {
      type: "narration_delta";
      text: string;
    }
  | {
      type: "state_patch";
      statePatch: StoryStatePatch | null;
      parseError?: string;
    }
  | {
      type: "done";
    };