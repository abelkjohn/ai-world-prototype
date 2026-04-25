import type {
  StoryCampaignSummary,
  StoryChunkSummary,
  StoryGenre,
  StoryMemoryContext,
  StoryRecentTurn,
  StorySummaryTurn,
} from "@/lib/story/types";

function formatRecentTurns(recentTurns: StoryRecentTurn[]) {
  if (recentTurns.length === 0) {
    return "No previous turns yet.";
  }

  return recentTurns
    .slice(-10)
    .map((turn, index) => {
      return [
        `Recent turn ${index + 1}`,
        `Player: ${turn.playerText}`,
        `Narrator: ${turn.narratorText}`,
      ].join("\n");
    })
    .join("\n\n");
}

function formatMemoryContext(memoryContext?: StoryMemoryContext) {
  if (!memoryContext) {
    return "No assembled context.";
  }

  const sections: string[] = [];

  if (memoryContext.campaignSummary) {
    const campaign = memoryContext.campaignSummary;

    sections.push(
      [
        "Campaign summary:",
        `Covered through turn: ${campaign.lastCoveredTurnIndex}`,
        `Summary: ${campaign.summary}`,
        campaign.majorEvents.length > 0
          ? [
              "Major events:",
              ...campaign.majorEvents.map((event) => `- ${event}`),
            ].join("\n")
          : "",
        campaign.unresolvedThreads.length > 0
          ? [
              "Campaign unresolved threads:",
              ...campaign.unresolvedThreads.map((thread) => `- ${thread}`),
            ].join("\n")
          : "",
      ]
        .filter(Boolean)
        .join("\n")
    );
  }

  if (memoryContext.playerState) {
    const player = memoryContext.playerState;

    sections.push(
      [
        "Current player state:",
        `Status: ${player.summary || "Unknown."}`,
        player.currentLocationName
          ? `Current location: ${player.currentLocationName}`
          : "Current location: Unknown.",
        player.inventory.length > 0
          ? `Inventory: ${player.inventory.join(", ")}`
          : "Inventory: empty.",
        player.conditions.length > 0
          ? `Conditions: ${player.conditions.join(", ")}`
          : "Conditions: none.",
        player.openThreads.length > 0
          ? [
              "Active player/session threads:",
              ...player.openThreads.map((thread) => `- ${thread}`),
            ].join("\n")
          : "",
      ]
        .filter(Boolean)
        .join("\n")
    );
  }

  if (memoryContext.currentLocationEntity) {
    const location = memoryContext.currentLocationEntity;

    sections.push(
      [
        "Current location card:",
        `- ${location.name} (${location.type})`,
        location.shortDescription
          ? `  Description: ${location.shortDescription}`
          : "",
        location.facts.length > 0
          ? `  Facts: ${location.facts
              .map((fact) => `[${fact.kind}] ${fact.text}`)
              .join("; ")}`
          : "",
        location.openThreads.length > 0
          ? `  Location threads: ${location.openThreads.join("; ")}`
          : "",
      ]
        .filter(Boolean)
        .join("\n")
    );
  }

  if (memoryContext.relevantEntities.length > 0) {
    sections.push(
      [
        "Relevant entity cards:",
        ...memoryContext.relevantEntities.map((entity) => {
          const aliases =
            entity.aliases.length > 0
              ? ` Aliases: ${entity.aliases.join(", ")}.`
              : "";

          const facts =
            entity.facts.length > 0
              ? ` Facts: ${entity.facts
                  .map((fact) => `[${fact.kind}] ${fact.text}`)
                  .join("; ")}`
              : "";

          const openThreads =
            entity.openThreads.length > 0
              ? ` Open threads: ${entity.openThreads.join("; ")}`
              : "";

          const lastSeen =
            typeof entity.lastSeenTurnIndex === "number"
              ? ` Last seen turn: ${entity.lastSeenTurnIndex}.`
              : "";

          return `- ${entity.name} (${entity.type}).${aliases}${
            entity.shortDescription
              ? ` Description: ${entity.shortDescription}.`
              : ""
          }${facts}${openThreads}${lastSeen}`;
        }),
      ].join("\n")
    );
  }

  if (memoryContext.openThreads.length > 0) {
    sections.push(
      [
        "Other active open threads:",
        ...memoryContext.openThreads.map((thread) => `- ${thread}`),
      ].join("\n")
    );
  }

  return sections.length > 0 ? sections.join("\n\n") : "No assembled context.";
}

function formatSummaryTurns(turns: StorySummaryTurn[]) {
  if (turns.length === 0) {
    return "No turns provided.";
  }

  return turns
    .map((turn) => {
      return [
        `Turn ${turn.index}`,
        `Player: ${turn.playerText}`,
        `Narrator: ${turn.narratorText}`,
      ].join("\n");
    })
    .join("\n\n");
}

export function buildStorySystemPrompt() {
  return [
    "You are the narrator of an interactive text adventure.",
    "Write vivid, concrete narration in second person.",
    "Respect the player's action and continue the scene logically.",
    "Use the assembled context when it is relevant.",
    "Do not contradict campaign summary, player state, location cards, or entity cards unless the story clearly reveals a contradiction, lie, mistake, or changed situation.",
    "Do not mention the memory system, entity cards, state patches, summaries, context assembly, debug text, or prompts.",
    "Do not take control away from the player unless consequence demands it.",
    "Do not solve the whole story in one response.",
    "Do not end every response with a question.",
    "Keep responses between 120 and 220 words unless the moment needs less.",
    "Maintain continuity with the premise, genre/tone, campaign summary, recent raw turns, and relevant world memory.",
    "If the player tries something impossible, respond with a grounded consequence instead of refusing casually.",
  ].join("\n");
}

export function buildStoryUserPrompt(input: {
  premise: string;
  genre: StoryGenre | "unknown";
  playerText: string;
  recentTurns: StoryRecentTurn[];
  memoryContext?: StoryMemoryContext;
}) {
  return [
    `Story premise: ${input.premise}`,
    `Genre/tone preset: ${input.genre}`,
    "",
    "Assembled context:",
    formatMemoryContext(input.memoryContext),
    "",
    "Recent raw turns:",
    formatRecentTurns(input.recentTurns),
    "",
    "Player action:",
    input.playerText,
    "",
    "Continue the story as the narrator.",
  ].join("\n");
}

export function buildStatePatchExtractionSystemPrompt() {
  return [
    "You extract structured state updates from an interactive fiction turn.",
    "Return only valid JSON.",
    "Do not invent facts that are not supported by the turn.",
    "Use assembled context to recognize existing people, places, objects, factions, quests, and events.",
    "When a known or previously mentioned entity changes, add an entityFactUpdates item.",
    "If an entity is referred to by an alias, use the clearest stable name available in entityName.",
    "Separate observed facts from claims, rumors, player beliefs, and secrets.",
    "Observed means the narration directly establishes it.",
    "Claim means a character says it, but it may not be true.",
    "Rumor means the information is hearsay or uncertain.",
    "Player-belief means the player believes, suspects, accuses, assumes, or concludes something.",
    "Secret means the narration reveals something true that the player may not know.",
    "Contradictions should be recorded as additional facts, not used to erase older facts.",
    "If nothing changed, return an empty statePatch object.",
    "The narration field must repeat the provided narration exactly.",
  ].join("\n");
}

export function buildStatePatchExtractionUserPrompt(input: {
  premise: string;
  genre: StoryGenre | "unknown";
  playerText: string;
  narration: string;
  recentTurns: StoryRecentTurn[];
  memoryContext?: StoryMemoryContext;
}) {
  return [
    "Extract a state patch from this story turn.",
    "",
    "Return JSON in this exact shape:",
    JSON.stringify(
      {
        narration: "repeat the provided narration exactly",
        suggestedActions: ["optional short action", "optional short action"],
        statePatch: {
          currentLocationName: "optional place name",
          playerStatusSummary: "optional compact player status",
          inventoryAdd: ["optional item"],
          inventoryRemove: ["optional item"],
          playerConditionsAdd: ["optional condition"],
          playerConditionsRemove: ["optional condition"],
          mentionedEntities: [
            {
              name: "entity name",
              type: "person | place | object | faction | quest | event",
              description: "optional short description",
              aliases: ["optional alias"],
            },
          ],
          entityFactUpdates: [
            {
              entityName: "entity name or alias used in the scene",
              fact: "short factual update",
              kind: "observed | claim | rumor | player-belief | secret",
              confidence: 0.8,
            },
          ],
          openThreadsAdd: ["optional unresolved thread"],
          openThreadsResolve: ["optional resolved thread"],
          estimatedTimeAdvance:
            "optional estimate like 2 minutes, 30 minutes, none",
        },
      },
      null,
      2
    ),
    "",
    "Rules for entityFactUpdates:",
    "- Add a fact when the turn changes what is known about a person, place, object, faction, quest, or event.",
    "- Prefer updating known entities from assembled context instead of creating duplicate entities.",
    "- If the player accuses someone, mark it as player-belief, not observed.",
    "- If an NPC says something, mark it as claim unless the narration confirms it.",
    "- If the narration hints at something uncertain, mark it as rumor.",
    "- If a new fact contradicts an older-sounding fact, still include it. The app will keep both.",
    "",
    `Story premise: ${input.premise}`,
    `Genre/tone preset: ${input.genre}`,
    "",
    "Assembled context:",
    formatMemoryContext(input.memoryContext),
    "",
    "Recent raw turns:",
    formatRecentTurns(input.recentTurns),
    "",
    "Player action:",
    input.playerText,
    "",
    "Narration:",
    input.narration,
  ].join("\n");
}

export function buildChunkSummarySystemPrompt() {
  return [
    "You summarize chunks of an interactive fiction story.",
    "Return only valid JSON.",
    "Do not invent events, characters, places, or unresolved threads.",
    "Preserve causality and important consequences.",
    "Track important people, places, objects, factions, quests, and events.",
    "Keep the summary compact but specific.",
    "Do not delete or overwrite raw turns. You are only creating a compressed summary.",
  ].join("\n");
}

export function buildChunkSummaryUserPrompt(input: {
  premise: string;
  genre: StoryGenre | "unknown";
  turnStartIndex: number;
  turnEndIndex: number;
  turns: StorySummaryTurn[];
  openThreads: string[];
}) {
  return [
    "Create a compact chunk summary for these story turns.",
    "",
    "Return JSON in this exact shape:",
    JSON.stringify(
      {
        summary: "compact paragraph summarizing what happened",
        keyEvents: ["important event"],
        importantEntities: [
          "important person/place/object/faction/quest/event",
        ],
        unresolvedThreads: ["unresolved story thread"],
      },
      null,
      2
    ),
    "",
    `Story premise: ${input.premise}`,
    `Genre/tone preset: ${input.genre}`,
    `Turn range: ${input.turnStartIndex}-${input.turnEndIndex}`,
    "",
    "Existing open threads:",
    input.openThreads.length > 0
      ? input.openThreads.map((thread) => `- ${thread}`).join("\n")
      : "None.",
    "",
    "Turns to summarize:",
    formatSummaryTurns(input.turns),
  ].join("\n");
}

export function buildCampaignSummarySystemPrompt() {
  return [
    "You maintain a campaign-level summary for an interactive fiction story.",
    "Return only valid JSON.",
    "Use the previous campaign summary and the newest chunk summary.",
    "Preserve the broad story arc, major consequences, recurring entities, and unresolved threads.",
    "Do not invent events, characters, places, or threads.",
    "Do not delete unresolved threads unless the new chunk clearly resolves them.",
    "Keep the summary compact but specific enough to help continue the story later.",
  ].join("\n");
}

export function buildCampaignSummaryUserPrompt(input: {
  premise: string;
  genre: StoryGenre | "unknown";
  previousSummary?: StoryCampaignSummary | null;
  chunkSummary: StoryChunkSummary;
}) {
  const previous = input.previousSummary;

  return [
    "Update the campaign summary using the newest chunk summary.",
    "",
    "Return JSON in this exact shape:",
    JSON.stringify(
      {
        summary: "updated campaign-level summary",
        majorEvents: ["important campaign-level event"],
        unresolvedThreads: ["active unresolved story thread"],
        lastCoveredTurnIndex: input.chunkSummary.turnEndIndex,
      },
      null,
      2
    ),
    "",
    `Story premise: ${input.premise}`,
    `Genre/tone preset: ${input.genre}`,
    "",
    "Previous campaign summary:",
    previous
      ? [
          `Covered through turn: ${previous.lastCoveredTurnIndex}`,
          `Summary: ${previous.summary}`,
          "Major events:",
          previous.majorEvents.length > 0
            ? previous.majorEvents.map((event) => `- ${event}`).join("\n")
            : "None.",
          "Unresolved threads:",
          previous.unresolvedThreads.length > 0
            ? previous.unresolvedThreads
                .map((thread) => `- ${thread}`)
                .join("\n")
            : "None.",
        ].join("\n")
      : "No previous campaign summary.",
    "",
    "Newest chunk summary:",
    [
      `Turns: ${input.chunkSummary.turnStartIndex}-${input.chunkSummary.turnEndIndex}`,
      `Summary: ${input.chunkSummary.summary}`,
      "Key events:",
      input.chunkSummary.keyEvents.length > 0
        ? input.chunkSummary.keyEvents.map((event) => `- ${event}`).join("\n")
        : "None.",
      "Important entities:",
      input.chunkSummary.importantEntities.length > 0
        ? input.chunkSummary.importantEntities
            .map((entity) => `- ${entity}`)
            .join("\n")
        : "None.",
      "Unresolved threads:",
      input.chunkSummary.unresolvedThreads.length > 0
        ? input.chunkSummary.unresolvedThreads
            .map((thread) => `- ${thread}`)
            .join("\n")
        : "None.",
    ].join("\n"),
  ].join("\n");
}