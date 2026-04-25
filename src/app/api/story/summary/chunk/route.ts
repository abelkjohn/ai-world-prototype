import { NextResponse } from "next/server";
import type {
  StoryChunkSummaryRequest,
  StoryGenre,
  StorySummaryTurn,
} from "@/lib/story/types";
import {
  buildChunkSummarySystemPrompt,
  buildChunkSummaryUserPrompt,
} from "@/lib/story/prompts";
import { createStoryChunkSummary } from "@/lib/server/storyLlmClient";

export const runtime = "nodejs";

const MAX_PREMISE_LENGTH = 1_500;
const MAX_TURNS_PER_SUMMARY = 5;
const MAX_TURN_TEXT_LENGTH = 2_000;

const VALID_GENRES = new Set<StoryGenre>([
  "fantasy",
  "sci-fi",
  "horror",
  "mystery",
  "post-apocalyptic",
  "custom",
]);

function createId(prefix: string) {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return `${prefix}_${crypto.randomUUID()}`;
  }

  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2)}`;
}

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
): Promise<Partial<StoryChunkSummaryRequest>> {
  try {
    const body = await request.json();

    if (!body || typeof body !== "object") {
      return {};
    }

    return body as Partial<StoryChunkSummaryRequest>;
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

function cleanTurn(value: unknown): StorySummaryTurn | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }

  const raw = value as Partial<StorySummaryTurn>;

  const index =
    typeof raw.index === "number" && Number.isFinite(raw.index)
      ? raw.index
      : 0;

  const id = cleanString(raw.id, 200) || createId("turn");
  const playerText = cleanString(raw.playerText, MAX_TURN_TEXT_LENGTH);
  const narratorText = cleanString(raw.narratorText, MAX_TURN_TEXT_LENGTH);

  if (!index || !playerText || !narratorText) {
    return null;
  }

  return {
    id,
    index,
    playerText,
    narratorText,
  };
}

function cleanTurns(value: unknown): StorySummaryTurn[] {
  if (!Array.isArray(value)) {
    return [];
  }

  return value
    .slice(-MAX_TURNS_PER_SUMMARY)
    .map(cleanTurn)
    .filter((turn): turn is StorySummaryTurn => Boolean(turn));
}

export async function POST(request: Request) {
  const body = await readJsonBody(request);

  const sessionId = cleanString(body.sessionId, 200);
  const premise = cleanString(body.premise, MAX_PREMISE_LENGTH);
  const genre = cleanGenre(body.genre);
  const turns = cleanTurns(body.turns);
  const openThreads = cleanStringList(body.openThreads, 20, 360);

  const turnStartIndex =
    typeof body.turnStartIndex === "number" &&
    Number.isFinite(body.turnStartIndex)
      ? body.turnStartIndex
      : turns[0]?.index ?? 0;

  const turnEndIndex =
    typeof body.turnEndIndex === "number" && Number.isFinite(body.turnEndIndex)
      ? body.turnEndIndex
      : turns.at(-1)?.index ?? 0;

  if (!sessionId) {
    return jsonError({
      status: 400,
      code: "missing_session_id",
      message: "This story session is missing. Start a story again.",
    });
  }

  if (!premise) {
    return jsonError({
      status: 400,
      code: "missing_premise",
      message: "This story is missing its premise.",
    });
  }

  if (turns.length !== MAX_TURNS_PER_SUMMARY) {
    return jsonError({
      status: 400,
      code: "invalid_turn_chunk",
      message: "A chunk summary needs exactly five turns.",
      developerMessage: `Received ${turns.length} turns.`,
    });
  }

  try {
    const result = await createStoryChunkSummary({
      systemPrompt: buildChunkSummarySystemPrompt(),
      userPrompt: buildChunkSummaryUserPrompt({
        premise,
        genre,
        turnStartIndex,
        turnEndIndex,
        turns,
        openThreads,
      }),
      sessionId,
      turnStartIndex,
      turnEndIndex,
    });

    return NextResponse.json({
      ok: true,
      summary: {
        ...result.summary,
        sessionId,
        turnStartIndex,
        turnEndIndex,
        id: result.summary.id || createId("summary"),
        createdAt: result.summary.createdAt || Date.now(),
      },
      provider: result.provider,
      model: result.model,
      parseError: result.parseError ?? null,
    });
  } catch (error) {
    return jsonError({
      status: 502,
      code: "chunk_summary_failed",
      message: "The story summary could not be created. The raw turns are safe.",
      developerMessage:
        error instanceof Error ? error.message : "Unknown summary error.",
    });
  }
}