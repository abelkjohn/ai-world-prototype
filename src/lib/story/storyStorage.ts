"use client";

import type {
  PlayerStatus,
  StoryCampaignSummary,
  StoryChunkSummary,
  StoryGenre,
  StoryMemoryContext,
  StoryMemoryUpdate,
  StoryMemoryUpdateEntityMention,
  StoryMemoryUpdateFactUpdate,
  StoryPromptMemoryEntity,
  StoryRecentTurn,
  StorySession,
  StoryStatePatch,
  StoryStatePatchEntityMention,
  StoryStatePatchFactUpdate,
  StoryTurn,
  StoryWorldState,
  WorldEntity,
  WorldEntityRelationship,
  WorldEntityType,
  WorldFact,
  WorldFactKind,
} from "@/lib/story/types";

const STORY_SESSIONS_KEY = "ai-dungeon-prototype:story-sessions";
const STORY_TURNS_KEY = "ai-dungeon-prototype:story-turns";
const WORLD_ENTITIES_KEY = "ai-dungeon-prototype:world-entities";
const STORY_CHUNK_SUMMARIES_KEY = "ai-dungeon-prototype:chunk-summaries";
const STORY_CAMPAIGN_SUMMARIES_KEY =
  "ai-dungeon-prototype:campaign-summaries";

const VALID_GENRES = new Set<StoryGenre>([
  "fantasy",
  "sci-fi",
  "horror",
  "mystery",
  "post-apocalyptic",
  "custom",
]);

const VALID_ENTITY_TYPES = new Set<WorldEntityType>([
  "person",
  "place",
  "object",
  "faction",
  "quest",
  "event",
]);

const VALID_FACT_KINDS = new Set<WorldFactKind>([
  "observed",
  "claim",
  "rumor",
  "player-belief",
  "secret",
]);

function createId(prefix: string) {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return `${prefix}_${crypto.randomUUID()}`;
  }

  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2)}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function safeSetLocalStorage(key: string, value: unknown) {
  if (typeof window === "undefined") {
    return;
  }

  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch (error) {
    console.error("[storyStorage.localStorage_write_failed]", {
      key,
      error,
    });
  }
}

function safeReadJsonArray(key: string) {
  if (typeof window === "undefined") {
    return [];
  }

  try {
    const raw = window.localStorage.getItem(key);

    if (!raw) {
      return [];
    }

    const parsed = JSON.parse(raw);

    return Array.isArray(parsed) ? parsed : [];
  } catch (error) {
    console.error("[storyStorage.localStorage_read_failed]", {
      key,
      error,
    });

    return [];
  }
}

function normalizeTitle(value: string) {
  const trimmed = value.trim().replace(/\s+/g, " ");

  if (!trimmed) {
    return "Untitled story";
  }

  return trimmed.length > 72 ? `${trimmed.slice(0, 69)}...` : trimmed;
}

function cleanString(value: unknown, maxLength = 500) {
  if (typeof value !== "string") {
    return "";
  }

  return value.trim().replace(/\s+/g, " ").slice(0, maxLength);
}

function cleanStringList(value: unknown, maxItems = 40, maxLength = 240) {
  if (!Array.isArray(value)) {
    return [];
  }

  return value
    .map((item) => cleanString(item, maxLength))
    .filter(Boolean)
    .slice(0, maxItems);
}

function normalizeKey(value: string) {
  return value.trim().replace(/\s+/g, " ").toLowerCase();
}

function addUniqueStrings(current: string[], additions: unknown) {
  const next = [...current];
  const seen = new Set(next.map(normalizeKey));

  for (const item of cleanStringList(additions)) {
    const key = normalizeKey(item);

    if (!key || seen.has(key)) {
      continue;
    }

    seen.add(key);
    next.push(item);
  }

  return next;
}

function removeStrings(current: string[], removals: unknown) {
  const removalKeys = new Set(cleanStringList(removals).map(normalizeKey));

  if (removalKeys.size === 0) {
    return current;
  }

  return current.filter((item) => !removalKeys.has(normalizeKey(item)));
}

function normalizeGenre(value: unknown): StoryGenre {
  if (typeof value === "string" && VALID_GENRES.has(value as StoryGenre)) {
    return value as StoryGenre;
  }

  return "fantasy";
}

function normalizeEntityType(value: unknown): WorldEntityType {
  if (
    typeof value === "string" &&
    VALID_ENTITY_TYPES.has(value as WorldEntityType)
  ) {
    return value as WorldEntityType;
  }

  return "event";
}

function normalizeFactKind(value: unknown): WorldFactKind {
  if (
    typeof value === "string" &&
    VALID_FACT_KINDS.has(value as WorldFactKind)
  ) {
    return value as WorldFactKind;
  }

  return "observed";
}

function normalizeNumber(value: unknown, fallback: number) {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }

  return fallback;
}

function normalizeConfidence(value: unknown, fallback = 0.8) {
  const raw = normalizeNumber(value, fallback);

  return Math.max(0, Math.min(1, raw));
}

function getEntityKeys(entity: Pick<WorldEntity, "name" | "aliases">) {
  return new Set(
    [entity.name, ...entity.aliases].map(normalizeKey).filter(Boolean)
  );
}

function hasOverlappingEntityKey(a: WorldEntity, b: WorldEntity) {
  const aKeys = getEntityKeys(a);
  const bKeys = getEntityKeys(b);

  for (const key of aKeys) {
    if (bKeys.has(key)) {
      return true;
    }
  }

  return false;
}

function shouldMergeEntities(a: WorldEntity, b: WorldEntity) {
  if (a.sessionId !== b.sessionId) {
    return false;
  }

  if (!hasOverlappingEntityKey(a, b)) {
    return false;
  }

  if (normalizeKey(a.name) === normalizeKey(b.name)) {
    return true;
  }

  return a.type === b.type;
}

function normalizePlayerStatus(value: unknown): PlayerStatus {
  if (!isRecord(value)) {
    return {
      summary: "Ready to begin.",
      inventory: [],
      conditions: [],
    };
  }

  return {
    summary: cleanString(value.summary, 420) || "Ready to begin.",
    inventory: cleanStringList(value.inventory),
    conditions: cleanStringList(value.conditions),
  };
}

function normalizeWorldState(value: unknown): StoryWorldState {
  if (!isRecord(value)) {
    return {
      entityIds: [],
      openThreadIds: [],
    };
  }

  return {
    entityIds: cleanStringList(value.entityIds, 500, 240),
    openThreadIds: cleanStringList(value.openThreadIds, 500, 240),
  };
}

function normalizeStatePatchEntityMention(
  value: unknown
): StoryStatePatchEntityMention | null {
  if (!isRecord(value)) {
    return null;
  }

  const name = cleanString(value.name, 160);

  if (!name) {
    return null;
  }

  const description = cleanString(value.description, 500);
  const aliases = cleanStringList(value.aliases, 20, 160);

  return {
    name,
    type: normalizeEntityType(value.type),
    ...(description ? { description } : {}),
    ...(aliases.length > 0 ? { aliases } : {}),
  };
}

function normalizeStatePatchFactUpdate(
  value: unknown
): StoryStatePatchFactUpdate | null {
  if (!isRecord(value)) {
    return null;
  }

  const entityName = cleanString(value.entityName, 160);
  const fact = cleanString(value.fact, 500);

  if (!entityName || !fact) {
    return null;
  }

  return {
    entityName,
    fact,
    kind: normalizeFactKind(value.kind),
    ...(typeof value.confidence === "number"
      ? { confidence: normalizeConfidence(value.confidence) }
      : {}),
  };
}

function normalizeStatePatch(value: unknown): StoryStatePatch | undefined {
  if (!isRecord(value)) {
    return undefined;
  }

  const currentLocationName = cleanString(value.currentLocationName, 160);
  const playerStatusSummary = cleanString(value.playerStatusSummary, 420);
  const estimatedTimeAdvance = cleanString(value.estimatedTimeAdvance, 120);

  const mentionedEntities = Array.isArray(value.mentionedEntities)
    ? value.mentionedEntities
        .map(normalizeStatePatchEntityMention)
        .filter((item): item is StoryStatePatchEntityMention => Boolean(item))
    : [];

  const entityFactUpdates = Array.isArray(value.entityFactUpdates)
    ? value.entityFactUpdates
        .map(normalizeStatePatchFactUpdate)
        .filter((item): item is StoryStatePatchFactUpdate => Boolean(item))
    : [];

  const patch: StoryStatePatch = {
    ...(currentLocationName ? { currentLocationName } : {}),
    ...(playerStatusSummary ? { playerStatusSummary } : {}),

    inventoryAdd: cleanStringList(value.inventoryAdd),
    inventoryRemove: cleanStringList(value.inventoryRemove),

    playerConditionsAdd: cleanStringList(value.playerConditionsAdd),
    playerConditionsRemove: cleanStringList(value.playerConditionsRemove),

    ...(mentionedEntities.length > 0 ? { mentionedEntities } : {}),
    ...(entityFactUpdates.length > 0 ? { entityFactUpdates } : {}),

    openThreadsAdd: cleanStringList(value.openThreadsAdd, 40, 360),
    openThreadsResolve: cleanStringList(value.openThreadsResolve, 40, 360),

    ...(estimatedTimeAdvance ? { estimatedTimeAdvance } : {}),
  };

  const hasMeaningfulPatch =
    Boolean(patch.currentLocationName) ||
    Boolean(patch.playerStatusSummary) ||
    Boolean(patch.estimatedTimeAdvance) ||
    Boolean(patch.inventoryAdd?.length) ||
    Boolean(patch.inventoryRemove?.length) ||
    Boolean(patch.playerConditionsAdd?.length) ||
    Boolean(patch.playerConditionsRemove?.length) ||
    Boolean(patch.mentionedEntities?.length) ||
    Boolean(patch.entityFactUpdates?.length) ||
    Boolean(patch.openThreadsAdd?.length) ||
    Boolean(patch.openThreadsResolve?.length);

  return hasMeaningfulPatch ? patch : undefined;
}

function normalizeStorySession(value: unknown): StorySession | null {
  if (!isRecord(value)) {
    return null;
  }

  const id = cleanString(value.id, 200);
  const title = cleanString(value.title, 120);
  const premise = cleanString(value.premise, 1_500);

  if (!id || !title || !premise) {
    return null;
  }

  const createdAt = normalizeNumber(value.createdAt, Date.now());
  const updatedAt = normalizeNumber(value.updatedAt, createdAt);

  const currentLocationName = cleanString(value.currentLocationName, 160);
  const currentLocationId = cleanString(value.currentLocationId, 200);

  return {
    id,
    title,
    premise,
    genre: normalizeGenre(value.genre),
    createdAt,
    updatedAt,

    ...(currentLocationId ? { currentLocationId } : {}),
    ...(currentLocationName ? { currentLocationName } : {}),

    playerStatus: normalizePlayerStatus(value.playerStatus),
    openThreads: cleanStringList(value.openThreads, 40, 360),
    world: normalizeWorldState(value.world),
  };
}

function normalizeStoryTurn(value: unknown): StoryTurn | null {
  if (!isRecord(value)) {
    return null;
  }

  const id = cleanString(value.id, 200);
  const sessionId = cleanString(value.sessionId, 200);
  const index = normalizeNumber(value.index, 0);
  const playerText = cleanString(value.playerText, 2_000);
  const narratorText = cleanString(value.narratorText, 6_000);

  if (!id || !sessionId || !index || !playerText || !narratorText) {
    return null;
  }

  const createdAt = normalizeNumber(value.createdAt, Date.now());
  const updatedAt = normalizeNumber(value.updatedAt, createdAt);

  const estimatedTimeAdvance = cleanString(value.estimatedTimeAdvance, 120);
  const statePatch = normalizeStatePatch(value.statePatch);
  const statePatchParseError = cleanString(value.statePatchParseError, 500);

  return {
    id,
    sessionId,
    index,
    playerText,
    narratorText,
    createdAt,
    updatedAt,

    ...(estimatedTimeAdvance ? { estimatedTimeAdvance } : {}),
    mentionedEntityIds: cleanStringList(value.mentionedEntityIds, 100, 240),
    ...(statePatch ? { statePatch } : {}),
    ...(typeof value.statePatchApplied === "boolean"
      ? { statePatchApplied: value.statePatchApplied }
      : {}),
    ...(statePatchParseError ? { statePatchParseError } : {}),
  };
}

function normalizeWorldFact(value: unknown): WorldFact | null {
  if (!isRecord(value)) {
    return null;
  }

  const id = cleanString(value.id, 200);
  const text = cleanString(value.text, 500);

  if (!id || !text) {
    return null;
  }

  const now = Date.now();

  return {
    id,
    text,
    kind: normalizeFactKind(value.kind),
    confidence: normalizeConfidence(value.confidence),
    sourceTurnIds: cleanStringList(value.sourceTurnIds, 50, 240),
    createdAt: normalizeNumber(value.createdAt, now),
    updatedAt: normalizeNumber(value.updatedAt, now),
  };
}

function normalizeRelationship(value: unknown): WorldEntityRelationship | null {
  if (!isRecord(value)) {
    return null;
  }

  const entityId = cleanString(value.entityId, 200);
  const relation = cleanString(value.relation, 240);

  if (!entityId || !relation) {
    return null;
  }

  return {
    entityId,
    relation,
    confidence: normalizeConfidence(value.confidence),
  };
}

function normalizeWorldEntity(value: unknown): WorldEntity | null {
  if (!isRecord(value)) {
    return null;
  }

  const id = cleanString(value.id, 200);
  const sessionId = cleanString(value.sessionId, 200);
  const name = cleanString(value.name, 160);

  if (!id || !sessionId || !name) {
    return null;
  }

  const now = Date.now();

  const facts = Array.isArray(value.facts)
    ? value.facts
        .map(normalizeWorldFact)
        .filter((fact): fact is WorldFact => Boolean(fact))
    : [];

  const relationships = Array.isArray(value.relationships)
    ? value.relationships
        .map(normalizeRelationship)
        .filter(
          (relationship): relationship is WorldEntityRelationship =>
            Boolean(relationship)
        )
    : [];

  const lastKnownLocationId = cleanString(value.lastKnownLocationId, 200);

  return {
    id,
    sessionId,
    type: normalizeEntityType(value.type),
    name,
    aliases: cleanStringList(value.aliases, 30, 160),
    shortDescription: cleanString(value.shortDescription, 500),
    facts,
    relationships,
    ...(typeof value.lastSeenTurnIndex === "number"
      ? { lastSeenTurnIndex: value.lastSeenTurnIndex }
      : {}),
    ...(lastKnownLocationId ? { lastKnownLocationId } : {}),
    openThreads: cleanStringList(value.openThreads, 30, 360),
    createdAt: normalizeNumber(value.createdAt, now),
    updatedAt: normalizeNumber(value.updatedAt, now),
  };
}

function normalizeChunkSummary(value: unknown): StoryChunkSummary | null {
  if (!isRecord(value)) {
    return null;
  }

  const id = cleanString(value.id, 200);
  const sessionId = cleanString(value.sessionId, 200);
  const summary = cleanString(value.summary, 1_200);

  if (!id || !sessionId || !summary) {
    return null;
  }

  const turnStartIndex = normalizeNumber(value.turnStartIndex, 0);
  const turnEndIndex = normalizeNumber(value.turnEndIndex, 0);

  if (!turnStartIndex || !turnEndIndex) {
    return null;
  }

  return {
    id,
    sessionId,
    turnStartIndex,
    turnEndIndex,
    summary,
    keyEvents: cleanStringList(value.keyEvents, 12, 300),
    importantEntities: cleanStringList(value.importantEntities, 16, 180),
    unresolvedThreads: cleanStringList(value.unresolvedThreads, 12, 300),
    createdAt: normalizeNumber(value.createdAt, Date.now()),
  };
}

function normalizeCampaignSummary(value: unknown): StoryCampaignSummary | null {
  if (!isRecord(value)) {
    return null;
  }

  const sessionId = cleanString(value.sessionId, 200);
  const summary = cleanString(value.summary, 1_800);

  if (!sessionId || !summary) {
    return null;
  }

  return {
    sessionId,
    summary,
    majorEvents: cleanStringList(value.majorEvents, 30, 300),
    unresolvedThreads: cleanStringList(value.unresolvedThreads, 30, 300),
    lastCoveredTurnIndex: normalizeNumber(value.lastCoveredTurnIndex, 0),
    createdAt: normalizeNumber(value.createdAt, Date.now()),
    updatedAt: normalizeNumber(value.updatedAt, Date.now()),
  };
}

function saveStorySessions(sessions: StorySession[]) {
  safeSetLocalStorage(STORY_SESSIONS_KEY, sessions);
}

function getStoredStoryTurns(): StoryTurn[] {
  return safeReadJsonArray(STORY_TURNS_KEY)
    .map(normalizeStoryTurn)
    .filter((turn): turn is StoryTurn => Boolean(turn));
}

function saveStoryTurns(turns: StoryTurn[]) {
  safeSetLocalStorage(STORY_TURNS_KEY, turns);
}

function getStoredWorldEntities(): WorldEntity[] {
  return safeReadJsonArray(WORLD_ENTITIES_KEY)
    .map(normalizeWorldEntity)
    .filter((entity): entity is WorldEntity => Boolean(entity));
}

function saveWorldEntities(entities: WorldEntity[]) {
  safeSetLocalStorage(WORLD_ENTITIES_KEY, entities);
}

function getStoredChunkSummaries(): StoryChunkSummary[] {
  return safeReadJsonArray(STORY_CHUNK_SUMMARIES_KEY)
    .map(normalizeChunkSummary)
    .filter((summary): summary is StoryChunkSummary => Boolean(summary));
}

function saveChunkSummaries(summaries: StoryChunkSummary[]) {
  safeSetLocalStorage(STORY_CHUNK_SUMMARIES_KEY, summaries);
}

function getStoredCampaignSummaries(): StoryCampaignSummary[] {
  return safeReadJsonArray(STORY_CAMPAIGN_SUMMARIES_KEY)
    .map(normalizeCampaignSummary)
    .filter((summary): summary is StoryCampaignSummary => Boolean(summary));
}

function saveCampaignSummaries(summaries: StoryCampaignSummary[]) {
  safeSetLocalStorage(STORY_CAMPAIGN_SUMMARIES_KEY, summaries);
}

function createWorldFact(input: {
  text: string;
  kind?: WorldFactKind;
  confidence?: number;
  sourceTurnId: string;
}): WorldFact {
  const now = Date.now();

  return {
    id: createId("fact"),
    text: input.text,
    kind: input.kind ?? "observed",
    confidence: normalizeConfidence(input.confidence),
    sourceTurnIds: [input.sourceTurnId],
    createdAt: now,
    updatedAt: now,
  };
}

function addOrUpdateFact(input: {
  entity: WorldEntity;
  text: string;
  kind: WorldFactKind;
  confidence?: number;
  sourceTurnId: string;
}) {
  const text = cleanString(input.text, 500);

  if (!text) {
    return input.entity;
  }

  const key = normalizeKey(text);
  const now = Date.now();

  const existingFactIndex = input.entity.facts.findIndex((fact) => {
    return normalizeKey(fact.text) === key && fact.kind === input.kind;
  });

  if (existingFactIndex >= 0) {
    const facts = [...input.entity.facts];
    const existing = facts[existingFactIndex];

    facts[existingFactIndex] = {
      ...existing,
      confidence: Math.max(
        existing.confidence,
        normalizeConfidence(input.confidence, existing.confidence)
      ),
      sourceTurnIds: addUniqueStrings(existing.sourceTurnIds, [
        input.sourceTurnId,
      ]),
      updatedAt: now,
    };

    return {
      ...input.entity,
      facts,
      updatedAt: now,
    };
  }

  return {
    ...input.entity,
    facts: [
      ...input.entity.facts,
      createWorldFact({
        text,
        kind: input.kind,
        confidence: input.confidence,
        sourceTurnId: input.sourceTurnId,
      }),
    ],
    updatedAt: now,
  };
}

function mergeFacts(primaryFacts: WorldFact[], duplicateFacts: WorldFact[]) {
  let merged = [...primaryFacts];

  for (const duplicateFact of duplicateFacts) {
    const existingIndex = merged.findIndex((fact) => {
      return (
        normalizeKey(fact.text) === normalizeKey(duplicateFact.text) &&
        fact.kind === duplicateFact.kind
      );
    });

    if (existingIndex >= 0) {
      const existing = merged[existingIndex];

      merged[existingIndex] = {
        ...existing,
        confidence: Math.max(existing.confidence, duplicateFact.confidence),
        sourceTurnIds: addUniqueStrings(
          existing.sourceTurnIds,
          duplicateFact.sourceTurnIds
        ),
        updatedAt: Math.max(existing.updatedAt, duplicateFact.updatedAt),
      };

      continue;
    }

    merged = [...merged, duplicateFact];
  }

  return merged;
}

function mergeRelationships(
  primaryRelationships: WorldEntityRelationship[],
  duplicateRelationships: WorldEntityRelationship[]
) {
  let merged = [...primaryRelationships];

  for (const duplicateRelationship of duplicateRelationships) {
    const existingIndex = merged.findIndex((relationship) => {
      return (
        relationship.entityId === duplicateRelationship.entityId &&
        normalizeKey(relationship.relation) ===
          normalizeKey(duplicateRelationship.relation)
      );
    });

    if (existingIndex >= 0) {
      const existing = merged[existingIndex];

      merged[existingIndex] = {
        ...existing,
        confidence: Math.max(
          existing.confidence,
          duplicateRelationship.confidence
        ),
      };

      continue;
    }

    merged = [...merged, duplicateRelationship];
  }

  return merged;
}

function mergeWorldEntities(primary: WorldEntity, duplicate: WorldEntity) {
  const aliasCandidates = [
    primary.name,
    ...primary.aliases,
    duplicate.name,
    ...duplicate.aliases,
  ].filter((alias) => normalizeKey(alias) !== normalizeKey(primary.name));

  const lastSeenTurnIndex =
    typeof primary.lastSeenTurnIndex === "number" &&
    typeof duplicate.lastSeenTurnIndex === "number"
      ? Math.max(primary.lastSeenTurnIndex, duplicate.lastSeenTurnIndex)
      : primary.lastSeenTurnIndex ?? duplicate.lastSeenTurnIndex;

  return {
    ...primary,
    aliases: addUniqueStrings([], aliasCandidates),
    shortDescription: primary.shortDescription || duplicate.shortDescription,
    facts: mergeFacts(primary.facts, duplicate.facts),
    relationships: mergeRelationships(
      primary.relationships,
      duplicate.relationships
    ),
    ...(typeof lastSeenTurnIndex === "number" ? { lastSeenTurnIndex } : {}),
    ...(primary.lastKnownLocationId || duplicate.lastKnownLocationId
      ? {
          lastKnownLocationId:
            primary.lastKnownLocationId ?? duplicate.lastKnownLocationId,
        }
      : {}),
    openThreads: addUniqueStrings(primary.openThreads, duplicate.openThreads),
    updatedAt: Math.max(primary.updatedAt, duplicate.updatedAt, Date.now()),
  };
}

function mergeDuplicateEntitiesForSession(input: {
  entities: WorldEntity[];
  sessionId: string;
}) {
  const nonSessionEntities = input.entities.filter(
    (entity) => entity.sessionId !== input.sessionId
  );

  const sessionEntities = input.entities
    .filter((entity) => entity.sessionId === input.sessionId)
    .sort((a, b) => a.createdAt - b.createdAt);

  const mergedSessionEntities: WorldEntity[] = [];

  for (const entity of sessionEntities) {
    const existingIndex = mergedSessionEntities.findIndex((candidate) =>
      shouldMergeEntities(candidate, entity)
    );

    if (existingIndex < 0) {
      mergedSessionEntities.push(entity);
      continue;
    }

    mergedSessionEntities[existingIndex] = mergeWorldEntities(
      mergedSessionEntities[existingIndex],
      entity
    );
  }

  return [...nonSessionEntities, ...mergedSessionEntities];
}

function findEntityIndexByNameOrAlias(input: {
  entities: WorldEntity[];
  sessionId: string;
  name: string;
  aliases?: string[];
}) {
  const keys = new Set(
    [input.name, ...(input.aliases ?? [])]
      .map(normalizeKey)
      .filter(Boolean)
  );

  return input.entities.findIndex((entity) => {
    if (entity.sessionId !== input.sessionId) {
      return false;
    }

    if (keys.has(normalizeKey(entity.name))) {
      return true;
    }

    return entity.aliases.some((alias) => keys.has(normalizeKey(alias)));
  });
}

function syncSessionEntities(input: {
  sessionId: string;
  entities: WorldEntity[];
}): StorySession | null {
  const sessions = getStorySessions();
  const sessionIndex = sessions.findIndex(
    (session) => session.id === input.sessionId
  );

  if (sessionIndex < 0) {
    return null;
  }

  const session = sessions[sessionIndex];
  const sessionEntities = input.entities.filter(
    (entity) => entity.sessionId === input.sessionId
  );

  const currentLocationName = session.currentLocationName
    ? normalizeKey(session.currentLocationName)
    : "";

  const currentLocationEntity = currentLocationName
    ? sessionEntities.find((entity) => {
        return (
          entity.type === "place" &&
          getEntityKeys(entity).has(currentLocationName)
        );
      })
    : null;

  const updatedSession: StorySession = {
    ...session,
    updatedAt: Date.now(),
    ...(currentLocationEntity
      ? { currentLocationId: currentLocationEntity.id }
      : {}),
    world: {
      ...normalizeWorldState(session.world),
      entityIds: sessionEntities.map((entity) => entity.id),
    },
  };

  const nextSessions = [...sessions];
  nextSessions[sessionIndex] = updatedSession;

  saveStorySessions(nextSessions);

  return updatedSession;
}

function buildEntityMentionsFromPatch(
  patch: StoryStatePatch
): StoryStatePatchEntityMention[] {
  const mentions = [...(patch.mentionedEntities ?? [])];

  const currentLocationName = cleanString(patch.currentLocationName, 160);

  if (currentLocationName) {
    const alreadyMentioned = mentions.some(
      (mention) =>
        normalizeKey(mention.name) === normalizeKey(currentLocationName)
    );

    if (!alreadyMentioned) {
      mentions.unshift({
        name: currentLocationName,
        type: "place",
        description: "Current location.",
      });
    }
  }

  return mentions;
}

function entityMatchesText(entity: WorldEntity, text: string) {
  const normalizedText = normalizeKey(text);

  if (!normalizedText) {
    return false;
  }

  const keys = [entity.name, ...entity.aliases]
    .map(normalizeKey)
    .filter((key) => key.length >= 3);

  return keys.some((key) => normalizedText.includes(key));
}

function entityMatchesAnyText(entity: WorldEntity, texts: string[]) {
  return texts.some((text) => entityMatchesText(entity, text));
}

function entityMatchesOpenThread(entity: WorldEntity, openThreads: string[]) {
  return openThreads.some((thread) => {
    if (entityMatchesText(entity, thread)) {
      return true;
    }

    const normalizedThread = normalizeKey(thread);

    return entity.facts.some((fact) => {
      const normalizedFact = normalizeKey(fact.text);

      return (
        normalizedFact.includes(normalizedThread) ||
        normalizedThread.includes(normalizedFact)
      );
    });
  });
}

function toPromptMemoryEntity(entity: WorldEntity): StoryPromptMemoryEntity {
  return {
    id: entity.id,
    type: entity.type,
    name: entity.name,
    aliases: entity.aliases,
    shortDescription: entity.shortDescription,
    facts: entity.facts.slice(-5).map((fact) => ({
      text: fact.text,
      kind: fact.kind,
      confidence: fact.confidence,
    })),
    ...(typeof entity.lastSeenTurnIndex === "number"
      ? { lastSeenTurnIndex: entity.lastSeenTurnIndex }
      : {}),
    openThreads: entity.openThreads,
  };
}

function findCurrentLocationEntity(input: {
  session: StorySession;
  entities: WorldEntity[];
}) {
  if (input.session.currentLocationId) {
    const byId = input.entities.find(
      (entity) => entity.id === input.session.currentLocationId
    );

    if (byId) {
      return byId;
    }
  }

  if (input.session.currentLocationName) {
    const locationName = normalizeKey(input.session.currentLocationName);

    return (
      input.entities.find((entity) => {
        return (
          entity.type === "place" && getEntityKeys(entity).has(locationName)
        );
      }) ?? null
    );
  }

  return null;
}

export function getStorySessions(): StorySession[] {
  return safeReadJsonArray(STORY_SESSIONS_KEY)
    .map(normalizeStorySession)
    .filter((session): session is StorySession => Boolean(session));
}

export function createStorySession(input: {
  premise: string;
  genre: StoryGenre;
}): StorySession {
  const now = Date.now();

  const session: StorySession = {
    id: createId("story"),
    title: normalizeTitle(input.premise),
    premise: input.premise.trim(),
    genre: input.genre,
    createdAt: now,
    updatedAt: now,

    playerStatus: {
      summary: "Ready to begin.",
      inventory: [],
      conditions: [],
    },
    openThreads: [],
    world: {
      entityIds: [],
      openThreadIds: [],
    },
  };

  const existing = getStorySessions();

  saveStorySessions([session, ...existing]);

  return session;
}

export function getStorySession(sessionId: string) {
  return getStorySessions().find((session) => session.id === sessionId) ?? null;
}

export function deleteStorySession(sessionId: string) {
  const id = cleanString(sessionId, 200);

  if (!id) {
    return;
  }

  const sessions = getStorySessions().filter((session) => session.id !== id);
  saveStorySessions(sessions);

  const turns = getStoredStoryTurns().filter((turn) => turn.sessionId !== id);
  saveStoryTurns(turns);

  const entities = getStoredWorldEntities().filter(
    (entity) => entity.sessionId !== id
  );
  saveWorldEntities(entities);

  const chunkSummaries = getStoredChunkSummaries().filter(
    (summary) => summary.sessionId !== id
  );
  saveChunkSummaries(chunkSummaries);

  const campaignSummaries = getStoredCampaignSummaries().filter(
    (summary) => summary.sessionId !== id
  );
  saveCampaignSummaries(campaignSummaries);
}

export function getStoryTurns(sessionId: string) {
  return getStoredStoryTurns()
    .filter((turn) => turn.sessionId === sessionId)
    .sort((a, b) => a.index - b.index || a.createdAt - b.createdAt);
}

export function saveStoryTurn(turn: StoryTurn) {
  const existing = getStoredStoryTurns();

  const withoutDuplicate = existing.filter((item) => item.id !== turn.id);
  const next = [...withoutDuplicate, turn];

  saveStoryTurns(next);

  return getStoryTurns(turn.sessionId);
}

export function getWorldEntities(sessionId: string) {
  return getStoredWorldEntities()
    .filter((entity) => entity.sessionId === sessionId)
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

export function getStoryChunkSummaries(sessionId: string) {
  return getStoredChunkSummaries()
    .filter((summary) => summary.sessionId === sessionId)
    .sort((a, b) => a.turnStartIndex - b.turnStartIndex);
}

export function saveStoryChunkSummary(summary: StoryChunkSummary) {
  const existing = getStoredChunkSummaries();

  const withoutDuplicate = existing.filter((item) => {
    return !(
      item.sessionId === summary.sessionId &&
      item.turnStartIndex === summary.turnStartIndex &&
      item.turnEndIndex === summary.turnEndIndex
    );
  });

  const next = [...withoutDuplicate, summary];

  saveChunkSummaries(next);

  return getStoryChunkSummaries(summary.sessionId);
}

export function getStoryCampaignSummary(sessionId: string) {
  return (
    getStoredCampaignSummaries().find(
      (summary) => summary.sessionId === sessionId
    ) ?? null
  );
}

export function saveStoryCampaignSummary(summary: StoryCampaignSummary) {
  const existing = getStoredCampaignSummaries();

  const next = [
    ...existing.filter((item) => item.sessionId !== summary.sessionId),
    summary,
  ];

  saveCampaignSummaries(next);

  return getStoryCampaignSummary(summary.sessionId);
}

export function applyStatePatchToStorySession(input: {
  sessionId: string;
  statePatch: StoryStatePatch;
}): StorySession | null {
  const sessions = getStorySessions();
  const sessionIndex = sessions.findIndex(
    (session) => session.id === input.sessionId
  );

  if (sessionIndex < 0) {
    return null;
  }

  const session = sessions[sessionIndex];
  const patch = input.statePatch;

  const inventoryAfterRemoval = removeStrings(
    session.playerStatus.inventory,
    patch.inventoryRemove
  );

  const inventory = addUniqueStrings(inventoryAfterRemoval, patch.inventoryAdd);

  const conditionsAfterRemoval = removeStrings(
    session.playerStatus.conditions,
    patch.playerConditionsRemove
  );

  const conditions = addUniqueStrings(
    conditionsAfterRemoval,
    patch.playerConditionsAdd
  );

  const openThreadsAfterResolve = removeStrings(
    session.openThreads,
    patch.openThreadsResolve
  );

  const openThreads = addUniqueStrings(
    openThreadsAfterResolve,
    patch.openThreadsAdd
  );

  const playerStatusSummary = cleanString(patch.playerStatusSummary, 420);
  const currentLocationName = cleanString(patch.currentLocationName, 160);

  const updatedSession: StorySession = {
    ...session,
    updatedAt: Date.now(),

    ...(currentLocationName ? { currentLocationName } : {}),

    playerStatus: {
      summary: playerStatusSummary || session.playerStatus.summary,
      inventory,
      conditions,
    },

    openThreads,
  };

  const nextSessions = [...sessions];
  nextSessions[sessionIndex] = updatedSession;

  saveStorySessions(nextSessions);

  return updatedSession;
}

function normalizeMemoryUpdateEntityMention(
  value: unknown
): StoryMemoryUpdateEntityMention | null {
  if (!isRecord(value)) {
    return null;
  }

  const name = cleanString(value.name, 160);

  if (!name) {
    return null;
  }

  const description = cleanString(value.description, 500);
  const aliases = cleanStringList(value.aliases, 20, 160);

  return {
    name,
    type: normalizeEntityType(value.type),
    ...(description ? { description } : {}),
    ...(aliases.length > 0 ? { aliases } : {}),
  };
}

function normalizeMemoryUpdateFactUpdate(
  value: unknown
): StoryMemoryUpdateFactUpdate | null {
  if (!isRecord(value)) {
    return null;
  }

  const entityName = cleanString(value.entityName, 160);
  const fact = cleanString(value.fact, 500);

  if (!entityName || !fact) {
    return null;
  }

  return {
    entityName,
    fact,
    kind: normalizeFactKind(value.kind),
    ...(typeof value.confidence === "number"
      ? { confidence: normalizeConfidence(value.confidence) }
      : {}),
  };
}

function normalizeStoryMemoryUpdateForStorage(
  value: unknown
): StoryMemoryUpdate {
  if (!isRecord(value)) {
    return {
      inventoryAdd: [],
      inventoryRemove: [],
      playerConditionsAdd: [],
      playerConditionsRemove: [],
      mentionedEntities: [],
      entityFactUpdates: [],
      openThreadsAdd: [],
      openThreadsResolve: [],
    };
  }

  const currentLocationName = cleanString(value.currentLocationName, 160);
  const playerStatusSummary = cleanString(value.playerStatusSummary, 420);

  const mentionedEntities = Array.isArray(value.mentionedEntities)
    ? value.mentionedEntities
        .map(normalizeMemoryUpdateEntityMention)
        .filter(
          (item): item is StoryMemoryUpdateEntityMention => Boolean(item)
        )
    : [];

  const entityFactUpdates = Array.isArray(value.entityFactUpdates)
    ? value.entityFactUpdates
        .map(normalizeMemoryUpdateFactUpdate)
        .filter((item): item is StoryMemoryUpdateFactUpdate => Boolean(item))
    : [];

  return {
    ...(currentLocationName ? { currentLocationName } : {}),
    ...(playerStatusSummary ? { playerStatusSummary } : {}),

    inventoryAdd: cleanStringList(value.inventoryAdd),
    inventoryRemove: cleanStringList(value.inventoryRemove),

    playerConditionsAdd: cleanStringList(value.playerConditionsAdd),
    playerConditionsRemove: cleanStringList(value.playerConditionsRemove),

    mentionedEntities,
    entityFactUpdates,

    openThreadsAdd: cleanStringList(value.openThreadsAdd, 40, 360),
    openThreadsResolve: cleanStringList(value.openThreadsResolve, 40, 360),
  };
}

function buildEntityMentionsFromMemoryUpdate(
  memoryUpdate: StoryMemoryUpdate
): StoryMemoryUpdateEntityMention[] {
  const mentions = [...memoryUpdate.mentionedEntities];

  const currentLocationName = cleanString(memoryUpdate.currentLocationName, 160);

  if (currentLocationName) {
    const alreadyMentioned = mentions.some((mention) => {
      return normalizeKey(mention.name) === normalizeKey(currentLocationName);
    });

    if (!alreadyMentioned) {
      mentions.unshift({
        name: currentLocationName,
        type: "place",
        description: "Current location.",
      });
    }
  }

  return mentions;
}

function applyStoryMemoryUpdateToSession(input: {
  sessionId: string;
  memoryUpdate: StoryMemoryUpdate;
}): StorySession | null {
  const sessions = getStorySessions();
  const sessionIndex = sessions.findIndex(
    (session) => session.id === input.sessionId
  );

  if (sessionIndex < 0) {
    return null;
  }

  const session = sessions[sessionIndex];
  const memoryUpdate = input.memoryUpdate;

  const inventoryAfterRemoval = removeStrings(
    session.playerStatus.inventory,
    memoryUpdate.inventoryRemove
  );

  const inventory = addUniqueStrings(
    inventoryAfterRemoval,
    memoryUpdate.inventoryAdd
  );

  const conditionsAfterRemoval = removeStrings(
    session.playerStatus.conditions,
    memoryUpdate.playerConditionsRemove
  );

  const conditions = addUniqueStrings(
    conditionsAfterRemoval,
    memoryUpdate.playerConditionsAdd
  );

  const openThreadsAfterResolve = removeStrings(
    session.openThreads,
    memoryUpdate.openThreadsResolve
  );

  const openThreads = addUniqueStrings(
    openThreadsAfterResolve,
    memoryUpdate.openThreadsAdd
  );

  const playerStatusSummary = cleanString(
    memoryUpdate.playerStatusSummary,
    420
  );

  const currentLocationName = cleanString(
    memoryUpdate.currentLocationName,
    160
  );

  const updatedSession: StorySession = {
    ...session,
    updatedAt: Date.now(),

    ...(currentLocationName ? { currentLocationName } : {}),

    playerStatus: {
      summary: playerStatusSummary || session.playerStatus.summary,
      inventory,
      conditions,
    },

    openThreads,
  };

  const nextSessions = [...sessions];
  nextSessions[sessionIndex] = updatedSession;

  saveStorySessions(nextSessions);

  return updatedSession;
}

export function applyStoryMemoryUpdate(input: {
  sessionId: string;
  memoryUpdate: StoryMemoryUpdate | unknown;
  sourceId?: string;
  lastSeenTurnIndex?: number;
}): {
  session: StorySession | null;
  entities: WorldEntity[];
} {
  const sessionId = cleanString(input.sessionId, 200);

  if (!sessionId) {
    return {
      session: null,
      entities: [],
    };
  }

  const memoryUpdate = normalizeStoryMemoryUpdateForStorage(
    input.memoryUpdate
  );

  const sourceId = cleanString(input.sourceId, 240) || createId("memory_source");

  const lastSeenTurnIndex =
    typeof input.lastSeenTurnIndex === "number" &&
    Number.isFinite(input.lastSeenTurnIndex)
      ? input.lastSeenTurnIndex
      : undefined;

  applyStoryMemoryUpdateToSession({
    sessionId,
    memoryUpdate,
  });

  let allEntities = getStoredWorldEntities();
  const now = Date.now();

  const mentions = buildEntityMentionsFromMemoryUpdate(memoryUpdate);

  for (const mention of mentions) {
    const name = cleanString(mention.name, 160);

    if (!name) {
      continue;
    }

    const aliases = cleanStringList(mention.aliases, 20, 160);
    const shortDescription = cleanString(mention.description, 500);
    const entityType = normalizeEntityType(mention.type);

    const existingIndex = findEntityIndexByNameOrAlias({
      entities: allEntities,
      sessionId,
      name,
      aliases,
    });

    if (existingIndex >= 0) {
      const existing = allEntities[existingIndex];

      const aliasCandidates = [name, ...aliases].filter((alias) => {
        return normalizeKey(alias) !== normalizeKey(existing.name);
      });

      let updated: WorldEntity = {
        ...existing,
        aliases: addUniqueStrings(existing.aliases, aliasCandidates),
        shortDescription: existing.shortDescription || shortDescription,
        ...(typeof lastSeenTurnIndex === "number"
          ? { lastSeenTurnIndex }
          : {}),
        updatedAt: now,
      };

      if (shortDescription) {
        updated = addOrUpdateFact({
          entity: updated,
          text: shortDescription,
          kind: "observed",
          confidence: 0.75,
          sourceTurnId: sourceId,
        });
      }

      allEntities[existingIndex] = updated;
      continue;
    }

    let entity: WorldEntity = {
      id: createId("entity"),
      sessionId,
      type: entityType,
      name,
      aliases: aliases.filter((alias) => {
        return normalizeKey(alias) !== normalizeKey(name);
      }),
      shortDescription,
      facts: [],
      relationships: [],
      ...(typeof lastSeenTurnIndex === "number" ? { lastSeenTurnIndex } : {}),
      openThreads: [],
      createdAt: now,
      updatedAt: now,
    };

    if (shortDescription) {
      entity = addOrUpdateFact({
        entity,
        text: shortDescription,
        kind: "observed",
        confidence: 0.75,
        sourceTurnId: sourceId,
      });
    }

    allEntities.push(entity);
  }

  for (const factUpdate of memoryUpdate.entityFactUpdates) {
    const entityName = cleanString(factUpdate.entityName, 160);
    const fact = cleanString(factUpdate.fact, 500);

    if (!entityName || !fact) {
      continue;
    }

    const existingIndex = findEntityIndexByNameOrAlias({
      entities: allEntities,
      sessionId,
      name: entityName,
    });

    if (existingIndex >= 0) {
      const existing = allEntities[existingIndex];

      allEntities[existingIndex] = addOrUpdateFact({
        entity: {
          ...existing,
          ...(typeof lastSeenTurnIndex === "number"
            ? { lastSeenTurnIndex }
            : {}),
        },
        text: fact,
        kind: normalizeFactKind(factUpdate.kind),
        confidence: factUpdate.confidence,
        sourceTurnId: sourceId,
      });

      continue;
    }

    let entity: WorldEntity = {
      id: createId("entity"),
      sessionId,
      type: "event",
      name: entityName,
      aliases: [],
      shortDescription: "",
      facts: [],
      relationships: [],
      ...(typeof lastSeenTurnIndex === "number" ? { lastSeenTurnIndex } : {}),
      openThreads: [],
      createdAt: now,
      updatedAt: now,
    };

    entity = addOrUpdateFact({
      entity,
      text: fact,
      kind: normalizeFactKind(factUpdate.kind),
      confidence: factUpdate.confidence,
      sourceTurnId: sourceId,
    });

    allEntities.push(entity);
  }

  allEntities = mergeDuplicateEntitiesForSession({
    entities: allEntities,
    sessionId,
  });

  saveWorldEntities(allEntities);

  const session = syncSessionEntities({
    sessionId,
    entities: allEntities,
  });

  return {
    session,
    entities: getWorldEntities(sessionId),
  };
}

export function applyEntityMemoryFromStatePatch(input: {
  sessionId: string;
  statePatch: StoryStatePatch;
  turnId: string;
  turnIndex: number;
}): {
  session: StorySession | null;
  entities: WorldEntity[];
} {
  let allEntities = getStoredWorldEntities();
  const now = Date.now();

  const mentions = buildEntityMentionsFromPatch(input.statePatch);

  for (const mention of mentions) {
    const name = cleanString(mention.name, 160);

    if (!name) {
      continue;
    }

    const aliases = cleanStringList(mention.aliases, 20, 160);
    const shortDescription = cleanString(mention.description, 500);
    const entityType = normalizeEntityType(mention.type);

    const existingIndex = findEntityIndexByNameOrAlias({
      entities: allEntities,
      sessionId: input.sessionId,
      name,
      aliases,
    });

    if (existingIndex >= 0) {
      const existing = allEntities[existingIndex];

      const aliasCandidates = [name, ...aliases].filter(
        (alias) => normalizeKey(alias) !== normalizeKey(existing.name)
      );

      let updated: WorldEntity = {
        ...existing,
        aliases: addUniqueStrings(existing.aliases, aliasCandidates),
        shortDescription: existing.shortDescription || shortDescription,
        lastSeenTurnIndex: input.turnIndex,
        updatedAt: now,
      };

      if (shortDescription) {
        updated = addOrUpdateFact({
          entity: updated,
          text: shortDescription,
          kind: "observed",
          confidence: 0.75,
          sourceTurnId: input.turnId,
        });
      }

      allEntities[existingIndex] = updated;
      continue;
    }

    let entity: WorldEntity = {
      id: createId("entity"),
      sessionId: input.sessionId,
      type: entityType,
      name,
      aliases: aliases.filter(
        (alias) => normalizeKey(alias) !== normalizeKey(name)
      ),
      shortDescription,
      facts: [],
      relationships: [],
      lastSeenTurnIndex: input.turnIndex,
      openThreads: [],
      createdAt: now,
      updatedAt: now,
    };

    if (shortDescription) {
      entity = addOrUpdateFact({
        entity,
        text: shortDescription,
        kind: "observed",
        confidence: 0.75,
        sourceTurnId: input.turnId,
      });
    }

    allEntities.push(entity);
  }

  for (const factUpdate of input.statePatch.entityFactUpdates ?? []) {
    const entityName = cleanString(factUpdate.entityName, 160);
    const fact = cleanString(factUpdate.fact, 500);

    if (!entityName || !fact) {
      continue;
    }

    const existingIndex = findEntityIndexByNameOrAlias({
      entities: allEntities,
      sessionId: input.sessionId,
      name: entityName,
    });

    if (existingIndex >= 0) {
      const existing = allEntities[existingIndex];

      allEntities[existingIndex] = addOrUpdateFact({
        entity: {
          ...existing,
          lastSeenTurnIndex: input.turnIndex,
        },
        text: fact,
        kind: normalizeFactKind(factUpdate.kind),
        confidence: factUpdate.confidence,
        sourceTurnId: input.turnId,
      });

      continue;
    }

    let entity: WorldEntity = {
      id: createId("entity"),
      sessionId: input.sessionId,
      type: "event",
      name: entityName,
      aliases: [],
      shortDescription: "",
      facts: [],
      relationships: [],
      lastSeenTurnIndex: input.turnIndex,
      openThreads: [],
      createdAt: now,
      updatedAt: now,
    };

    entity = addOrUpdateFact({
      entity,
      text: fact,
      kind: normalizeFactKind(factUpdate.kind),
      confidence: factUpdate.confidence,
      sourceTurnId: input.turnId,
    });

    allEntities.push(entity);
  }

  allEntities = mergeDuplicateEntitiesForSession({
    entities: allEntities,
    sessionId: input.sessionId,
  });

  saveWorldEntities(allEntities);

  const session = syncSessionEntities({
    sessionId: input.sessionId,
    entities: allEntities,
  });

  return {
    session,
    entities: getWorldEntities(input.sessionId),
  };
}

export function selectRelevantMemoriesForTurn(input: {
  session: StorySession;
  entities: WorldEntity[];
  playerText: string;
  recentTurns: StoryRecentTurn[];
  maxEntities?: number;
}): StoryMemoryContext {
  const maxEntities = input.maxEntities ?? 8;

  const currentLocationEntity = findCurrentLocationEntity({
    session: input.session,
    entities: input.entities,
  });

  const recentTurnTexts = input.recentTurns.flatMap((turn) => [
    turn.playerText,
    turn.narratorText,
  ]);

  const scoredEntities = input.entities
    .map((entity) => {
      let score = 0;
      const notes: string[] = [];

      if (currentLocationEntity?.id === entity.id) {
        score += 100;
        notes.push("current location");
      }

      if (entityMatchesText(entity, input.playerText)) {
        score += 80;
        notes.push("matched player input");
      }

      if (entityMatchesAnyText(entity, recentTurnTexts)) {
        score += 45;
        notes.push("mentioned in recent turns");
      }

      if (entityMatchesOpenThread(entity, input.session.openThreads)) {
        score += 40;
        notes.push("matched open thread");
      }

      if (entity.type === "quest" && entity.openThreads.length > 0) {
        score += 35;
        notes.push("active quest entity");
      }

      if (entity.openThreads.length > 0) {
        score += 25;
        notes.push("entity has open threads");
      }

      return {
        entity,
        score,
        notes,
      };
    })
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score);

  const selectedEntities: WorldEntity[] = [];

  for (const item of scoredEntities) {
    if (selectedEntities.some((entity) => entity.id === item.entity.id)) {
      continue;
    }

    selectedEntities.push(item.entity);

    if (selectedEntities.length >= maxEntities) {
      break;
    }
  }

  const retrievalNotes = scoredEntities.slice(0, maxEntities).flatMap((item) => {
    if (item.notes.length === 0) {
      return [];
    }

    return `${item.entity.name}: ${item.notes.join(", ")}`;
  });

  return {
    ...(currentLocationEntity
      ? { currentLocationEntity: toPromptMemoryEntity(currentLocationEntity) }
      : {}),
    relevantEntities: selectedEntities.map(toPromptMemoryEntity),
    openThreads: input.session.openThreads,
    retrievalNotes,
  };
}