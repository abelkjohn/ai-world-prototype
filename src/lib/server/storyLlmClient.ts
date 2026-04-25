import "server-only";

import type {
  StoryCampaignSummary,
  StoryChunkSummary,
  StoryGenre,
  StoryMemoryContext,
  StoryRecentTurn,
  StoryStatePatch,
  StoryStatePatchEntityMention,
  StoryStatePatchFactUpdate,
  StorySummaryTurn,
  StoryTurnModelOutput,
  WorldEntityType,
  WorldFactKind,
} from "@/lib/story/types";
import {
  buildCampaignSummarySystemPrompt,
  buildCampaignSummaryUserPrompt,
  buildChunkSummarySystemPrompt,
  buildChunkSummaryUserPrompt,
  buildStatePatchExtractionSystemPrompt,
  buildStatePatchExtractionUserPrompt,
} from "@/lib/story/prompts";
import { getStoryLlmConfig, assertStoryLlmConfig } from "./storyLlmConfig";

export type ChatMessage = {
  role: "system" | "user" | "assistant";
  content: string;
};

type ChatCompletionResponse = {
  choices?: {
    message?: {
      content?: string;
    };
  }[];
  error?: {
    message?: string;
    type?: string;
    code?: string;
  };
};

type ChatCompletionStreamChunk = {
  choices?: {
    delta?: {
      content?: string;
    };
    finish_reason?: string | null;
  }[];
  error?: {
    message?: string;
    type?: string;
    code?: string;
  };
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

function getProviderErrorMessage(value: unknown, fallback: string) {
  if (!value || typeof value !== "object") {
    return fallback;
  }

  const error = (value as ChatCompletionResponse).error;

  if (typeof error?.message === "string" && error.message.trim()) {
    return error.message;
  }

  return fallback;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function cleanString(value: unknown, maxLength = 1_000) {
  if (typeof value !== "string") {
    return "";
  }

  return value.trim().replace(/\s+/g, " ").slice(0, maxLength);
}

function cleanStringList(value: unknown, maxItems = 12, maxLength = 240) {
  if (!Array.isArray(value)) {
    return undefined;
  }

  const cleaned = value
    .map((item) => cleanString(item, maxLength))
    .filter(Boolean)
    .slice(0, maxItems);

  return cleaned.length > 0 ? cleaned : undefined;
}

function cleanRequiredStringList(
  value: unknown,
  maxItems = 12,
  maxLength = 240
) {
  return cleanStringList(value, maxItems, maxLength) ?? [];
}

function cleanConfidence(value: unknown) {
  if (typeof value !== "number" || Number.isNaN(value)) {
    return undefined;
  }

  return Math.max(0, Math.min(1, value));
}

function cleanEntityMention(
  value: unknown
): StoryStatePatchEntityMention | null {
  if (!isRecord(value)) {
    return null;
  }

  const name = cleanString(value.name, 160);

  if (!name) {
    return null;
  }

  const rawType = cleanString(value.type, 80);
  const type = VALID_ENTITY_TYPES.has(rawType as WorldEntityType)
    ? (rawType as WorldEntityType)
    : "event";

  const description = cleanString(value.description, 360);
  const aliases = cleanStringList(value.aliases, 8, 120);

  return {
    name,
    type,
    ...(description ? { description } : {}),
    ...(aliases ? { aliases } : {}),
  };
}

function cleanFactUpdate(value: unknown): StoryStatePatchFactUpdate | null {
  if (!isRecord(value)) {
    return null;
  }

  const entityName = cleanString(value.entityName, 160);
  const fact = cleanString(value.fact, 420);

  if (!entityName || !fact) {
    return null;
  }

  const rawKind = cleanString(value.kind, 80);
  const kind = VALID_FACT_KINDS.has(rawKind as WorldFactKind)
    ? (rawKind as WorldFactKind)
    : "observed";

  const confidence = cleanConfidence(value.confidence);

  return {
    entityName,
    fact,
    kind,
    ...(typeof confidence === "number" ? { confidence } : {}),
  };
}

function cleanStatePatch(value: unknown): StoryStatePatch {
  if (!isRecord(value)) {
    return {};
  }

  const currentLocationName = cleanString(value.currentLocationName, 160);
  const playerStatusSummary = cleanString(value.playerStatusSummary, 420);
  const estimatedTimeAdvance = cleanString(value.estimatedTimeAdvance, 120);

  const inventoryAdd = cleanStringList(value.inventoryAdd);
  const inventoryRemove = cleanStringList(value.inventoryRemove);

  const playerConditionsAdd = cleanStringList(value.playerConditionsAdd);
  const playerConditionsRemove = cleanStringList(value.playerConditionsRemove);

  const openThreadsAdd = cleanStringList(value.openThreadsAdd, 12, 360);
  const openThreadsResolve = cleanStringList(value.openThreadsResolve, 12, 360);

  const mentionedEntities = Array.isArray(value.mentionedEntities)
    ? value.mentionedEntities
        .map(cleanEntityMention)
        .filter((item): item is StoryStatePatchEntityMention => Boolean(item))
        .slice(0, 12)
    : undefined;

  const entityFactUpdates = Array.isArray(value.entityFactUpdates)
    ? value.entityFactUpdates
        .map(cleanFactUpdate)
        .filter((item): item is StoryStatePatchFactUpdate => Boolean(item))
        .slice(0, 16)
    : undefined;

  return {
    ...(currentLocationName ? { currentLocationName } : {}),
    ...(playerStatusSummary ? { playerStatusSummary } : {}),

    ...(inventoryAdd ? { inventoryAdd } : {}),
    ...(inventoryRemove ? { inventoryRemove } : {}),

    ...(playerConditionsAdd ? { playerConditionsAdd } : {}),
    ...(playerConditionsRemove ? { playerConditionsRemove } : {}),

    ...(mentionedEntities && mentionedEntities.length > 0
      ? { mentionedEntities }
      : {}),
    ...(entityFactUpdates && entityFactUpdates.length > 0
      ? { entityFactUpdates }
      : {}),

    ...(openThreadsAdd ? { openThreadsAdd } : {}),
    ...(openThreadsResolve ? { openThreadsResolve } : {}),

    ...(estimatedTimeAdvance ? { estimatedTimeAdvance } : {}),
  };
}

function parseJsonObjectFromText(raw: string) {
  const trimmed = raw.trim();

  try {
    return JSON.parse(trimmed);
  } catch {
    // Some models wrap JSON in prose or fences because instructions are apparently decorative.
  }

  const fencedMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);

  if (fencedMatch?.[1]) {
    return JSON.parse(fencedMatch[1].trim());
  }

  const firstBrace = trimmed.indexOf("{");
  const lastBrace = trimmed.lastIndexOf("}");

  if (firstBrace >= 0 && lastBrace > firstBrace) {
    return JSON.parse(trimmed.slice(firstBrace, lastBrace + 1));
  }

  throw new Error("No JSON object found in model output.");
}

function parseStoryTurnModelOutput(input: {
  rawText: string;
  fallbackNarration: string;
}): StoryTurnModelOutput {
  const parsed = parseJsonObjectFromText(input.rawText);

  if (!isRecord(parsed)) {
    throw new Error("Parsed model output was not an object.");
  }

  const rawStatePatch = parsed.statePatch;

  if (!isRecord(rawStatePatch)) {
    throw new Error("Parsed model output did not include a statePatch object.");
  }

  const suggestedActions = cleanStringList(parsed.suggestedActions, 4, 160);

  return {
    narration: input.fallbackNarration,
    ...(suggestedActions ? { suggestedActions } : {}),
    statePatch: cleanStatePatch(rawStatePatch),
  };
}

function parseOpenAiStyleSseChunk(rawChunk: string) {
  const contentParts: string[] = [];

  const lines = rawChunk
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);

  for (const line of lines) {
    if (!line.startsWith("data:")) {
      continue;
    }

    const data = line.replace(/^data:\s*/, "");

    if (!data || data === "[DONE]") {
      continue;
    }

    try {
      const parsed = JSON.parse(data) as ChatCompletionStreamChunk;
      const content = parsed.choices?.[0]?.delta?.content;

      if (typeof content === "string") {
        contentParts.push(content);
      }
    } catch {
      // Streaming chunks are grubby little fragments. Keep going.
    }
  }

  return contentParts.join("");
}

export async function createStoryNarration(input: {
  messages: ChatMessage[];
}): Promise<{
  narration: string;
  provider: string;
  model: string;
}> {
  const config = getStoryLlmConfig();

  assertStoryLlmConfig(config);

  const response = await fetch(`${config.baseUrl}/chat/completions`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${config.apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: config.model,
      messages: input.messages,
      temperature: 0.9,
      max_tokens: 450,
    }),
    cache: "no-store",
  });

  const json = (await response.json().catch(() => null)) as
    | ChatCompletionResponse
    | null;

  if (!response.ok) {
    throw new Error(
      getProviderErrorMessage(
        json,
        `Provider returned HTTP ${response.status}.`
      )
    );
  }

  const narration = json?.choices?.[0]?.message?.content?.trim();

  if (!narration) {
    throw new Error("Provider returned an empty narration.");
  }

  return {
    narration,
    provider: config.provider,
    model: config.model,
  };
}

export async function createStoryNarrationTextStream(input: {
  messages: ChatMessage[];
}): Promise<{
  stream: ReadableStream<Uint8Array>;
  provider: string;
  model: string;
}> {
  const config = getStoryLlmConfig();

  assertStoryLlmConfig(config);

  const upstream = await fetch(`${config.baseUrl}/chat/completions`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${config.apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: config.model,
      messages: input.messages,
      temperature: 0.9,
      max_tokens: 450,
      stream: true,
    }),
    cache: "no-store",
  });

  if (!upstream.ok) {
    const json = await upstream.json().catch(() => null);

    throw new Error(
      getProviderErrorMessage(
        json,
        `Provider returned HTTP ${upstream.status}.`
      )
    );
  }

  if (!upstream.body) {
    throw new Error("Provider returned an empty stream.");
  }

  const encoder = new TextEncoder();
  const decoder = new TextDecoder();

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const reader = upstream.body?.getReader();

      if (!reader) {
        controller.error(new Error("Could not read provider stream."));
        return;
      }

      let buffer = "";

      try {
        while (true) {
          const { done, value } = await reader.read();

          if (done) {
            const finalText = parseOpenAiStyleSseChunk(buffer);

            if (finalText) {
              controller.enqueue(encoder.encode(finalText));
            }

            break;
          }

          buffer += decoder.decode(value, { stream: true });

          const events = buffer.split("\n\n");
          buffer = events.pop() ?? "";

          for (const event of events) {
            const text = parseOpenAiStyleSseChunk(event);

            if (text) {
              controller.enqueue(encoder.encode(text));
            }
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

  return {
    stream,
    provider: config.provider,
    model: config.model,
  };
}

export async function extractStoryTurnModelOutput(input: {
  premise: string;
  genre: StoryGenre | "unknown";
  playerText: string;
  narration: string;
  recentTurns: StoryRecentTurn[];
  memoryContext?: StoryMemoryContext;
}): Promise<StoryTurnModelOutput> {
  const config = getStoryLlmConfig();

  assertStoryLlmConfig(config);

  const response = await fetch(`${config.baseUrl}/chat/completions`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${config.apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: config.model,
      messages: [
        {
          role: "system",
          content: buildStatePatchExtractionSystemPrompt(),
        },
        {
          role: "user",
          content: buildStatePatchExtractionUserPrompt(input),
        },
      ],
      temperature: 0,
      max_tokens: 900,
      response_format: {
        type: "json_object",
      },
    }),
    cache: "no-store",
  });

  const json = (await response.json().catch(() => null)) as
    | ChatCompletionResponse
    | null;

  if (!response.ok) {
    throw new Error(
      getProviderErrorMessage(
        json,
        `Provider returned HTTP ${response.status}.`
      )
    );
  }

  const rawText = json?.choices?.[0]?.message?.content;

  if (!rawText) {
    throw new Error("Provider returned an empty state patch extraction.");
  }

  return parseStoryTurnModelOutput({
    rawText,
    fallbackNarration: input.narration,
  });
}

export async function createStoryChunkSummary(input: {
  premise: string;
  genre: StoryGenre | "unknown";
  turnStartIndex: number;
  turnEndIndex: number;
  turns: StorySummaryTurn[];
  openThreads: string[];
}): Promise<{
  summary: string;
  keyEvents: string[];
  importantEntities: string[];
  unresolvedThreads: string[];
}> {
  const config = getStoryLlmConfig();

  assertStoryLlmConfig(config);

  const response = await fetch(`${config.baseUrl}/chat/completions`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${config.apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: config.model,
      messages: [
        {
          role: "system",
          content: buildChunkSummarySystemPrompt(),
        },
        {
          role: "user",
          content: buildChunkSummaryUserPrompt(input),
        },
      ],
      temperature: 0,
      max_tokens: 700,
      response_format: {
        type: "json_object",
      },
    }),
    cache: "no-store",
  });

  const json = (await response.json().catch(() => null)) as
    | ChatCompletionResponse
    | null;

  if (!response.ok) {
    throw new Error(
      getProviderErrorMessage(
        json,
        `Provider returned HTTP ${response.status}.`
      )
    );
  }

  const rawText = json?.choices?.[0]?.message?.content;

  if (!rawText) {
    throw new Error("Provider returned an empty chunk summary.");
  }

  const parsed = parseJsonObjectFromText(rawText);

  if (!isRecord(parsed)) {
    throw new Error("Parsed chunk summary was not an object.");
  }

  const summary = cleanString(parsed.summary, 1_200);

  if (!summary) {
    throw new Error("Chunk summary did not include a summary string.");
  }

  return {
    summary,
    keyEvents: cleanRequiredStringList(parsed.keyEvents, 12, 300),
    importantEntities: cleanRequiredStringList(
      parsed.importantEntities,
      16,
      180
    ),
    unresolvedThreads: cleanRequiredStringList(
      parsed.unresolvedThreads,
      12,
      300
    ),
  };
}

export async function createStoryCampaignSummary(input: {
  premise: string;
  genre: StoryGenre | "unknown";
  previousSummary?: StoryCampaignSummary | null;
  chunkSummary: StoryChunkSummary;
}): Promise<{
  summary: string;
  majorEvents: string[];
  unresolvedThreads: string[];
  lastCoveredTurnIndex: number;
}> {
  const config = getStoryLlmConfig();

  assertStoryLlmConfig(config);

  const response = await fetch(`${config.baseUrl}/chat/completions`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${config.apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: config.model,
      messages: [
        {
          role: "system",
          content: buildCampaignSummarySystemPrompt(),
        },
        {
          role: "user",
          content: buildCampaignSummaryUserPrompt(input),
        },
      ],
      temperature: 0,
      max_tokens: 900,
      response_format: {
        type: "json_object",
      },
    }),
    cache: "no-store",
  });

  const json = (await response.json().catch(() => null)) as
    | ChatCompletionResponse
    | null;

  if (!response.ok) {
    throw new Error(
      getProviderErrorMessage(
        json,
        `Provider returned HTTP ${response.status}.`
      )
    );
  }

  const rawText = json?.choices?.[0]?.message?.content;

  if (!rawText) {
    throw new Error("Provider returned an empty campaign summary.");
  }

  const parsed = parseJsonObjectFromText(rawText);

  if (!isRecord(parsed)) {
    throw new Error("Parsed campaign summary was not an object.");
  }

  const summary = cleanString(parsed.summary, 1_800);

  if (!summary) {
    throw new Error("Campaign summary did not include a summary string.");
  }

  const lastCoveredTurnIndex =
    typeof parsed.lastCoveredTurnIndex === "number" &&
    Number.isFinite(parsed.lastCoveredTurnIndex)
      ? parsed.lastCoveredTurnIndex
      : input.chunkSummary.turnEndIndex;

  return {
    summary,
    majorEvents: cleanRequiredStringList(parsed.majorEvents, 20, 300),
    unresolvedThreads: cleanRequiredStringList(
      parsed.unresolvedThreads,
      20,
      300
    ),
    lastCoveredTurnIndex,
  };
}