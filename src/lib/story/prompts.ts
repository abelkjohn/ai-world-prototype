import type {
  StoryGenre,
  StoryMemoryContext,
  StoryRecentTurn,
} from "@/lib/story/types";

function formatRecentTurns(recentTurns: StoryRecentTurn[]) {
  if (recentTurns.length === 0) {
    return "No previous turns yet.";
  }

  return recentTurns
    .slice(-6)
    .map((turn, index) => {
      return [
        `Turn ${index + 1}`,
        `Player: ${turn.playerText}`,
        `Narrator: ${turn.narratorText}`,
      ].join("\n");
    })
    .join("\n\n");
}

function formatMemoryContext(memoryContext?: StoryMemoryContext) {
  if (!memoryContext) {
    return "No retrieved world memory.";
  }

  const sections: string[] = [];

  if (memoryContext.currentLocationEntity) {
    const location = memoryContext.currentLocationEntity;

    sections.push(
      [
        "Current location memory:",
        `- ${location.name} (${location.type})`,
        location.shortDescription
          ? `  Description: ${location.shortDescription}`
          : "",
        location.facts.length > 0
          ? `  Facts: ${location.facts
              .map((fact) => `[${fact.kind}] ${fact.text}`)
              .join("; ")}`
          : "",
      ]
        .filter(Boolean)
        .join("\n")
    );
  }

  if (memoryContext.relevantEntities.length > 0) {
    sections.push(
      [
        "Relevant entity memories:",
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
        "Active open threads:",
        ...memoryContext.openThreads.map((thread) => `- ${thread}`),
      ].join("\n")
    );
  }

  if (memoryContext.retrievalNotes.length > 0) {
    sections.push(
      [
        "Memory retrieval notes:",
        ...memoryContext.retrievalNotes.map((note) => `- ${note}`),
      ].join("\n")
    );
  }

  return sections.length > 0 ? sections.join("\n\n") : "No retrieved world memory.";
}

export function buildStorySystemPrompt() {
  return [
    "You are the narrator of an interactive text adventure.",
    "Write vivid, concrete narration in second person.",
    "Respect the player's action and continue the scene logically.",
    "Use retrieved world memory when it is relevant.",
    "Do not contradict retrieved memory unless the story clearly reveals a contradiction, lie, mistake, or changed situation.",
    "Do not mention the memory system, entity cards, state patches, or prompts.",
    "Do not take control away from the player unless consequence demands it.",
    "Do not solve the whole story in one response.",
    "Do not end every response with a question.",
    "Keep responses between 120 and 220 words unless the moment needs less.",
    "Maintain continuity with the premise, recent turns, and relevant world memory.",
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
    `Genre: ${input.genre}`,
    "",
    "Retrieved world memory:",
    formatMemoryContext(input.memoryContext),
    "",
    "Recent turns:",
    formatRecentTurns(input.recentTurns),
    "",
    "Player's new action:",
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
    "Use retrieved world memory to recognize existing people, places, objects, factions, quests, and events.",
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
          estimatedTimeAdvance: "optional estimate like 2 minutes, 30 minutes, none",
        },
      },
      null,
      2
    ),
    "",
    "Rules for entityFactUpdates:",
    "- Add a fact when the turn changes what is known about a person, place, object, faction, quest, or event.",
    "- Prefer updating known entities from retrieved memory instead of creating duplicate entities.",
    "- If the player accuses someone, mark it as player-belief, not observed.",
    "- If an NPC says something, mark it as claim unless the narration confirms it.",
    "- If the narration hints at something uncertain, mark it as rumor.",
    "- If a new fact contradicts an older-sounding fact, still include it. The app will keep both.",
    "",
    `Story premise: ${input.premise}`,
    `Genre: ${input.genre}`,
    "",
    "Retrieved world memory:",
    formatMemoryContext(input.memoryContext),
    "",
    "Recent turns:",
    formatRecentTurns(input.recentTurns),
    "",
    "Player action:",
    input.playerText,
    "",
    "Narration:",
    input.narration,
  ].join("\n");
}