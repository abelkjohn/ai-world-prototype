import { NextResponse } from "next/server";
import type {
  StoryCampaignSummary,
  StoryCampaignSummaryRequest,
  StoryChunkSummary,
  StoryGenre,
} from "@/lib/story/types";
import {
  buildCampaignSummarySystemPrompt,
  buildCampaignSummaryUserPrompt,
} from "@/lib/story/prompts";
import { createStoryCampaignSummary } from "@/lib/server/storyLlmClient";

export const runtime = "nodejs";

const MAX_PREMISE_LENGTH = 1_500;

const VALID_GENRES = new Set<StoryGenre>([
  "fantasy",
  "sci-fi",
  "horror",
  "mystery",
  "post-apocalyptic",
  "custom",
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
): Promise<Partial<StoryCampaignSummaryRequest>> {
  try {
    const body = await request.json();

    if (!body || typeof body !== "object") {
      return {};
    }

    return body as Partial<StoryCampaignSummaryRequest>;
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

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function cleanChunkSummary(value: unknown): StoryChunkSummary | null {
  if (!isRecord(value)) {
    return null;
  }

  const id = cleanString(value.id, 200);
  const sessionId = cleanString(value.sessionId, 200);
  const summary = cleanString(value.summary, 1_500);

  const turnStartIndex =
    typeof value.turnStartIndex === "number" &&
    Number.isFinite(value.turnStartIndex)
      ? value.turnStartIndex
      : 0;

  const turnEndIndex =
    typeof value.turnEndIndex === "number" &&
    Number.isFinite(value.turnEndIndex)
      ? value.turnEndIndex
      : 0;

  if (!id || !sessionId || !summary || !turnStartIndex || !turnEndIndex) {
    return null;
  }

  return {
    id,
    sessionId,
    turnStartIndex,
    turnEndIndex,
    summary,
    keyEvents: cleanStringList(value.keyEvents, 20, 300),
    importantEntities: cleanStringList(value.importantEntities, 20, 180),
    unresolvedThreads: cleanStringList(value.unresolvedThreads, 20, 300),
    createdAt:
      typeof value.createdAt === "number" && Number.isFinite(value.createdAt)
        ? value.createdAt
        : Date.now(),
  };
}

function cleanPreviousCampaignSummary(
  value: unknown
): StoryCampaignSummary | null {
  if (!isRecord(value)) {
    return null;
  }

  const sessionId = cleanString(value.sessionId, 200);
  const summary = cleanString(value.summary, 1_800);

  if (!sessionId || !summary) {
    return null;
  }

  const lastCoveredTurnIndex =
    typeof value.lastCoveredTurnIndex === "number" &&
    Number.isFinite(value.lastCoveredTurnIndex)
      ? value.lastCoveredTurnIndex
      : 0;

  return {
    sessionId,
    summary,
    majorEvents: cleanStringList(value.majorEvents, 30, 300),
    unresolvedThreads: cleanStringList(value.unresolvedThreads, 30, 300),
    lastCoveredTurnIndex,
    createdAt:
      typeof value.createdAt === "number" && Number.isFinite(value.createdAt)
        ? value.createdAt
        : Date.now(),
    updatedAt:
      typeof value.updatedAt === "number" && Number.isFinite(value.updatedAt)
        ? value.updatedAt
        : Date.now(),
  };
}

export async function POST(request: Request) {
  const body = await readJsonBody(request);

  const sessionId = cleanString(body.sessionId, 200);
  const premise = cleanString(body.premise, MAX_PREMISE_LENGTH);
  const genre = cleanGenre(body.genre);
  const previousSummary = cleanPreviousCampaignSummary(body.previousSummary);
  const chunkSummary = cleanChunkSummary(body.chunkSummary);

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

  if (!chunkSummary) {
    return jsonError({
      status: 400,
      code: "missing_chunk_summary",
      message: "A campaign summary needs a valid chunk summary.",
    });
  }

  if (chunkSummary.sessionId !== sessionId) {
    return jsonError({
      status: 400,
      code: "chunk_session_mismatch",
      message: "This chunk summary does not belong to the current story.",
    });
  }

  try {
    const result = await createStoryCampaignSummary({
      systemPrompt: buildCampaignSummarySystemPrompt(),
      userPrompt: buildCampaignSummaryUserPrompt({
        premise,
        genre,
        previousSummary,
        chunkSummary,
      }),
      sessionId,
      previousSummary,
    });

    const now = Date.now();

    return NextResponse.json({
      ok: true,
      campaignSummary: {
        ...result.campaignSummary,
        sessionId,
        createdAt: previousSummary?.createdAt ?? result.campaignSummary.createdAt ?? now,
        updatedAt: now,
      },
      provider: result.provider,
      model: result.model,
      parseError: result.parseError ?? null,
    });
  } catch (error) {
    return jsonError({
      status: 502,
      code: "campaign_summary_failed",
      message:
        "The campaign summary could not be updated. The chunk summary is still safe.",
      developerMessage:
        error instanceof Error
          ? error.message
          : "Unknown campaign summary error.",
    });
  }
}