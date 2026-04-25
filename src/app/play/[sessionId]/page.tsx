"use client";

import type { FormEvent, ReactNode } from "react";
import { useMemo, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import type {
  StoryCampaignSummary,
  StoryCampaignSummaryResponse,
  StoryChunkSummary,
  StoryChunkSummaryResponse,
  StoryRecentTurn,
  StorySession,
  StoryStatePatch,
  StoryTurnStreamEvent,
  WorldEntity,
} from "@/lib/story/types";
import { assembleStoryTurnContext } from "@/lib/story/contextAssembly";
import {
  applyEntityMemoryFromStatePatch,
  applyStatePatchToStorySession,
  getStoryCampaignSummary,
  getStoryChunkSummaries,
  getStorySession,
  getWorldEntities,
  saveStoryCampaignSummary,
  saveStoryChunkSummary,
} from "@/lib/story/storyStorage";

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

async function readErrorMessage(response: Response) {
  try {
    const json = await response.json();

    if (typeof json?.error?.message === "string") {
      return json.error.message;
    }
  } catch {
    // Response may not be JSON. Naturally, the universe resists structure.
  }

  return "The narrator failed to respond.";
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
    return <p className="mt-2 text-sm text-zinc-600">None yet</p>;
  }

  return (
    <ul className="mt-2 flex flex-col gap-2">
      {items.map((item) => (
        <li
          key={item}
          className="rounded-xl border border-zinc-800 bg-zinc-950/60 px-3 py-2 text-sm text-zinc-200"
        >
          {item}
        </li>
      ))}
    </ul>
  );
}

function EntityCard({ entity }: { entity: WorldEntity }) {
  const recentFacts = entity.facts.slice(-2);

  return (
    <article className="rounded-2xl border border-zinc-800 bg-zinc-950/60 p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-zinc-100">
            {entity.name}
          </h3>

          <p className="mt-1 text-xs capitalize text-zinc-500">
            {entity.type}
          </p>
        </div>

        {typeof entity.lastSeenTurnIndex === "number" ? (
          <span className="rounded-full border border-zinc-800 px-2 py-1 text-[11px] text-zinc-500">
            Turn {entity.lastSeenTurnIndex}
          </span>
        ) : null}
      </div>

      {entity.shortDescription ? (
        <p className="mt-3 text-xs leading-5 text-zinc-400">
          {entity.shortDescription}
        </p>
      ) : null}

      {entity.aliases.length > 0 ? (
        <p className="mt-3 text-xs leading-5 text-zinc-500">
          Also known as: {entity.aliases.join(", ")}
        </p>
      ) : null}

      {recentFacts.length > 0 ? (
        <ul className="mt-3 flex flex-col gap-2">
          {recentFacts.map((fact) => (
            <li key={fact.id} className="text-xs leading-5 text-zinc-400">
              <span className="text-zinc-600">•</span> [{fact.kind}] {fact.text}
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-3 text-xs text-zinc-600">No facts yet</p>
      )}
    </article>
  );
}

function ChunkSummaryCard({ chunk }: { chunk: StoryChunkSummary }) {
  return (
    <article className="rounded-2xl border border-zinc-800 bg-zinc-950/60 p-4">
      <p className="text-xs uppercase tracking-[0.2em] text-zinc-600">
        Turns {chunk.turnStartIndex}-{chunk.turnEndIndex}
      </p>

      <p className="mt-3 text-xs leading-5 text-zinc-300">{chunk.summary}</p>

      {chunk.keyEvents.length > 0 ? (
        <p className="mt-3 text-xs leading-5 text-zinc-500">
          Events: {chunk.keyEvents.join("; ")}
        </p>
      ) : null}

      {chunk.importantEntities.length > 0 ? (
        <p className="mt-2 text-xs leading-5 text-zinc-500">
          Entities: {chunk.importantEntities.join("; ")}
        </p>
      ) : null}

      {chunk.unresolvedThreads.length > 0 ? (
        <p className="mt-2 text-xs leading-5 text-zinc-500">
          Open: {chunk.unresolvedThreads.join("; ")}
        </p>
      ) : null}
    </article>
  );
}

function CampaignSummaryCard({
  campaignSummary,
}: {
  campaignSummary: StoryCampaignSummary;
}) {
  return (
    <article className="mt-3 rounded-2xl border border-zinc-800 bg-zinc-950/60 p-4">
      <p className="text-xs uppercase tracking-[0.2em] text-zinc-600">
        Covered through turn {campaignSummary.lastCoveredTurnIndex}
      </p>

      <p className="mt-3 text-xs leading-5 text-zinc-300">
        {campaignSummary.summary}
      </p>

      {campaignSummary.majorEvents.length > 0 ? (
        <p className="mt-3 text-xs leading-5 text-zinc-500">
          Major events: {campaignSummary.majorEvents.join("; ")}
        </p>
      ) : null}

      {campaignSummary.unresolvedThreads.length > 0 ? (
        <p className="mt-2 text-xs leading-5 text-zinc-500">
          Open threads: {campaignSummary.unresolvedThreads.join("; ")}
        </p>
      ) : null}
    </article>
  );
}

export default function StorySessionPage() {
  const params = useParams<{ sessionId: string }>();

  const initialSession = useMemo(() => {
    return getStorySession(params.sessionId);
  }, [params.sessionId]);

  const initialEntities = useMemo(() => {
    return getWorldEntities(params.sessionId);
  }, [params.sessionId]);

  const initialSummaries = useMemo(() => {
    return getStoryChunkSummaries(params.sessionId);
  }, [params.sessionId]);

  const initialCampaignSummary = useMemo(() => {
    return getStoryCampaignSummary(params.sessionId);
  }, [params.sessionId]);

  const [session, setSession] = useState<StorySession | null>(initialSession);
  const [entities, setEntities] = useState<WorldEntity[]>(initialEntities);
  const [chunkSummaries, setChunkSummaries] =
    useState<StoryChunkSummary[]>(initialSummaries);
  const [campaignSummary, setCampaignSummary] =
    useState<StoryCampaignSummary | null>(initialCampaignSummary);

  const [playerText, setPlayerText] = useState("");
  const [turns, setTurns] = useState<LocalTurn[]>([]);
  const [activePlayerText, setActivePlayerText] = useState("");
  const [activeNarration, setActiveNarration] = useState("");
  const [activeStatePatch, setActiveStatePatch] =
    useState<StoryStatePatch | null>(null);
  const [activePatchError, setActivePatchError] = useState("");
  const [requestState, setRequestState] = useState<TurnRequestState>({
    status: "idle",
  });

  async function updateCampaignSummary(input: {
    summarySession: StorySession;
    chunkSummary: StoryChunkSummary;
  }) {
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
        return;
      }

      const data = json as StoryCampaignSummaryResponse;

      const saved = saveStoryCampaignSummary(data.campaignSummary);
      setCampaignSummary(saved);
    } catch (error) {
      console.error("[story.summary.campaign_failed]", error);
    }
  }

  async function maybeCreateChunkSummary(input: {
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
      const response = await fetch("/api/story/summary/chunk", {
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

      const json = await response.json();

      if (!response.ok || !json?.ok) {
        console.error("[story.summary.chunk_failed]", json);
        return;
      }

      const data = json as StoryChunkSummaryResponse;

      const summaries = saveStoryChunkSummary(data.summary);
      setChunkSummaries(summaries);

      await updateCampaignSummary({
        summarySession: input.summarySession,
        chunkSummary: data.summary,
      });
    } catch (error) {
      console.error("[story.summary.chunk_failed]", error);
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!session) {
      return;
    }

    const trimmed = playerText.trim();

    if (!trimmed || requestState.status === "loading") {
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
      playerText: trimmed,
      recentTurns,
    });

    setRequestState({ status: "loading" });
    setPlayerText("");
    setActivePlayerText(trimmed);
    setActiveNarration("");
    setActiveStatePatch(null);
    setActivePatchError("");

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
        throw new Error("The narrator returned an empty stream.");
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();

      let buffer = "";
      let fullNarration = "";
      let finalStatePatch: StoryStatePatch | undefined;
      let finalPatchError = "";

      function handleEvent(event: StoryTurnStreamEvent) {
        if (event.type === "narration_delta") {
          fullNarration += event.text;
          setActiveNarration(fullNarration);
          return;
        }

        if (event.type === "state_patch") {
          if (event.statePatch) {
            finalStatePatch = event.statePatch;
            setActiveStatePatch(event.statePatch);
          }

          if (event.parseError) {
            finalPatchError = event.parseError;
            setActivePatchError(event.parseError);
          }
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
        throw new Error("The narrator returned an empty response.");
      }

      let statePatchApplied = false;
      let latestSession = session;

      if (finalStatePatch) {
        const updatedSession = applyStatePatchToStorySession({
          sessionId: session.id,
          statePatch: finalStatePatch,
        });

        if (updatedSession) {
          latestSession = updatedSession;
          setSession(updatedSession);
          statePatchApplied = true;
        }

        const entityMemoryResult = applyEntityMemoryFromStatePatch({
          sessionId: session.id,
          statePatch: finalStatePatch,
          turnId,
          turnIndex,
        });

        if (entityMemoryResult.session) {
          latestSession = entityMemoryResult.session;
          setSession(entityMemoryResult.session);
        }

        setEntities(entityMemoryResult.entities);
      }

      const completedTurn: LocalTurn = {
        id: turnId,
        index: turnIndex,
        playerText: trimmed,
        narratorText: finalNarration,
        ...(finalStatePatch ? { statePatch: finalStatePatch } : {}),
        ...(finalPatchError ? { statePatchParseError: finalPatchError } : {}),
        statePatchApplied,
      };

      const nextTurns = [...turns, completedTurn];

      setTurns(nextTurns);

      await maybeCreateChunkSummary({
        summarySession: latestSession,
        nextTurns,
        completedTurnIndex: turnIndex,
      });

      setActivePlayerText("");
      setActiveNarration("");
      setActiveStatePatch(null);
      setActivePatchError("");
      setRequestState({ status: "idle" });
    } catch (error) {
      setPlayerText(trimmed);
      setActivePlayerText("");
      setActiveNarration("");
      setActiveStatePatch(null);
      setActivePatchError("");
      setRequestState({
        status: "error",
        message:
          error instanceof Error
            ? error.message
            : "Something went wrong while continuing the story.",
      });
    }
  }

  if (!session) {
    return (
      <main className="min-h-screen bg-zinc-950 px-5 py-8 text-zinc-50">
        <div className="mx-auto max-w-3xl rounded-3xl border border-zinc-800 bg-zinc-900/70 p-8">
          <p className="text-sm uppercase tracking-[0.3em] text-zinc-500">
            Missing story
          </p>

          <h1 className="mt-3 text-3xl font-semibold">Story not found</h1>

          <p className="mt-3 text-sm leading-6 text-zinc-400">
            This story session does not exist in local storage.
          </p>

          <Link
            href="/play"
            className="mt-6 inline-flex rounded-full bg-zinc-50 px-5 py-3 text-sm font-medium text-zinc-950 transition hover:bg-zinc-200"
          >
            Back to play
          </Link>
        </div>
      </main>
    );
  }

  const isGenerating = requestState.status === "loading";
  const inventory = session.playerStatus.inventory;
  const conditions = session.playerStatus.conditions;
  const openThreads = session.openThreads;

  return (
    <main className="min-h-screen bg-zinc-950 px-5 py-8 text-zinc-50">
      <div className="mx-auto grid max-w-6xl gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
        <section className="flex min-h-[calc(100vh-4rem)] flex-col rounded-3xl border border-zinc-800 bg-zinc-900/70 p-6 shadow-2xl">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <p className="text-sm uppercase tracking-[0.3em] text-zinc-500">
                Story session
              </p>

              <h1 className="mt-3 text-3xl font-semibold tracking-tight">
                {session.title}
              </h1>

              <p className="mt-2 text-sm capitalize text-zinc-500">
                {session.genre}
              </p>
            </div>

            <Link
              href="/play"
              className="rounded-full border border-zinc-800 px-4 py-2 text-sm text-zinc-300 transition hover:border-zinc-600 hover:text-zinc-50"
            >
              All stories
            </Link>
          </div>

          <div className="mt-6 rounded-2xl border border-zinc-800 bg-zinc-950/60 p-5">
            <p className="text-xs uppercase tracking-[0.25em] text-zinc-600">
              Premise
            </p>

            <p className="mt-3 text-sm leading-6 text-zinc-200">
              {session.premise}
            </p>
          </div>

          <div className="mt-6 flex flex-1 flex-col gap-4 overflow-y-auto rounded-2xl border border-zinc-800 bg-zinc-950/40 p-5">
            {turns.length === 0 && !activePlayerText ? (
              <EmptyStateText>
                No turns yet. Type your first action below. The narrator will
                attempt to make meaning out of it, because apparently even
                fictional chaos deserves middleware.
              </EmptyStateText>
            ) : null}

            {turns.map((turn) => (
              <article key={turn.id} className="flex flex-col gap-3">
                <div className="rounded-2xl border border-zinc-800 bg-zinc-900/80 p-4">
                  <p className="text-xs uppercase tracking-[0.25em] text-zinc-600">
                    You
                  </p>
                  <p className="mt-2 text-sm leading-6 text-zinc-100">
                    {turn.playerText}
                  </p>
                </div>

                <div className="rounded-2xl border border-zinc-800 bg-zinc-950/80 p-4">
                  <p className="text-xs uppercase tracking-[0.25em] text-zinc-600">
                    Narrator
                  </p>
                  <p className="mt-2 whitespace-pre-wrap text-sm leading-6 text-zinc-200">
                    {turn.narratorText}
                  </p>
                </div>

                {turn.statePatchParseError ? (
                  <div className="rounded-2xl border border-amber-900/70 bg-amber-950/20 p-4 text-xs leading-5 text-amber-200">
                    State patch failed to parse, but narration was saved.
                  </div>
                ) : null}
              </article>
            ))}

            {activePlayerText ? (
              <article className="flex flex-col gap-3">
                <div className="rounded-2xl border border-zinc-800 bg-zinc-900/80 p-4">
                  <p className="text-xs uppercase tracking-[0.25em] text-zinc-600">
                    You
                  </p>
                  <p className="mt-2 text-sm leading-6 text-zinc-100">
                    {activePlayerText}
                  </p>
                </div>

                <div className="rounded-2xl border border-zinc-800 bg-zinc-950/80 p-4">
                  <p className="text-xs uppercase tracking-[0.25em] text-zinc-600">
                    Narrator
                  </p>

                  {activeNarration ? (
                    <p className="mt-2 whitespace-pre-wrap text-sm leading-6 text-zinc-200">
                      {activeNarration}
                    </p>
                  ) : (
                    <p className="mt-2 text-sm leading-6 text-zinc-500">
                      The narrator is gathering dramatic fog.
                    </p>
                  )}
                </div>

                {activeStatePatch || activePatchError ? (
                  <div className="rounded-2xl border border-zinc-800 bg-zinc-950/70 p-4">
                    <p className="text-xs uppercase tracking-[0.25em] text-zinc-600">
                      State patch
                    </p>

                    {activeStatePatch ? (
                      <pre className="mt-3 overflow-auto whitespace-pre-wrap text-xs leading-5 text-zinc-300">
                        {JSON.stringify(activeStatePatch, null, 2)}
                      </pre>
                    ) : (
                      <p className="mt-2 text-xs leading-5 text-amber-200">
                        Patch parse failed. Narration can still continue.
                      </p>
                    )}
                  </div>
                ) : null}
              </article>
            ) : null}
          </div>

          {requestState.status === "error" ? (
            <div className="mt-4 rounded-2xl border border-red-900/70 bg-red-950/30 p-4 text-sm text-red-200">
              {requestState.message}
            </div>
          ) : null}

          <form onSubmit={handleSubmit} className="mt-4 flex gap-3">
            <input
              value={playerText}
              onChange={(event) => setPlayerText(event.target.value)}
              placeholder="What do you do?"
              disabled={isGenerating}
              className="min-w-0 flex-1 rounded-full border border-zinc-800 bg-zinc-950 px-5 py-3 text-sm text-zinc-100 outline-none transition placeholder:text-zinc-600 focus:border-zinc-500 disabled:cursor-not-allowed disabled:opacity-50"
            />

            <button
              type="submit"
              disabled={!playerText.trim() || isGenerating}
              className="rounded-full bg-zinc-50 px-5 py-3 text-sm font-medium text-zinc-950 transition hover:bg-zinc-200 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {isGenerating ? "Writing..." : "Send"}
            </button>
          </form>
        </section>

        <aside className="rounded-3xl border border-zinc-800 bg-zinc-900/70 p-6">
          <h2 className="text-lg font-semibold">World state</h2>

          <div className="mt-5 flex flex-col gap-6">
            <section>
              <p className="text-xs uppercase tracking-[0.25em] text-zinc-600">
                Location
              </p>

              <p className="mt-2 text-sm text-zinc-200">
                {session.currentLocationName || "Unknown"}
              </p>
            </section>

            <section>
              <p className="text-xs uppercase tracking-[0.25em] text-zinc-600">
                Status
              </p>

              <p className="mt-2 text-sm leading-6 text-zinc-200">
                {session.playerStatus.summary}
              </p>
            </section>

            <section>
              <p className="text-xs uppercase tracking-[0.25em] text-zinc-600">
                Inventory
              </p>

              <StateList items={inventory} />
            </section>

            <section>
              <p className="text-xs uppercase tracking-[0.25em] text-zinc-600">
                Conditions
              </p>

              <StateList items={conditions} />
            </section>

            <section>
              <p className="text-xs uppercase tracking-[0.25em] text-zinc-600">
                Open threads
              </p>

              <StateList items={openThreads} />
            </section>

            <section>
              <p className="text-xs uppercase tracking-[0.25em] text-zinc-600">
                Campaign summary
              </p>

              {!campaignSummary ? (
                <p className="mt-2 text-sm leading-6 text-zinc-600">
                  None yet. It updates after the first 5-turn chunk summary,
                  because even pretend worlds need minutes.
                </p>
              ) : (
                <CampaignSummaryCard campaignSummary={campaignSummary} />
              )}
            </section>

            <section>
              <p className="text-xs uppercase tracking-[0.25em] text-zinc-600">
                Chunk summaries
              </p>

              {chunkSummaries.length === 0 ? (
                <p className="mt-2 text-sm leading-6 text-zinc-600">
                  None yet. A summary appears every 5 turns, because apparently
                  stories now need compression middleware.
                </p>
              ) : (
                <div className="mt-3 flex flex-col gap-3">
                  {chunkSummaries.map((chunk) => (
                    <ChunkSummaryCard key={chunk.id} chunk={chunk} />
                  ))}
                </div>
              )}
            </section>

            <section>
              <p className="text-xs uppercase tracking-[0.25em] text-zinc-600">
                Known entities
              </p>

              {entities.length === 0 ? (
                <p className="mt-2 text-sm leading-6 text-zinc-600">
                  None yet. The world has not learned any nouns, tragic but
                  recoverable.
                </p>
              ) : (
                <div className="mt-3 flex flex-col gap-3">
                  {entities.map((entity) => (
                    <EntityCard key={entity.id} entity={entity} />
                  ))}
                </div>
              )}
            </section>

            <section className="rounded-2xl border border-zinc-800 bg-zinc-950/60 p-4">
              <p className="text-xs uppercase tracking-[0.25em] text-zinc-600">
                Patch status
              </p>

              <p className="mt-2 text-sm text-zinc-200">
                {activeStatePatch
                  ? "Parsed, waiting to apply"
                  : activePatchError
                    ? "Failed safely"
                    : isGenerating
                      ? "Waiting"
                      : "Ready"}
              </p>
            </section>
          </div>
        </aside>
      </div>
    </main>
  );
}