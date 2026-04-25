"use client";

import type { FormEvent, KeyboardEvent, ReactNode } from "react";
import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import type {
  StoryCampaignSummary,
  StoryCampaignSummaryResponse,
  StoryChunkSummary,
  StoryChunkSummaryResponse,
  StoryMemoryRelevantEntity,
  StoryMemorySessionState,
  StoryMemoryUpdateResponse,
  StoryRecentTurn,
  StorySession,
  StoryStatePatch,
  StoryTurn,
  StoryTurnStreamEvent,
  WorldEntity,
} from "@/lib/story/types";
import { assembleStoryTurnContext } from "@/lib/story/contextAssembly";
import {
  applyStoryMemoryUpdate,
  getStoryCampaignSummary,
  getStoryChunkSummaries,
  getStorySession,
  getStoryTurns,
  getWorldEntities,
  saveStoryCampaignSummary,
  saveStoryChunkSummary,
  saveStoryTurn,
} from "@/lib/story/storyStorage";

const CONTINUE_ACTION = "Continue from here.";

type LocalTurn = StoryRecentTurn & {
  id: string;
  index: number;
  statePatch?: StoryStatePatch;
  statePatchApplied?: boolean;
  statePatchParseError?: string;
};

type TurnRequestState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "error"; message: string };

function createClientTurnId(index: number) {
  return `turn_${index}_${Date.now()}_${Math.random().toString(36).slice(2)}`;
}

function toLocalTurn(turn: StoryTurn): LocalTurn {
  return {
    id: turn.id,
    index: turn.index,
    playerText: turn.playerText,
    narratorText: turn.narratorText,
    ...(turn.statePatch ? { statePatch: turn.statePatch } : {}),
    ...(typeof turn.statePatchApplied === "boolean"
      ? { statePatchApplied: turn.statePatchApplied }
      : {}),
    ...(turn.statePatchParseError
      ? { statePatchParseError: turn.statePatchParseError }
      : {}),
  };
}

function toMemorySessionState(session: StorySession): StoryMemorySessionState {
  return {
    currentLocationName: session.currentLocationName ?? "",
    playerStatusSummary: session.playerStatus.summary,
    inventory: session.playerStatus.inventory,
    conditions: session.playerStatus.conditions,
    openThreads: session.openThreads,
  };
}

function toMemoryRelevantEntities(
  entities: WorldEntity[]
): StoryMemoryRelevantEntity[] {
  return entities.map((entity) => ({
    id: entity.id,
    name: entity.name,
    type: entity.type,
    aliases: entity.aliases,
    shortDescription: entity.shortDescription,
    facts: entity.facts.slice(-8).map((fact) => ({
      text: fact.text,
      kind: fact.kind,
      confidence: fact.confidence,
    })),
    openThreads: entity.openThreads,
    ...(typeof entity.lastSeenTurnIndex === "number"
      ? { lastSeenTurnIndex: entity.lastSeenTurnIndex }
      : {}),
  }));
}

async function readErrorMessage(response: Response) {
  try {
    const json = await response.json();

    if (typeof json?.error?.message === "string") {
      return json.error.message;
    }
  } catch {
    // Not JSON. Naturally, because joy is illegal.
  }

  return "The story could not continue.";
}

function parseStreamEvent(line: string): StoryTurnStreamEvent | null {
  try {
    const parsed = JSON.parse(line) as StoryTurnStreamEvent;

    if (
      parsed?.type === "narration_delta" ||
      parsed?.type === "state_patch" ||
      parsed?.type === "done"
    ) {
      return parsed;
    }

    return null;
  } catch {
    return null;
  }
}

function EmptyStateText({ children }: { children: ReactNode }) {
  return <p className="text-sm leading-6 text-zinc-500">{children}</p>;
}

function StateList({ items }: { items: string[] }) {
  if (items.length === 0) {
    return <p className="mt-2 text-sm text-zinc-600">None</p>;
  }

  return (
    <ul className="mt-2 flex flex-col gap-2">
      {items.map((item) => (
        <li
          key={item}
          className="rounded-2xl border border-zinc-800 bg-zinc-950/60 px-3 py-2 text-sm text-zinc-200"
        >
          {item}
        </li>
      ))}
    </ul>
  );
}

function StoryTurnCard({ turn }: { turn: LocalTurn }) {
  return (
    <article className="flex flex-col gap-4">
      <div className="ml-auto max-w-[88%] rounded-3xl rounded-br-md border border-zinc-700 bg-zinc-100 px-5 py-4 text-zinc-950 sm:max-w-[82%]">
        <div className="mb-2 flex items-center justify-between gap-3">
          <p className="text-xs font-semibold uppercase tracking-[0.22em] text-zinc-500">
            You
          </p>

          <span className="text-xs text-zinc-500">Turn {turn.index}</span>
        </div>

        <p className="whitespace-pre-wrap text-sm leading-6">
          {turn.playerText}
        </p>
      </div>

      <div className="mr-auto max-w-[94%] rounded-3xl rounded-bl-md border border-zinc-800 bg-zinc-950/80 px-5 py-4 shadow-lg sm:max-w-[88%]">
        <p className="mb-2 text-xs font-semibold uppercase tracking-[0.22em] text-zinc-600">
          Narrator
        </p>

        <p className="whitespace-pre-wrap text-sm leading-7 text-zinc-200">
          {turn.narratorText}
        </p>

        {turn.statePatchParseError ? (
          <p className="mt-3 rounded-2xl border border-amber-900/70 bg-amber-950/20 px-3 py-2 text-xs leading-5 text-amber-200">
            Some world details may not have updated.
          </p>
        ) : null}
      </div>
    </article>
  );
}

function ActiveTurnCard({
  playerText,
  narration,
}: {
  playerText: string;
  narration: string;
}) {
  return (
    <article className="flex flex-col gap-4">
      <div className="ml-auto max-w-[88%] rounded-3xl rounded-br-md border border-zinc-700 bg-zinc-100 px-5 py-4 text-zinc-950 sm:max-w-[82%]">
        <p className="mb-2 text-xs font-semibold uppercase tracking-[0.22em] text-zinc-500">
          You
        </p>

        <p className="whitespace-pre-wrap text-sm leading-6">{playerText}</p>
      </div>

      <div className="mr-auto max-w-[94%] rounded-3xl rounded-bl-md border border-zinc-800 bg-zinc-950/80 px-5 py-4 shadow-lg sm:max-w-[88%]">
        <div className="mb-2 flex items-center gap-2">
          <p className="text-xs font-semibold uppercase tracking-[0.22em] text-zinc-600">
            Narrator
          </p>

          {!narration ? (
            <span className="rounded-full border border-zinc-800 px-2 py-0.5 text-[11px] text-zinc-500">
              Writing
            </span>
          ) : null}
        </div>

        {narration ? (
          <p className="whitespace-pre-wrap text-sm leading-7 text-zinc-200">
            {narration}
          </p>
        ) : (
          <p className="text-sm leading-7 text-zinc-500">Writing...</p>
        )}
      </div>
    </article>
  );
}

function EntityCard({ entity }: { entity: WorldEntity }) {
  const recentFacts = entity.facts.slice(-2);

  return (
    <article className="rounded-2xl border border-zinc-800 bg-zinc-950/60 p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="truncate text-sm font-semibold text-zinc-100">
            {entity.name}
          </h3>

          {entity.shortDescription ? (
            <p className="mt-2 text-xs leading-5 text-zinc-400">
              {entity.shortDescription}
            </p>
          ) : null}
        </div>

        {typeof entity.lastSeenTurnIndex === "number" ? (
          <span className="shrink-0 rounded-full border border-zinc-800 px-2 py-1 text-[11px] text-zinc-500">
            Turn {entity.lastSeenTurnIndex}
          </span>
        ) : null}
      </div>

      {entity.aliases.length > 0 ? (
        <p className="mt-3 text-xs leading-5 text-zinc-500">
          Also known as: {entity.aliases.join(", ")}
        </p>
      ) : null}

      {recentFacts.length > 0 ? (
        <ul className="mt-3 flex flex-col gap-2">
          {recentFacts.map((fact) => (
            <li key={fact.id} className="text-xs leading-5 text-zinc-400">
              <span className="text-zinc-600">•</span> {fact.text}
            </li>
          ))}
        </ul>
      ) : null}
    </article>
  );
}

function WorldEntitySection({
  title,
  entities,
  emptyText,
}: {
  title: string;
  entities: WorldEntity[];
  emptyText: string;
}) {
  return (
    <section>
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-xs uppercase tracking-[0.25em] text-zinc-600">
          {title}
        </h3>

        <span className="rounded-full border border-zinc-800 px-2 py-1 text-[11px] text-zinc-500">
          {entities.length}
        </span>
      </div>

      {entities.length === 0 ? (
        <p className="mt-2 text-sm leading-6 text-zinc-600">{emptyText}</p>
      ) : (
        <div className="mt-3 flex flex-col gap-3">
          {entities.map((entity) => (
            <EntityCard key={entity.id} entity={entity} />
          ))}
        </div>
      )}
    </section>
  );
}

function WorldPanel({
  session,
  entities,
  campaignSummary,
  onClose,
}: {
  session: StorySession;
  entities: WorldEntity[];
  campaignSummary: StoryCampaignSummary | null;
  onClose: () => void;
}) {
  const people = entities.filter((entity) => entity.type === "person");
  const places = entities.filter((entity) => entity.type === "place");

  return (
    <div className="fixed inset-0 z-50 bg-black/65 backdrop-blur-sm">
      <div className="flex h-full justify-end sm:p-4">
        <section className="flex h-[100dvh] w-full flex-col overflow-hidden border-zinc-800 bg-zinc-950 shadow-2xl sm:h-full sm:max-w-lg sm:rounded-3xl sm:border">
          <header className="shrink-0 border-b border-zinc-800 px-5 py-4">
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-xs uppercase tracking-[0.28em] text-zinc-500">
                  World
                </p>

                <h2 className="mt-1 text-2xl font-semibold text-zinc-50">
                  Details
                </h2>
              </div>

              <button
                type="button"
                onClick={onClose}
                className="min-h-10 rounded-full border border-zinc-800 px-4 py-2 text-sm text-zinc-300 transition hover:border-zinc-600 hover:text-zinc-50"
              >
                Close
              </button>
            </div>
          </header>

          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))]">
            <div className="flex flex-col gap-7">
              <section>
                <h3 className="text-xs uppercase tracking-[0.25em] text-zinc-600">
                  Location
                </h3>

                <p className="mt-2 text-sm text-zinc-200">
                  {session.currentLocationName || "Unknown"}
                </p>
              </section>

              <section>
                <h3 className="text-xs uppercase tracking-[0.25em] text-zinc-600">
                  Status
                </h3>

                <p className="mt-2 text-sm leading-6 text-zinc-200">
                  {session.playerStatus.summary}
                </p>

                {session.playerStatus.conditions.length > 0 ? (
                  <div className="mt-4">
                    <h4 className="text-xs uppercase tracking-[0.2em] text-zinc-700">
                      Conditions
                    </h4>

                    <StateList items={session.playerStatus.conditions} />
                  </div>
                ) : null}
              </section>

              <section>
                <h3 className="text-xs uppercase tracking-[0.25em] text-zinc-600">
                  Inventory
                </h3>

                <StateList items={session.playerStatus.inventory} />
              </section>

              <section>
                <h3 className="text-xs uppercase tracking-[0.25em] text-zinc-600">
                  Open threads
                </h3>

                <StateList items={session.openThreads} />
              </section>

              {campaignSummary ? (
                <section>
                  <h3 className="text-xs uppercase tracking-[0.25em] text-zinc-600">
                    Story so far
                  </h3>

                  <article className="mt-3 rounded-2xl border border-zinc-800 bg-zinc-950/60 p-4">
                    <p className="text-sm leading-6 text-zinc-300">
                      {campaignSummary.summary}
                    </p>

                    {campaignSummary.majorEvents.length > 0 ? (
                      <div className="mt-4">
                        <h4 className="text-xs uppercase tracking-[0.2em] text-zinc-700">
                          Major events
                        </h4>

                        <StateList items={campaignSummary.majorEvents} />
                      </div>
                    ) : null}

                    {campaignSummary.unresolvedThreads.length > 0 ? (
                      <div className="mt-4">
                        <h4 className="text-xs uppercase tracking-[0.2em] text-zinc-700">
                          Unresolved
                        </h4>

                        <StateList items={campaignSummary.unresolvedThreads} />
                      </div>
                    ) : null}
                  </article>
                </section>
              ) : null}

              <WorldEntitySection
                title="People"
                entities={people}
                emptyText="No people yet."
              />

              <WorldEntitySection
                title="Places"
                entities={places}
                emptyText="No places yet."
              />
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}

export default function StorySessionPage() {
  const params = useParams<{ sessionId: string }>();
  const storyLogRef = useRef<HTMLDivElement | null>(null);
  const activeTurnRef = useRef<HTMLDivElement | null>(null);
  const shouldScrollToActiveTurnRef = useRef(false);

  const initialSession = useMemo(() => {
    return getStorySession(params.sessionId);
  }, [params.sessionId]);

  const initialEntities = useMemo(() => {
    return getWorldEntities(params.sessionId);
  }, [params.sessionId]);

  const initialTurns = useMemo(() => {
    return getStoryTurns(params.sessionId).map(toLocalTurn);
  }, [params.sessionId]);

  const initialChunkSummaries = useMemo(() => {
    return getStoryChunkSummaries(params.sessionId);
  }, [params.sessionId]);

  const initialCampaignSummary = useMemo(() => {
    return getStoryCampaignSummary(params.sessionId);
  }, [params.sessionId]);

  const [session, setSession] = useState<StorySession | null>(initialSession);
  const [entities, setEntities] = useState<WorldEntity[]>(initialEntities);
  const [turns, setTurns] = useState<LocalTurn[]>(initialTurns);
  const [chunkSummaries, setChunkSummaries] =
    useState<StoryChunkSummary[]>(initialChunkSummaries);
  const [campaignSummary, setCampaignSummary] =
    useState<StoryCampaignSummary | null>(initialCampaignSummary);

  const [isWorldOpen, setIsWorldOpen] = useState(false);

  const [playerText, setPlayerText] = useState("");
  const [activePlayerText, setActivePlayerText] = useState("");
  const [activeNarration, setActiveNarration] = useState("");
  const [requestState, setRequestState] = useState<TurnRequestState>({
    status: "idle",
  });

  const isGenerating = requestState.status === "loading";
  const canContinue = turns.length > 0 && !activePlayerText && !isGenerating;

  useEffect(() => {
    if (!activePlayerText || !shouldScrollToActiveTurnRef.current) {
      return;
    }

    shouldScrollToActiveTurnRef.current = false;

    requestAnimationFrame(() => {
      activeTurnRef.current?.scrollIntoView({
        block: "start",
        behavior: "smooth",
      });
    });
  }, [activePlayerText]);

  useEffect(() => {
    if (!isWorldOpen) {
      return;
    }

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, [isWorldOpen]);

  async function updateCampaignSummary(input: {
    summarySession: StorySession;
    chunkSummary: StoryChunkSummary;
  }): Promise<StoryCampaignSummary | null> {
    try {
      const response = await fetch("/api/story/summary/campaign", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          sessionId: input.summarySession.id,
          premise: input.summarySession.premise,
          genre: input.summarySession.genre,
          previousSummary: campaignSummary,
          chunkSummary: input.chunkSummary,
        }),
      });

      const json = await response.json();

      if (!response.ok || !json?.ok) {
        console.error("[story.summary.campaign_failed]", json);
        return null;
      }

      const data = json as StoryCampaignSummaryResponse;

      const saved = saveStoryCampaignSummary(data.campaignSummary);
      setCampaignSummary(saved);

      return saved;
    } catch (error) {
      console.error("[story.summary.campaign_failed]", error);
      return null;
    }
  }

  async function maybeCreateChunkSummaryAndUpdateMemory(input: {
    summarySession: StorySession;
    nextTurns: LocalTurn[];
    completedTurnIndex: number;
  }) {
    if (input.completedTurnIndex % 5 !== 0) {
      return;
    }

    const summaryTurns = input.nextTurns.slice(-5);

    if (summaryTurns.length !== 5) {
      return;
    }

    const turnStartIndex = summaryTurns[0].index;
    const turnEndIndex = summaryTurns[summaryTurns.length - 1].index;

    try {
      const summaryResponse = await fetch("/api/story/summary/chunk", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          sessionId: input.summarySession.id,
          premise: input.summarySession.premise,
          genre: input.summarySession.genre,
          turnStartIndex,
          turnEndIndex,
          turns: summaryTurns.map((turn) => ({
            id: turn.id,
            index: turn.index,
            playerText: turn.playerText,
            narratorText: turn.narratorText,
          })),
          openThreads: input.summarySession.openThreads,
        }),
      });

      const summaryJson = await summaryResponse.json();

      if (!summaryResponse.ok || !summaryJson?.ok) {
        console.error("[story.summary.chunk_failed]", summaryJson);
        return;
      }

      const summaryData = summaryJson as StoryChunkSummaryResponse;

      const savedSummaries = saveStoryChunkSummary(summaryData.summary);
      setChunkSummaries(savedSummaries);

      const savedChunkSummary =
        savedSummaries.find((summary) => {
          return (
            summary.sessionId === summaryData.summary.sessionId &&
            summary.turnStartIndex === summaryData.summary.turnStartIndex &&
            summary.turnEndIndex === summaryData.summary.turnEndIndex
          );
        }) ?? summaryData.summary;

      await updateCampaignSummary({
        summarySession: input.summarySession,
        chunkSummary: savedChunkSummary,
      });

      const latestSession = getStorySession(input.summarySession.id);

      if (!latestSession) {
        return;
      }

      const latestEntities = getWorldEntities(input.summarySession.id);

      const memoryResponse = await fetch("/api/story/memory/extract", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          sessionId: latestSession.id,
          premise: latestSession.premise,
          genre: latestSession.genre,
          chunkSummary: savedChunkSummary,
          sessionState: toMemorySessionState(latestSession),
          existingEntities: toMemoryRelevantEntities(latestEntities),
        }),
      });

      const memoryJson = (await memoryResponse.json()) as Partial<
        StoryMemoryUpdateResponse
      > & {
        ok?: boolean;
      };

      if (!memoryResponse.ok || !memoryJson?.ok || !memoryJson.memoryUpdate) {
        console.error("[story.memory.extract_failed]", memoryJson);
        return;
      }

      const applied = applyStoryMemoryUpdate({
        sessionId: latestSession.id,
        memoryUpdate: memoryJson.memoryUpdate,
        sourceId: `summary:${savedChunkSummary.id}`,
        lastSeenTurnIndex: savedChunkSummary.turnEndIndex,
      });

      if (applied.session) {
        setSession(applied.session);
      }

      setEntities(applied.entities);
    } catch (error) {
      console.error("[story.memory.pipeline_failed]", error);
    }
  }

  function handleComposerKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (
      event.key !== "Enter" ||
      event.shiftKey ||
      event.nativeEvent.isComposing
    ) {
      return;
    }

    if (!playerText.trim() || isGenerating) {
      return;
    }

    event.preventDefault();
    event.currentTarget.form?.requestSubmit();
  }

  async function submitPlayerAction(
    actionText: string,
    options?: { clearComposer?: boolean }
  ) {
    if (!session) {
      return;
    }

    const trimmed = actionText.trim();

    if (!trimmed || isGenerating) {
      return;
    }

    const turnIndex = turns.length + 1;
    const turnId = createClientTurnId(turnIndex);

    const recentTurns = turns.slice(-10).map((turn) => ({
      playerText: turn.playerText,
      narratorText: turn.narratorText,
    }));

    const memoryContext = assembleStoryTurnContext({
      session,
      entities,
      campaignSummary,
      chunkSummaries,
      playerText: trimmed,
      recentTurns,
    });

    setRequestState({ status: "loading" });

    if (options?.clearComposer ?? true) {
      setPlayerText("");
    }

    shouldScrollToActiveTurnRef.current = true;

    setActivePlayerText(trimmed);
    setActiveNarration("");

    try {
      const response = await fetch("/api/story/turn", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          sessionId: session.id,
          premise: session.premise,
          genre: session.genre,
          playerText: trimmed,
          recentTurns,
          memoryContext,
        }),
      });

      if (!response.ok) {
        throw new Error(await readErrorMessage(response));
      }

      if (!response.body) {
        throw new Error("The story returned an empty response.");
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();

      let buffer = "";
      let fullNarration = "";

      function handleEvent(event: StoryTurnStreamEvent) {
        if (event.type === "narration_delta") {
          fullNarration += event.text;
          setActiveNarration(fullNarration);
        }
      }

      while (true) {
        const { done, value } = await reader.read();

        if (done) {
          break;
        }

        buffer += decoder.decode(value, { stream: true });

        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";

        for (const line of lines) {
          const trimmedLine = line.trim();

          if (!trimmedLine) {
            continue;
          }

          const event = parseStreamEvent(trimmedLine);

          if (event) {
            handleEvent(event);
          }
        }
      }

      const trailingLine = buffer.trim();

      if (trailingLine) {
        const event = parseStreamEvent(trailingLine);

        if (event) {
          handleEvent(event);
        }
      }

      const finalNarration = fullNarration.trim();

      if (!finalNarration) {
        throw new Error("The story returned an empty response.");
      }

      const now = Date.now();

      const persistedTurn: StoryTurn = {
        id: turnId,
        sessionId: session.id,
        index: turnIndex,
        playerText: trimmed,
        narratorText: finalNarration,
        createdAt: now,
        updatedAt: now,
      };

      const nextTurns = saveStoryTurn(persistedTurn).map(toLocalTurn);

      setTurns(nextTurns);
      setActivePlayerText("");
      setActiveNarration("");
      setRequestState({ status: "idle" });

      void maybeCreateChunkSummaryAndUpdateMemory({
        summarySession: session,
        nextTurns,
        completedTurnIndex: turnIndex,
      });
    } catch (error) {
      if (options?.clearComposer ?? true) {
        setPlayerText(trimmed === CONTINUE_ACTION ? "" : trimmed);
      }

      setActivePlayerText("");
      setActiveNarration("");
      setRequestState({
        status: "error",
        message:
          error instanceof Error
            ? error.message
            : "Something went wrong while continuing the story.",
      });
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await submitPlayerAction(playerText);
  }

  async function handleContinueClick() {
    await submitPlayerAction(CONTINUE_ACTION, {
      clearComposer: false,
    });
  }

  if (!session) {
    return (
      <main className="flex min-h-[100dvh] items-center justify-center bg-zinc-950 px-5 py-8 text-zinc-50">
        <div className="w-full max-w-md rounded-3xl border border-zinc-800 bg-zinc-900/70 p-8">
          <p className="text-sm uppercase tracking-[0.3em] text-zinc-500">
            Missing story
          </p>

          <h1 className="mt-3 text-3xl font-semibold">Story not found</h1>

          <Link
            href="/play"
            className="mt-6 inline-flex min-h-12 items-center rounded-full bg-zinc-50 px-5 py-3 text-sm font-medium text-zinc-950 transition hover:bg-zinc-200"
          >
            Back to stories
          </Link>
        </div>
      </main>
    );
  }

  const shouldShowPremise = turns.length === 0 && !activePlayerText;

  return (
    <main className="h-[100dvh] overflow-hidden bg-zinc-950 text-zinc-50">
      <div className="mx-auto flex h-full max-w-4xl flex-col">
        <header className="shrink-0 border-b border-zinc-800 bg-zinc-950/95 px-4 py-3 sm:px-6 sm:py-4">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-xs uppercase tracking-[0.28em] text-zinc-500">
                Playing
              </p>

              <h1 className="mt-1 truncate text-lg font-semibold tracking-tight sm:text-2xl">
                {session.title}
              </h1>

              <p className="mt-1 text-xs capitalize text-zinc-500">
                {session.genre}
              </p>
            </div>

            <div className="flex shrink-0 items-center gap-2">
              <button
                type="button"
                onClick={() => setIsWorldOpen((current) => !current)}
                className="min-h-10 rounded-full border border-zinc-800 px-4 py-2 text-sm text-zinc-300 transition hover:border-zinc-600 hover:text-zinc-50"
              >
                World
              </button>

              <Link
                href="/play"
                className="min-h-10 rounded-full border border-zinc-800 px-4 py-2 text-sm text-zinc-300 transition hover:border-zinc-600 hover:text-zinc-50"
              >
                Stories
              </Link>
            </div>
          </div>
        </header>

        <div
          ref={storyLogRef}
          className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-5 sm:px-6"
        >
          <div className="mx-auto flex max-w-3xl flex-col gap-6 pb-2">
            {shouldShowPremise ? (
              <section className="rounded-3xl border border-zinc-800 bg-zinc-900/60 p-5">
                <p className="text-xs uppercase tracking-[0.25em] text-zinc-600">
                  Premise
                </p>

                <p className="mt-3 text-sm leading-6 text-zinc-300">
                  {session.premise}
                </p>
              </section>
            ) : null}

            {turns.length === 0 && !activePlayerText ? (
              <div className="rounded-3xl border border-dashed border-zinc-800 bg-zinc-900/40 p-6">
                <EmptyStateText>What do you do first?</EmptyStateText>
              </div>
            ) : null}

            {turns.map((turn) => (
              <StoryTurnCard key={turn.id} turn={turn} />
            ))}

            {activePlayerText ? (
              <div ref={activeTurnRef}>
                <ActiveTurnCard
                  playerText={activePlayerText}
                  narration={activeNarration}
                />
              </div>
            ) : null}
          </div>
        </div>

        {requestState.status === "error" ? (
          <div className="shrink-0 border-t border-red-900/60 bg-red-950/30 px-4 py-3 text-sm text-red-200 sm:px-6">
            {requestState.message}
          </div>
        ) : null}

        <form
          onSubmit={handleSubmit}
          className="shrink-0 border-t border-zinc-800 bg-zinc-950/95 p-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] sm:p-4"
        >
          <div className="mx-auto flex max-w-3xl items-end gap-2 sm:gap-3">
            <label className="sr-only" htmlFor="story-action">
              What do you do?
            </label>

            <textarea
              id="story-action"
              value={playerText}
              onChange={(event) => setPlayerText(event.target.value)}
              onKeyDown={handleComposerKeyDown}
              placeholder="What do you do?"
              disabled={isGenerating}
              rows={1}
              className="max-h-32 min-h-12 min-w-0 flex-1 resize-none rounded-3xl border border-zinc-800 bg-zinc-900 px-5 py-3 text-base leading-6 text-zinc-100 outline-none transition placeholder:text-zinc-600 focus:border-zinc-500 disabled:cursor-not-allowed disabled:opacity-50 sm:text-sm"
            />

            <button
              type="button"
              onClick={handleContinueClick}
              disabled={!canContinue}
              className="hidden h-12 rounded-full border border-zinc-700 px-5 text-sm font-medium text-zinc-200 transition hover:border-zinc-500 hover:text-zinc-50 disabled:cursor-not-allowed disabled:opacity-40 sm:inline-flex sm:items-center"
            >
              Continue
            </button>

            <button
              type="submit"
              disabled={!playerText.trim() || isGenerating}
              className="h-12 shrink-0 rounded-full bg-zinc-50 px-5 text-sm font-medium text-zinc-950 transition hover:bg-zinc-200 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {isGenerating ? "Writing..." : "Send"}
            </button>
          </div>

          <div className="mx-auto mt-2 flex max-w-3xl items-center justify-between gap-3 px-1 text-xs text-zinc-600">
            <span>{isGenerating ? "Writing..." : "Enter to send"}</span>

            <button
              type="button"
              onClick={handleContinueClick}
              disabled={!canContinue}
              className="min-h-8 text-xs text-zinc-400 underline-offset-4 transition hover:text-zinc-100 hover:underline disabled:cursor-not-allowed disabled:text-zinc-700 disabled:no-underline sm:hidden"
            >
              Continue
            </button>
          </div>
        </form>
      </div>

      {isWorldOpen ? (
        <WorldPanel
          session={session}
          entities={entities}
          campaignSummary={campaignSummary}
          onClose={() => setIsWorldOpen(false)}
        />
      ) : null}
    </main>
  );
}