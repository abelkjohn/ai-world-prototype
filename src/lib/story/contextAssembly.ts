"use client";

import type {
  StoryCampaignSummary,
  StoryChunkSummary,
  StoryMemoryContext,
  StoryPromptCampaignSummary,
  StoryPromptChunkSummary,
  StoryPromptMemoryEntity,
  StoryPromptPlayerState,
  StoryRecentTurn,
  StorySession,
  WorldEntity,
} from "@/lib/story/types";

function normalizeKey(value: string) {
  return value.trim().replace(/\s+/g, " ").toLowerCase();
}

function entityKeys(entity: Pick<WorldEntity, "name" | "aliases">) {
  return [entity.name, ...entity.aliases]
    .map(normalizeKey)
    .filter((key) => key.length >= 3);
}

function entityMatchesText(entity: WorldEntity, text: string) {
  const normalizedText = normalizeKey(text);

  if (!normalizedText) {
    return false;
  }

  return entityKeys(entity).some((key) => normalizedText.includes(key));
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

  if (!input.session.currentLocationName) {
    return null;
  }

  const locationName = normalizeKey(input.session.currentLocationName);

  return (
    input.entities.find((entity) => {
      return (
        entity.type === "place" &&
        [entity.name, ...entity.aliases]
          .map(normalizeKey)
          .some((key) => key === locationName)
      );
    }) ?? null
  );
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

function toPromptCampaignSummary(
  campaignSummary?: StoryCampaignSummary | null
): StoryPromptCampaignSummary | undefined {
  if (!campaignSummary) {
    return undefined;
  }

  return {
    summary: campaignSummary.summary,
    majorEvents: campaignSummary.majorEvents.slice(-20),
    unresolvedThreads: campaignSummary.unresolvedThreads.slice(-20),
    lastCoveredTurnIndex: campaignSummary.lastCoveredTurnIndex,
  };
}

function toPromptChunkSummaries(input: {
  chunkSummaries?: StoryChunkSummary[];
  maxChunkSummaries: number;
}): StoryPromptChunkSummary[] {
  if (!input.chunkSummaries || input.chunkSummaries.length === 0) {
    return [];
  }

  return [...input.chunkSummaries]
    .filter((summary) => summary.summary.trim())
    .sort((a, b) => b.turnEndIndex - a.turnEndIndex)
    .slice(0, input.maxChunkSummaries)
    .reverse()
    .map((summary) => ({
      turnStartIndex: summary.turnStartIndex,
      turnEndIndex: summary.turnEndIndex,
      summary: summary.summary,
      keyEvents: summary.keyEvents.slice(-8),
      importantEntities: summary.importantEntities.slice(-12),
      unresolvedThreads: summary.unresolvedThreads.slice(-8),
    }));
}

function toPromptPlayerState(session: StorySession): StoryPromptPlayerState {
  return {
    summary: session.playerStatus.summary,
    inventory: session.playerStatus.inventory,
    conditions: session.playerStatus.conditions,
    ...(session.currentLocationName
      ? { currentLocationName: session.currentLocationName }
      : {}),
    openThreads: session.openThreads,
  };
}

export function assembleStoryTurnContext(input: {
  session: StorySession;
  entities: WorldEntity[];
  campaignSummary?: StoryCampaignSummary | null;
  chunkSummaries?: StoryChunkSummary[];
  playerText: string;
  recentTurns: StoryRecentTurn[];
  maxEntities?: number;
  maxChunkSummaries?: number;
}): StoryMemoryContext {
  const maxEntities = input.maxEntities ?? 8;
  const maxChunkSummaries = input.maxChunkSummaries ?? 3;

  const currentLocationEntity = findCurrentLocationEntity({
    session: input.session,
    entities: input.entities,
  });

  const recentChunkSummaries = toPromptChunkSummaries({
    chunkSummaries: input.chunkSummaries,
    maxChunkSummaries,
  });

  const recentTurnTexts = input.recentTurns.flatMap((turn) => [
    turn.playerText,
    turn.narratorText,
  ]);

  const campaignTexts = input.campaignSummary
    ? [
        input.campaignSummary.summary,
        ...input.campaignSummary.majorEvents,
        ...input.campaignSummary.unresolvedThreads,
      ]
    : [];

  const chunkSummaryTexts = recentChunkSummaries.flatMap((summary) => [
    summary.summary,
    ...summary.keyEvents,
    ...summary.importantEntities,
    ...summary.unresolvedThreads,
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
        score += 85;
        notes.push("matched player action");
      }

      if (entityMatchesAnyText(entity, recentTurnTexts)) {
        score += 50;
        notes.push("mentioned in recent raw turns");
      }

      if (entityMatchesOpenThread(entity, input.session.openThreads)) {
        score += 45;
        notes.push("matched active session thread");
      }

      if (entityMatchesAnyText(entity, chunkSummaryTexts)) {
        score += 40;
        notes.push("matched recent story summary");
      }

      if (entityMatchesAnyText(entity, campaignTexts)) {
        score += 30;
        notes.push("matched campaign summary");
      }

      if (entity.type === "quest" && entity.openThreads.length > 0) {
        score += 35;
        notes.push("active quest card");
      }

      if (entity.openThreads.length > 0) {
        score += 25;
        notes.push("entity has open threads");
      }

      if (typeof entity.lastSeenTurnIndex === "number") {
        score += 10;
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
    ...(toPromptCampaignSummary(input.campaignSummary)
      ? { campaignSummary: toPromptCampaignSummary(input.campaignSummary) }
      : {}),
    ...(recentChunkSummaries.length > 0 ? { recentChunkSummaries } : {}),
    playerState: toPromptPlayerState(input.session),
    ...(currentLocationEntity
      ? { currentLocationEntity: toPromptMemoryEntity(currentLocationEntity) }
      : {}),
    relevantEntities: selectedEntities.map(toPromptMemoryEntity),
    openThreads: input.session.openThreads,
    retrievalNotes,
  };
}