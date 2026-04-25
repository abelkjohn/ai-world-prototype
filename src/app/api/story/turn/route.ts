import { NextResponse } from "next/server";
import type {
  StoryGenre,
  StoryMemoryContext,
  StoryPromptCampaignSummary,
  StoryPromptMemoryEntity,
  StoryPromptPlayerState,
  StoryRecentTurn,
  StoryTurnRequest,
  StoryTurnStreamEvent,
  WorldEntityType,
  WorldFactKind,
} from "@/lib/story/types";
import {
  buildStorySystemPrompt,
  buildStoryUserPrompt,
} from "@/lib/story/prompts";
import {
  createStoryNarrationTextStream,
  extractStoryTurnModelOutput,
} from "@/lib/server/storyLlmClient";

export const runtime = "nodejs";

const MAX_PLAYER_TEXT_LENGTH = 2_000;
const MAX_PREMISE_LENGTH = 1_500;
const MAX_RECENT_TURNS = 10;
const MAX_RECENT_TURN_TEXT_LENGTH = 1_500;
const MAX_MEMORY_ENTITIES = 8;
const MAX_MEMORY_FACTS = 5;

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

async function readJsonBody(
  request: Request
): Promise<Partial<StoryTurnRequest>> {
  try {
    const body = await request.json();

    if (!body || typeof body !== "object") {
      return {};
    }

    return body as Partial<StoryTurnRequest>;
  } catch {
    return {};
  }
}

function cleanString(value: unknown, maxLength: number) {
  if (typeof value !== "string") {
    return "";
  }

  return value.trim().replace(/\s+/g, " ").slice(0, maxLength);
}

function cleanStringList(value: unknown, maxItems: number, maxLength: number) {
  if (!Array.isArray(value)) {
    return [];
  }

  return value
    .map((item) => cleanString(item, maxLength))
    .filter(Boolean)
    .slice(0, maxItems);
}

function cleanGenre(value: unknown): StoryGenre | "unknown" {
  if (typeof value !== "string") {
    return "unknown";
  }

  if (VALID_GENRES.has(value as StoryGenre)) {
    return value as StoryGenre;
  }

  return "unknown";
}

function cleanRecentTurns(value: unknown): StoryRecentTurn[] {
  if (!Array.isArray(value)) {
    return [];
  }

  return value
    .slice(-MAX_RECENT_TURNS)
    .map((turn) => {
      return {
        playerText: cleanString(
          (turn as Partial<StoryRecentTurn>)?.playerText,
          MAX_RECENT_TURN_TEXT_LENGTH
        ),
        narratorText: cleanString(
          (turn as Partial<StoryRecentTurn>)?.narratorText,
          MAX_RECENT_TURN_TEXT_LENGTH
        ),
      };
    })
    .filter((turn) => turn.playerText || turn.narratorText);
}

function cleanMemoryEntity(value: unknown): StoryPromptMemoryEntity | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }

  const raw = value as Partial<StoryPromptMemoryEntity>;

  const id = cleanString(raw.id, 200);
  const name = cleanString(raw.name, 160);

  if (!id || !name) {
    return null;
  }

  const type =
    typeof raw.type === "string" &&
    VALID_ENTITY_TYPES.has(raw.type as WorldEntityType)
      ? (raw.type as WorldEntityType)
      : "event";

  const facts = Array.isArray(raw.facts)
    ? raw.facts
        .slice(0, MAX_MEMORY_FACTS)
        .map((fact) => {
          const text = cleanString(fact?.text, 500);
          const kind =
            typeof fact?.kind === "string" &&
            VALID_FACT_KINDS.has(fact.kind as WorldFactKind)
              ? (fact.kind as WorldFactKind)
              : "observed";

          const confidence =
            typeof fact?.confidence === "number" &&
            Number.isFinite(fact.confidence)
              ? Math.max(0, Math.min(1, fact.confidence))
              : 0.8;

          return text
            ? {
                text,
                kind,
                confidence,
              }
            : null;
        })
        .filter((fact): fact is StoryPromptMemoryEntity["facts"][number] =>
          Boolean(fact)
        )
    : [];

  return {
    id,
    type,
    name,
    aliases: cleanStringList(raw.aliases, 20, 160),
    shortDescription: cleanString(raw.shortDescription, 500),
    facts,
    ...(typeof raw.lastSeenTurnIndex === "number"
      ? { lastSeenTurnIndex: raw.lastSeenTurnIndex }
      : {}),
    openThreads: cleanStringList(raw.openThreads, 10, 360),
  };
}

function cleanPlayerState(value: unknown): StoryPromptPlayerState | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return undefined;
  }

  const raw = value as Partial<StoryPromptPlayerState>;
  const summary = cleanString(raw.summary, 500);

  return {
    summary: summary || "Unknown.",
    inventory: cleanStringList(raw.inventory, 40, 240),
    conditions: cleanStringList(raw.conditions, 40, 240),
    ...(cleanString(raw.currentLocationName, 160)
      ? { currentLocationName: cleanString(raw.currentLocationName, 160) }
      : {}),
    openThreads: cleanStringList(raw.openThreads, 30, 360),
  };
}

function cleanCampaignSummary(
  value: unknown
): StoryPromptCampaignSummary | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return undefined;
  }

  const raw = value as Partial<StoryPromptCampaignSummary>;
  const summary = cleanString(raw.summary, 1_800);

  if (!summary) {
    return undefined;
  }

  const lastCoveredTurnIndex =
    typeof raw.lastCoveredTurnIndex === "number" &&
    Number.isFinite(raw.lastCoveredTurnIndex)
      ? raw.lastCoveredTurnIndex
      : 0;

  return {
    summary,
    majorEvents: cleanStringList(raw.majorEvents, 30, 300),
    unresolvedThreads: cleanStringList(raw.unresolvedThreads, 30, 300),
    lastCoveredTurnIndex,
  };
}

function cleanMemoryContext(value: unknown): StoryMemoryContext | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return undefined;
  }

  const raw = value as Partial<StoryMemoryContext>;

  const campaignSummary = cleanCampaignSummary(raw.campaignSummary);
  const playerState = cleanPlayerState(raw.playerState);
  const currentLocationEntity = cleanMemoryEntity(raw.currentLocationEntity);

  const relevantEntities = Array.isArray(raw.relevantEntities)
    ? raw.relevantEntities
        .slice(0, MAX_MEMORY_ENTITIES)
        .map(cleanMemoryEntity)
        .filter((entity): entity is StoryPromptMemoryEntity => Boolean(entity))
    : [];

  const dedupedEntities = relevantEntities.filter((entity, index, all) => {
    return all.findIndex((candidate) => candidate.id === entity.id) === index;
  });

  return {
    ...(campaignSummary ? { campaignSummary } : {}),
    ...(playerState ? { playerState } : {}),
    ...(currentLocationEntity ? { currentLocationEntity } : {}),
    relevantEntities: dedupedEntities,
    openThreads: cleanStringList(raw.openThreads, 30, 360),
    retrievalNotes: cleanStringList(raw.retrievalNotes, 20, 240),
  };
}

function encodeEvent(event: StoryTurnStreamEvent) {
  return new TextEncoder().encode(`${JSON.stringify(event)}\n`);
}

function logPatchParseFailure(input: {
  sessionId: string;
  error: unknown;
  narration: string;
}) {
  console.error("[story.turn.statePatch.parse_failed]", {
    sessionId: input.sessionId,
    narrationLength: input.narration.length,
    error:
      input.error instanceof Error
        ? {
            name: input.error.name,
            message: input.error.message,
          }
        : input.error,
  });
}

export async function POST(request: Request) {
  const body = await readJsonBody(request);

  const sessionId = cleanString(body.sessionId, 200);
  const playerText = cleanString(body.playerText, MAX_PLAYER_TEXT_LENGTH);
  const premise = cleanString(body.premise, MAX_PREMISE_LENGTH);
  const genre = cleanGenre(body.genre);
  const recentTurns = cleanRecentTurns(body.recentTurns);
  const memoryContext = cleanMemoryContext(body.memoryContext);

  if (!sessionId) {
    return jsonError({
      status: 400,
      code: "missing_session_id",
      message: "This story session is missing. Go back and start a story again.",
    });
  }

  if (!playerText) {
    return jsonError({
      status: 400,
      code: "missing_player_text",
      message: "Type an action before continuing the story.",
    });
  }

  if (!premise) {
    return jsonError({
      status: 400,
      code: "missing_premise",
      message: "This story is missing its premise. Start a new story.",
    });
  }

  try {
    const narrationResult = await createStoryNarrationTextStream({
      messages: [
        {
          role: "system",
          content: buildStorySystemPrompt(),
        },
        {
          role: "user",
          content: buildStoryUserPrompt({
            premise,
            genre,
            playerText,
            recentTurns,
            memoryContext,
          }),
        },
      ],
    });

    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        const reader = narrationResult.stream.getReader();
        const decoder = new TextDecoder();

        let fullNarration = "";

        try {
          while (true) {
            const { done, value } = await reader.read();

            if (done) {
              break;
            }

            const text = decoder.decode(value, { stream: true });

            if (!text) {
              continue;
            }

            fullNarration += text;

            controller.enqueue(
              encodeEvent({
                type: "narration_delta",
                text,
              })
            );
          }

          const trimmedNarration = fullNarration.trim();

          if (trimmedNarration) {
            try {
              const modelOutput = await extractStoryTurnModelOutput({
                premise,
                genre,
                playerText,
                narration: trimmedNarration,
                recentTurns,
                memoryContext,
              });

              controller.enqueue(
                encodeEvent({
                  type: "state_patch",
                  statePatch: modelOutput.statePatch,
                })
              );
            } catch (error) {
              logPatchParseFailure({
                sessionId,
                error,
                narration: trimmedNarration,
              });

              controller.enqueue(
                encodeEvent({
                  type: "state_patch",
                  statePatch: null,
                  parseError:
                    error instanceof Error
                      ? error.message
                      : "Unknown state patch parse error.",
                })
              );
            }
          }

          controller.enqueue(
            encodeEvent({
              type: "done",
            })
          );

          controller.close();
        } catch (error) {
          controller.error(error);
        } finally {
          reader.releaseLock();
        }
      },
    });

    return new Response(stream, {
      status: 200,
      headers: {
        "Content-Type": "application/x-ndjson; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        "X-Story-Provider": narrationResult.provider,
        "X-Story-Model": narrationResult.model,
        "X-Story-Memory-Entities": String(
          memoryContext?.relevantEntities.length ?? 0
        ),
        "X-Story-Raw-Turns": String(recentTurns.length),
        "X-Story-Has-Campaign-Summary": memoryContext?.campaignSummary
          ? "true"
          : "false",
      },
    });
  } catch (error) {
    return jsonError({
      status: 502,
      code: "story_model_failed",
      message:
        "The narrator could not continue the story. Try again in a moment.",
      developerMessage:
        error instanceof Error ? error.message : "Unknown story model error.",
    });
  }
}