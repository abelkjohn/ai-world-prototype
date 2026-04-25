import { NextResponse } from "next/server";
import type {
  StoryChunkSummary,
  StoryGenre,
  StoryMemoryRelevantEntity,
  StoryMemorySessionState,
  StoryMemoryUpdateRequest,
  WorldEntityType,
  WorldFactKind,
} from "@/lib/story/types";
import {
  buildMemoryUpdateSystemPrompt,
  buildMemoryUpdateUserPrompt,
} from "@/lib/story/prompts";
import { createStoryMemoryUpdateFromChunk } from "@/lib/server/storyLlmClient";

export const runtime = "nodejs";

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

function jsonError(input: {
  status: number;
  code: string;
  message: string;
  developerMessage?: string;
}) {
  const isDev = process.env.NODE_ENV !== "production";

  return NextResponse.json(
    {
      ok: false,
      error: {
        code: input.code,
        message: input.message,
        ...(isDev && input.developerMessage
          ? { developerMessage: input.developerMessage }
          : {}),
      },
    },
    { status: input.status }
  );
}

async function readJsonBody(request: Request) {
  try {
    const body = await request.json();

    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return {};
    }

    return body as Partial<StoryMemoryUpdateRequest>;
  } catch {
    return {};
  }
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

function cleanGenre(value: unknown): StoryGenre | "unknown" {
  if (typeof value === "string" && VALID_GENRES.has(value as StoryGenre)) {
    return value as StoryGenre;
  }

  return "unknown";
}

function cleanEntityType(value: unknown): WorldEntityType {
  if (
    typeof value === "string" &&
    VALID_ENTITY_TYPES.has(value as WorldEntityType)
  ) {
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

function cleanConfidence(value: unknown, fallback = 0.8) {
  const number = cleanNumber(value, fallback);

  return Math.max(0, Math.min(1, number));
}

function cleanChunkSummary(value: unknown): StoryChunkSummary | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }

  const raw = value as Partial<StoryChunkSummary>;

  const id = cleanString(raw.id, 200) || "memory_extract_chunk";
  const sessionId = cleanString(raw.sessionId, 200);
  const summary = cleanString(raw.summary, 1_500);
  const turnStartIndex = cleanNumber(raw.turnStartIndex, 0);
  const turnEndIndex = cleanNumber(raw.turnEndIndex, 0);

  if (!summary || !turnStartIndex || !turnEndIndex) {
    return null;
  }

  return {
    id,
    sessionId,
    turnStartIndex,
    turnEndIndex,
    summary,
    keyEvents: cleanStringList(raw.keyEvents, 20, 300),
    importantEntities: cleanStringList(raw.importantEntities, 30, 180),
    unresolvedThreads: cleanStringList(raw.unresolvedThreads, 30, 300),
    createdAt: cleanNumber(raw.createdAt, Date.now()),
  };
}

function cleanSessionState(value: unknown): StoryMemorySessionState {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return {
      currentLocationName: "",
      playerStatusSummary: "",
      inventory: [],
      conditions: [],
      openThreads: [],
    };
  }

  const raw = value as Partial<StoryMemorySessionState>;

  return {
    currentLocationName: cleanString(raw.currentLocationName, 160),
    playerStatusSummary: cleanString(raw.playerStatusSummary, 500),
    inventory: cleanStringList(raw.inventory, 60, 240),
    conditions: cleanStringList(raw.conditions, 60, 240),
    openThreads: cleanStringList(raw.openThreads, 60, 360),
  };
}

function cleanRelevantEntity(value: unknown): StoryMemoryRelevantEntity | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }

  const raw = value as Partial<StoryMemoryRelevantEntity>;
  const name = cleanString(raw.name, 160);

  if (!name) {
    return null;
  }

  const facts = Array.isArray(raw.facts)
    ? raw.facts
        .slice(0, 8)
        .map((fact) => {
          const text = cleanString(fact?.text, 500);

          if (!text) {
            return null;
          }

          return {
            text,
            kind: cleanFactKind(fact?.kind),
            confidence: cleanConfidence(fact?.confidence),
          };
        })
        .filter(
          (
            fact
          ): fact is {
            text: string;
            kind: WorldFactKind;
            confidence: number;
          } => Boolean(fact)
        )
    : [];

  return {
    id: cleanString(raw.id, 200),
    name,
    type: cleanEntityType(raw.type),
    aliases: cleanStringList(raw.aliases, 20, 160),
    shortDescription: cleanString(raw.shortDescription, 500),
    facts,
    openThreads: cleanStringList(raw.openThreads, 20, 360),
    ...(typeof raw.lastSeenTurnIndex === "number"
      ? { lastSeenTurnIndex: raw.lastSeenTurnIndex }
      : {}),
  };
}

function cleanRelevantEntities(value: unknown): StoryMemoryRelevantEntity[] {
  if (!Array.isArray(value)) {
    return [];
  }

  return value
    .slice(0, 16)
    .map(cleanRelevantEntity)
    .filter((entity): entity is StoryMemoryRelevantEntity => Boolean(entity));
}

export async function POST(request: Request) {
  const body = await readJsonBody(request);

  const sessionId = cleanString(body.sessionId, 200);
  const premise = cleanString(body.premise, 1_500);
  const genre = cleanGenre(body.genre);
  const chunkSummary = cleanChunkSummary(body.chunkSummary);
  const sessionState = cleanSessionState(body.sessionState);
  const existingEntities = cleanRelevantEntities(body.existingEntities);

  if (!sessionId) {
    return jsonError({
      status: 400,
      code: "missing_session_id",
      message: "This story is missing its session.",
    });
  }

  if (!chunkSummary) {
    return jsonError({
      status: 400,
      code: "missing_chunk_summary",
      message: "There is no story summary to process yet.",
    });
  }

  try {
    const result = await createStoryMemoryUpdateFromChunk({
      systemPrompt: buildMemoryUpdateSystemPrompt(),
      userPrompt: buildMemoryUpdateUserPrompt({
        sessionId,
        premise,
        genre,
        chunkSummary: {
          ...chunkSummary,
          sessionId: chunkSummary.sessionId || sessionId,
        },
        sessionState,
        existingEntities,
      }),
    });

    return NextResponse.json({
      ok: true,
      memoryUpdate: result.memoryUpdate,
      parseError: result.parseError ?? null,
      provider: result.provider,
      model: result.model,
    });
  } catch (error) {
    return jsonError({
      status: 502,
      code: "memory_extract_failed",
      message: "World details could not be updated from the latest summary.",
      developerMessage:
        error instanceof Error ? error.message : "Unknown memory extract error.",
    });
  }
}