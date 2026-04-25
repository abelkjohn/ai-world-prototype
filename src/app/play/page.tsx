"use client";

import { FormEvent, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import type { StoryGenre } from "@/lib/story/types";
import { createStorySession, getStorySessions } from "@/lib/story/storyStorage";

const GENRES: { value: StoryGenre; label: string; description: string }[] = [
  {
    value: "fantasy",
    label: "Fantasy",
    description: "Ruins, curses, taverns, suspiciously specific prophecies.",
  },
  {
    value: "sci-fi",
    label: "Sci-fi",
    description: "Stations, strange planets, machines making poor choices.",
  },
  {
    value: "horror",
    label: "Horror",
    description: "Creeping dread, bad doors, worse basements.",
  },
  {
    value: "mystery",
    label: "Mystery",
    description: "Clues, suspects, lies, and people being theatrically evasive.",
  },
  {
    value: "post-apocalyptic",
    label: "Post-apocalyptic",
    description: "Ruins, scarcity, factions, and canned beans with lore.",
  },
];

export default function PlayPage() {
  const router = useRouter();

  const [premise, setPremise] = useState("");
  const [genre, setGenre] = useState<StoryGenre>("fantasy");

  const savedSessions = useMemo(() => getStorySessions(), []);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const trimmedPremise = premise.trim();

    if (!trimmedPremise) {
      return;
    }

    const session = createStorySession({
      premise: trimmedPremise,
      genre,
    });

    router.push(`/play/${session.id}`);
  }

  return (
    <main className="min-h-screen bg-zinc-950 px-5 py-8 text-zinc-50">
      <div className="mx-auto grid max-w-6xl gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
        <section className="rounded-3xl border border-zinc-800 bg-zinc-900/70 p-6 shadow-2xl">
          <p className="text-sm uppercase tracking-[0.3em] text-zinc-500">
            New story
          </p>

          <h1 className="mt-3 text-3xl font-semibold tracking-tight">
            Start an interactive story
          </h1>

          <p className="mt-3 max-w-2xl text-sm leading-6 text-zinc-300">
            Give the world a premise. Keep it small for now. “A thief wakes up
            in a haunted port city” is better than “simulate the entire
            political history of twelve empires,” because apparently we still
            have to run this on computers.
          </p>

          <form onSubmit={handleSubmit} className="mt-8 flex flex-col gap-6">
            <label className="flex flex-col gap-2">
              <span className="text-sm font-medium text-zinc-200">
                Story premise
              </span>

              <textarea
                value={premise}
                onChange={(event) => setPremise(event.target.value)}
                placeholder="Example: I am a courier carrying a sealed letter through a city where nobody casts a shadow."
                className="min-h-36 resize-none rounded-2xl border border-zinc-800 bg-zinc-950/80 px-4 py-3 text-sm leading-6 text-zinc-100 outline-none transition placeholder:text-zinc-600 focus:border-zinc-500"
              />
            </label>

            <div className="flex flex-col gap-3">
              <span className="text-sm font-medium text-zinc-200">Genre</span>

              <div className="grid gap-3 sm:grid-cols-2">
                {GENRES.map((item) => {
                  const selected = item.value === genre;

                  return (
                    <button
                      key={item.value}
                      type="button"
                      onClick={() => setGenre(item.value)}
                      className={[
                        "rounded-2xl border p-4 text-left transition",
                        selected
                          ? "border-zinc-200 bg-zinc-100 text-zinc-950"
                          : "border-zinc-800 bg-zinc-950/60 text-zinc-200 hover:border-zinc-600",
                      ].join(" ")}
                    >
                      <span className="block text-sm font-semibold">
                        {item.label}
                      </span>

                      <span
                        className={[
                          "mt-1 block text-xs leading-5",
                          selected ? "text-zinc-700" : "text-zinc-500",
                        ].join(" ")}
                      >
                        {item.description}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            <button
              type="submit"
              disabled={!premise.trim()}
              className="inline-flex w-fit rounded-full bg-zinc-50 px-5 py-3 text-sm font-medium text-zinc-950 transition hover:bg-zinc-200 disabled:cursor-not-allowed disabled:opacity-40"
            >
              Create story
            </button>
          </form>
        </section>

        <aside className="rounded-3xl border border-zinc-800 bg-zinc-900/70 p-6">
          <h2 className="text-lg font-semibold">Saved stories</h2>

          {savedSessions.length === 0 ? (
            <p className="mt-3 text-sm leading-6 text-zinc-500">
              No saved stories yet. A pristine void. Developers love those
              until users arrive.
            </p>
          ) : (
            <div className="mt-4 flex flex-col gap-3">
              {savedSessions.map((session) => (
                <button
                  key={session.id}
                  type="button"
                  onClick={() => router.push(`/play/${session.id}`)}
                  className="rounded-2xl border border-zinc-800 bg-zinc-950/60 p-4 text-left transition hover:border-zinc-600"
                >
                  <span className="block text-sm font-medium text-zinc-100">
                    {session.title}
                  </span>

                  <span className="mt-1 block text-xs capitalize text-zinc-500">
                    {session.genre}
                  </span>
                </button>
              ))}
            </div>
          )}
        </aside>
      </div>
    </main>
  );
}