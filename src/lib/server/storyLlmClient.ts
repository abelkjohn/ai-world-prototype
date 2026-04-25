import "server-only";

import type {
  StoryCampaignSummary,
  StoryChunkSummary,
  StoryMemoryUpdate,
  StoryStatePatch,
  WorldEntityType,
  WorldFactKind,
} from "@/lib/story/types";

type StoryLlmProvider = "deepinfra" | "openai";

type StoryChatMessage = {
  role: "system" | "user" | "assistant";
  content: string;
};

type StoryProviderConfig = {
  provider: StoryLlmProvider;
  model: string;
  apiKey: string;
  url: string;
};

type OpenAiCompatibleStreamChunk = {
  choices?: {
    delta?: {
      content?: string;
    };
  }[];
};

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

function getStoryProviderConfig(): StoryProviderConfig {
  const provider =
    process.env.STORY_LLM_PROVIDER ||
    process.env.LLM_PROVIDER ||
    (process.env.DEEPINFRA_API_KEY ? "deepinfra" : "openai");

  if (provider === "deepinfra") {
    const apiKey = process.env.DEEPINFRA_API_KEY;

    if (!apiKey) {
      throw new Error("Missing DEEPINFRA_API_KEY.");
    }

    return {
      provider: "deepinfra",
      model:
        process.env.STORY_LLM_MODEL ||
        process.env.LLM_MODEL ||
        "meta-llama/Meta-Llama-3.1-8B-Instruct",
      apiKey,
      url: "https://api.deepinfra.com/v1/openai/chat/completions",
    };
  }

  const apiKey = process.env.OPENAI_API_KEY;

  if (!apiKey) {
    throw new Error("Missing OPENAI_API_KEY.");
  }

  return {
    provider: "openai",
    model:
      process.env.STORY_LLM_MODEL ||
      process.env.OPENAI_MODEL ||
      process.env.LLM_MODEL ||
      "gpt-4o-mini",
    apiKey,
    url: "https://api.openai.com/v1/chat/completions",
  };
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

function cleanEntityType(value: unknown): WorldEntityType {
  if (typeof value === "string" && VALID_ENTITY_TYPES.has(value as WorldEntityType)) {
    return value as WorldEntityType;
  }

  return "event";
}

function cleanFactKind(value: unknown): WorldFactKind {
  if (typeof value === "string" && VALID_FACT_KINDS.has(value as WorldFactKind)) {
    return value as WorldFactKind;
  }

  return "observed";
}

function cleanNumber(value: unknown, fallback = 0) {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }

  return fallback;
}

function cleanConfidence(value: unknown) {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return undefined;
  }

  return Math.max(0, Math.min(1, value));
}

function extractJsonObjectFromText(text: string) {
  const trimmed = text.trim();

  const withoutFence = trimmed
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/```$/i, "")
    .trim();

  try {
    return JSON.parse(withoutFence);
  } catch {
    const firstBrace = withoutFence.indexOf("{");
    const lastBrace = withoutFence.lastIndexOf("}");

    if (firstBrace < 0 || lastBrace <= firstBrace) {
      throw new Error("No JSON object found in model response.");
    }

    return JSON.parse(withoutFence.slice(firstBrace, lastBrace + 1));
  }
}

async function createChatCompletionText(input: {
  messages: StoryChatMessage[];
  temperature?: number;
}): Promise<{
  text: string;
  provider: StoryLlmProvider;
  model: string;
}> {
  const config = getStoryProviderConfig();

  const response = await fetch(config.url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${config.apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: config.model,
      temperature: input.temperature ?? 0.4,
      messages: input.messages,
    }),
  });

  const json = await response.json().catch(() => null);

  if (!response.ok) {
    throw new Error(
      json?.error?.message ||
        `Story model request failed with status ${response.status}.`
    );
  }

  return {
    text: cleanString(json?.choices?.[0]?.message?.content, 30_000),
    provider: config.provider,
    model: config.model,
  };
}

function parseSseContentDelta(line: string) {
  const trimmed = line.trim();

  if (!trimmed.startsWith("data:")) {
    return "";
  }

  const payload = trimmed.slice("data:".length).trim();

  if (!payload || payload === "[DONE]") {
    return "";
  }

  try {
    const parsed = JSON.parse(payload) as OpenAiCompatibleStreamChunk;

    return parsed.choices?.[0]?.delta?.content ?? "";
  } catch {
    return "";
  }
}

function createTextStreamFromOpenAiCompatibleResponse(responseBody: ReadableStream<Uint8Array>) {
  return new ReadableStream<Uint8Array>({
    async start(controller) {
      const reader = responseBody.getReader();
      const decoder = new TextDecoder();
      const encoder = new TextEncoder();

      let buffer = "";

      try {
        while (true) {
          const { done, value } = await reader.read();

          if (done) {
            break;
          }

          buffer += decoder.decode(value, { stream: true });

          const lines = buffer.split("\n");
          buffer = lines.pop() ?? "";

          for (const line of lines) {
            const delta = parseSseContentDelta(line);

            if (delta) {
              controller.enqueue(encoder.encode(delta));
            }
          }
        }

        const trailing = buffer.trim();

        if (trailing) {
          const delta = parseSseContentDelta(trailing);

          if (delta) {
            controller.enqueue(encoder.encode(delta));
          }
        }

        controller.close();
      } catch (error) {
        controller.error(error);
      } finally {
        reader.releaseLock();
      }
    },
  });
}

export async function createStoryNarrationTextStream(input: {
  messages: StoryChatMessage[];
}): Promise<{
  stream: ReadableStream<Uint8Array>;
  provider: StoryLlmProvider;
  model: string;
}> {
  const config = getStoryProviderConfig();

  const response = await fetch(config.url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${config.apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: config.model,
      temperature: 0.75,
      stream: true,
      messages: input.messages,
    }),
  });

  if (!response.ok) {
    const json = await response.json().catch(() => null);

    throw new Error(
      json?.error?.message ||
        `Story stream request failed with status ${response.status}.`
    );
  }

  if (!response.body) {
    throw new Error("Story stream response did not include a body.");
  }

  return {
    stream: createTextStreamFromOpenAiCompatibleResponse(response.body),
    provider: config.provider,
    model: config.model,
  };
}

function createEmptyStatePatch(): StoryStatePatch {
  return {
    inventoryAdd: [],
    inventoryRemove: [],
    playerConditionsAdd: [],
    playerConditionsRemove: [],
    openThreadsAdd: [],
    openThreadsResolve: [],
  };
}

function normalizeStoryStatePatch(value: unknown): StoryStatePatch {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return createEmptyStatePatch();
  }

  const raw = value as Partial<StoryStatePatch>;

  const currentLocationName = cleanString(raw.currentLocationName, 160);
  const playerStatusSummary = cleanString(raw.playerStatusSummary, 500);
  const estimatedTimeAdvance = cleanString(raw.estimatedTimeAdvance, 120);

  const mentionedEntities = Array.isArray(raw.mentionedEntities)
    ? raw.mentionedEntities
        .map((entity) => {
          if (!entity || typeof entity !== "object" || Array.isArray(entity)) {
            return null;
          }

          const rawEntity = entity as NonNullable<StoryStatePatch["mentionedEntities"]>[number];
          const name = cleanString(rawEntity.name, 160);

          if (!name) {
            return null;
          }

          const description = cleanString(rawEntity.description, 500);
          const aliases = cleanStringList(rawEntity.aliases, 20, 160);

          return {
            name,
            type: cleanEntityType(rawEntity.type),
            ...(description ? { description } : {}),
            ...(aliases.length > 0 ? { aliases } : {}),
          };
        })
        .filter(
          (
            entity
          ): entity is NonNullable<StoryStatePatch["mentionedEntities"]>[number] =>
            Boolean(entity)
        )
    : [];

  const entityFactUpdates = Array.isArray(raw.entityFactUpdates)
    ? raw.entityFactUpdates
        .map((factUpdate) => {
          if (
            !factUpdate ||
            typeof factUpdate !== "object" ||
            Array.isArray(factUpdate)
          ) {
            return null;
          }

          const rawFactUpdate =
            factUpdate as NonNullable<StoryStatePatch["entityFactUpdates"]>[number];

          const entityName = cleanString(rawFactUpdate.entityName, 160);
          const fact = cleanString(rawFactUpdate.fact, 500);

          if (!entityName || !fact) {
            return null;
          }

          const confidence = cleanConfidence(rawFactUpdate.confidence);

          return {
            entityName,
            fact,
            kind: cleanFactKind(rawFactUpdate.kind),
            ...(typeof confidence === "number" ? { confidence } : {}),
          };
        })
        .filter(
          (
            factUpdate
          ): factUpdate is NonNullable<StoryStatePatch["entityFactUpdates"]>[number] =>
            Boolean(factUpdate)
        )
    : [];

  return {
    ...(currentLocationName ? { currentLocationName } : {}),
    ...(playerStatusSummary ? { playerStatusSummary } : {}),

    inventoryAdd: cleanStringList(raw.inventoryAdd, 40, 240),
    inventoryRemove: cleanStringList(raw.inventoryRemove, 40, 240),

    playerConditionsAdd: cleanStringList(raw.playerConditionsAdd, 40, 240),
    playerConditionsRemove: cleanStringList(raw.playerConditionsRemove, 40, 240),

    ...(mentionedEntities.length > 0 ? { mentionedEntities } : {}),
    ...(entityFactUpdates.length > 0 ? { entityFactUpdates } : {}),

    openThreadsAdd: cleanStringList(raw.openThreadsAdd, 40, 360),
    openThreadsResolve: cleanStringList(raw.openThreadsResolve, 40, 360),

    ...(estimatedTimeAdvance ? { estimatedTimeAdvance } : {}),
  };
}

export async function createStoryStatePatchFromTurn(input: {
  systemPrompt: string;
  userPrompt: string;
}): Promise<{
  narration: string;
  statePatch: StoryStatePatch;
  rawText: string;
  provider: StoryLlmProvider;
  model: string;
  parseError?: string;
}> {
  const result = await createChatCompletionText({
    messages: [
      {
        role: "system",
        content: input.systemPrompt,
      },
      {
        role: "user",
        content: input.userPrompt,
      },
    ],
    temperature: 0.2,
  });

  if (!result.text) {
    return {
      narration: "",
      statePatch: createEmptyStatePatch(),
      rawText: "",
      provider: result.provider,
      model: result.model,
      parseError: "The model returned an empty state update response.",
    };
  }

  try {
    const parsed = extractJsonObjectFromText(result.text);

    return {
      narration: cleanString(parsed?.narration, 30_000),
      statePatch: normalizeStoryStatePatch(parsed?.statePatch),
      rawText: result.text,
      provider: result.provider,
      model: result.model,
    };
  } catch (error) {
    return {
      narration: "",
      statePatch: createEmptyStatePatch(),
      rawText: result.text,
      provider: result.provider,
      model: result.model,
      parseError:
        error instanceof Error
          ? error.message
          : "Could not parse state update JSON.",
    };
  }
}

function normalizeChunkSummary(input: {
  sessionId: string;
  turnStartIndex: number;
  turnEndIndex: number;
  value: unknown;
}): StoryChunkSummary {
  const now = Date.now();

  if (!input.value || typeof input.value !== "object" || Array.isArray(input.value)) {
    return {
      id: `chunk_${input.sessionId}_${input.turnStartIndex}_${input.turnEndIndex}`,
      sessionId: input.sessionId,
      turnStartIndex: input.turnStartIndex,
      turnEndIndex: input.turnEndIndex,
      summary: "",
      keyEvents: [],
      importantEntities: [],
      unresolvedThreads: [],
      createdAt: now,
    };
  }

  const raw = input.value as Partial<StoryChunkSummary>;

  return {
    id:
      cleanString(raw.id, 200) ||
      `chunk_${input.sessionId}_${input.turnStartIndex}_${input.turnEndIndex}`,
    sessionId: cleanString(raw.sessionId, 200) || input.sessionId,
    turnStartIndex: cleanNumber(raw.turnStartIndex, input.turnStartIndex),
    turnEndIndex: cleanNumber(raw.turnEndIndex, input.turnEndIndex),
    summary: cleanString(raw.summary, 1_500),
    keyEvents: cleanStringList(raw.keyEvents, 20, 300),
    importantEntities: cleanStringList(raw.importantEntities, 30, 180),
    unresolvedThreads: cleanStringList(raw.unresolvedThreads, 30, 300),
    createdAt: cleanNumber(raw.createdAt, now),
  };
}

export async function createStoryChunkSummary(input: {
  systemPrompt: string;
  userPrompt: string;
  sessionId: string;
  turnStartIndex: number;
  turnEndIndex: number;
}): Promise<{
  summary: StoryChunkSummary;
  rawText: string;
  provider: StoryLlmProvider;
  model: string;
  parseError?: string;
}> {
  const result = await createChatCompletionText({
    messages: [
      {
        role: "system",
        content: input.systemPrompt,
      },
      {
        role: "user",
        content: input.userPrompt,
      },
    ],
    temperature: 0.2,
  });

  if (!result.text) {
    return {
      summary: normalizeChunkSummary({
        sessionId: input.sessionId,
        turnStartIndex: input.turnStartIndex,
        turnEndIndex: input.turnEndIndex,
        value: null,
      }),
      rawText: "",
      provider: result.provider,
      model: result.model,
      parseError: "The model returned an empty chunk summary response.",
    };
  }

  try {
    const parsed = extractJsonObjectFromText(result.text);

    return {
      summary: normalizeChunkSummary({
        sessionId: input.sessionId,
        turnStartIndex: input.turnStartIndex,
        turnEndIndex: input.turnEndIndex,
        value: parsed,
      }),
      rawText: result.text,
      provider: result.provider,
      model: result.model,
    };
  } catch (error) {
    return {
      summary: normalizeChunkSummary({
        sessionId: input.sessionId,
        turnStartIndex: input.turnStartIndex,
        turnEndIndex: input.turnEndIndex,
        value: null,
      }),
      rawText: result.text,
      provider: result.provider,
      model: result.model,
      parseError:
        error instanceof Error
          ? error.message
          : "Could not parse chunk summary JSON.",
    };
  }
}

function normalizeCampaignSummary(input: {
  sessionId: string;
  previousSummary?: StoryCampaignSummary | null;
  value: unknown;
}): StoryCampaignSummary {
  const now = Date.now();

  if (!input.value || typeof input.value !== "object" || Array.isArray(input.value)) {
    return {
      sessionId: input.sessionId,
      summary: input.previousSummary?.summary ?? "",
      majorEvents: input.previousSummary?.majorEvents ?? [],
      unresolvedThreads: input.previousSummary?.unresolvedThreads ?? [],
      lastCoveredTurnIndex: input.previousSummary?.lastCoveredTurnIndex ?? 0,
      createdAt: input.previousSummary?.createdAt ?? now,
      updatedAt: now,
    };
  }

  const raw = input.value as Partial<StoryCampaignSummary>;

  return {
    sessionId: cleanString(raw.sessionId, 200) || input.sessionId,
    summary: cleanString(raw.summary, 2_000),
    majorEvents: cleanStringList(raw.majorEvents, 40, 300),
    unresolvedThreads: cleanStringList(raw.unresolvedThreads, 40, 300),
    lastCoveredTurnIndex: cleanNumber(
      raw.lastCoveredTurnIndex,
      input.previousSummary?.lastCoveredTurnIndex ?? 0
    ),
    createdAt: cleanNumber(raw.createdAt, input.previousSummary?.createdAt ?? now),
    updatedAt: cleanNumber(raw.updatedAt, now),
  };
}

export async function createStoryCampaignSummary(input: {
  systemPrompt: string;
  userPrompt: string;
  sessionId: string;
  previousSummary?: StoryCampaignSummary | null;
}): Promise<{
  campaignSummary: StoryCampaignSummary;
  rawText: string;
  provider: StoryLlmProvider;
  model: string;
  parseError?: string;
}> {
  const result = await createChatCompletionText({
    messages: [
      {
        role: "system",
        content: input.systemPrompt,
      },
      {
        role: "user",
        content: input.userPrompt,
      },
    ],
    temperature: 0.2,
  });

  if (!result.text) {
    return {
      campaignSummary: normalizeCampaignSummary({
        sessionId: input.sessionId,
        previousSummary: input.previousSummary,
        value: null,
      }),
      rawText: "",
      provider: result.provider,
      model: result.model,
      parseError: "The model returned an empty campaign summary response.",
    };
  }

  try {
    const parsed = extractJsonObjectFromText(result.text);

    return {
      campaignSummary: normalizeCampaignSummary({
        sessionId: input.sessionId,
        previousSummary: input.previousSummary,
        value: parsed,
      }),
      rawText: result.text,
      provider: result.provider,
      model: result.model,
    };
  } catch (error) {
    return {
      campaignSummary: normalizeCampaignSummary({
        sessionId: input.sessionId,
        previousSummary: input.previousSummary,
        value: null,
      }),
      rawText: result.text,
      provider: result.provider,
      model: result.model,
      parseError:
        error instanceof Error
          ? error.message
          : "Could not parse campaign summary JSON.",
    };
  }
}

function createEmptyMemoryUpdate(): StoryMemoryUpdate {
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

function normalizeStoryMemoryUpdate(value: unknown): StoryMemoryUpdate {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return createEmptyMemoryUpdate();
  }

  const raw = value as Partial<StoryMemoryUpdate>;

  const currentLocationName = cleanString(raw.currentLocationName, 160);
  const playerStatusSummary = cleanString(raw.playerStatusSummary, 500);

  const mentionedEntities = Array.isArray(raw.mentionedEntities)
    ? raw.mentionedEntities
        .map((entity) => {
          if (!entity || typeof entity !== "object" || Array.isArray(entity)) {
            return null;
          }

          const rawEntity =
            entity as Partial<StoryMemoryUpdate["mentionedEntities"][number]>;

          const name = cleanString(rawEntity.name, 160);

          if (!name) {
            return null;
          }

          const description = cleanString(rawEntity.description, 500);
          const aliases = cleanStringList(rawEntity.aliases, 20, 160);

          return {
            name,
            type: cleanEntityType(rawEntity.type),
            ...(description ? { description } : {}),
            ...(aliases.length > 0 ? { aliases } : {}),
          };
        })
        .filter(
          (
            entity
          ): entity is StoryMemoryUpdate["mentionedEntities"][number] =>
            Boolean(entity)
        )
    : [];

  const entityFactUpdates = Array.isArray(raw.entityFactUpdates)
    ? raw.entityFactUpdates
        .map((factUpdate) => {
          if (
            !factUpdate ||
            typeof factUpdate !== "object" ||
            Array.isArray(factUpdate)
          ) {
            return null;
          }

          const rawFactUpdate =
            factUpdate as Partial<
              StoryMemoryUpdate["entityFactUpdates"][number]
            >;

          const entityName = cleanString(rawFactUpdate.entityName, 160);
          const fact = cleanString(rawFactUpdate.fact, 500);

          if (!entityName || !fact) {
            return null;
          }

          const confidence = cleanConfidence(rawFactUpdate.confidence);

          return {
            entityName,
            fact,
            kind: cleanFactKind(rawFactUpdate.kind),
            ...(typeof confidence === "number" ? { confidence } : {}),
          };
        })
        .filter(
          (
            factUpdate
          ): factUpdate is StoryMemoryUpdate["entityFactUpdates"][number] =>
            Boolean(factUpdate)
        )
    : [];

  return {
    ...(currentLocationName ? { currentLocationName } : {}),
    ...(playerStatusSummary ? { playerStatusSummary } : {}),

    inventoryAdd: cleanStringList(raw.inventoryAdd, 40, 240),
    inventoryRemove: cleanStringList(raw.inventoryRemove, 40, 240),

    playerConditionsAdd: cleanStringList(raw.playerConditionsAdd, 40, 240),
    playerConditionsRemove: cleanStringList(raw.playerConditionsRemove, 40, 240),

    mentionedEntities,
    entityFactUpdates,

    openThreadsAdd: cleanStringList(raw.openThreadsAdd, 40, 360),
    openThreadsResolve: cleanStringList(raw.openThreadsResolve, 40, 360),
  };
}

export async function createStoryMemoryUpdateFromChunk(input: {
  systemPrompt: string;
  userPrompt: string;
}): Promise<{
  memoryUpdate: StoryMemoryUpdate;
  rawText: string;
  provider: StoryLlmProvider;
  model: string;
  parseError?: string;
}> {
  const result = await createChatCompletionText({
    messages: [
      {
        role: "system",
        content: input.systemPrompt,
      },
      {
        role: "user",
        content: input.userPrompt,
      },
    ],
    temperature: 0.2,
  });

  if (!result.text) {
    return {
      memoryUpdate: createEmptyMemoryUpdate(),
      rawText: "",
      provider: result.provider,
      model: result.model,
      parseError: "The model returned an empty memory update response.",
    };
  }

  try {
    const parsed = extractJsonObjectFromText(result.text);

    return {
      memoryUpdate: normalizeStoryMemoryUpdate(parsed),
      rawText: result.text,
      provider: result.provider,
      model: result.model,
    };
  } catch (error) {
    return {
      memoryUpdate: createEmptyMemoryUpdate(),
      rawText: result.text,
      provider: result.provider,
      model: result.model,
      parseError:
        error instanceof Error
          ? error.message
          : "Could not parse memory update JSON.",
    };
  }
}