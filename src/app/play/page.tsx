"use client";

import type { FormEvent, MouseEvent } from "react";
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { StoryGenre, StorySession } from "@/lib/story/types";
import {
  createStorySession,
  deleteStorySession,
  getStorySessions,
} from "@/lib/story/storyStorage";

const GENRE_PRESETS: {
  value: StoryGenre;
  label: string;
}[] = [
  { value: "fantasy", label: "Fantasy" },
  { value: "sci-fi", label: "Sci-fi" },
  { value: "horror", label: "Horror" },
  { value: "mystery", label: "Mystery" },
  { value: "post-apocalyptic", label: "Post-apocalyptic" },
  { value: "custom", label: "Custom" },
];

function formatUpdatedAt(value: number) {
  if (!Number.isFinite(value)) {
    return "Unknown";
  }

  try {
    return new Intl.DateTimeFormat(undefined, {
      dateStyle: "medium",
      timeStyle: "short",
    }).format(new Date(value));
  } catch {
    return new Date(value).toLocaleString();
  }
}

function sortStories(stories: StorySession[]) {
  return [...stories].sort((a, b) => b.updatedAt - a.updatedAt);
}

function StoryCard({
  story,
  onDelete,
}: {
  story: StorySession;
  onDelete: (story: StorySession) => void;
}) {
  function handleDelete(event: MouseEvent<HTMLButtonElement>) {
    event.preventDefault();
    event.stopPropagation();

    onDelete(story);
  }

  return (
    <article className="relative w-full min-w-0 overflow-hidden rounded-3xl border border-zinc-800 bg-zinc-900/70 transition hover:border-zinc-600 hover:bg-zinc-900">
      <Link
        href={`/play/${story.id}`}
        className="block min-w-0 p-5 pr-20 transition active:scale-[0.99]"
      >
        <div className="min-w-0">
          <h2 className="truncate text-lg font-semibold text-zinc-50">
            {story.title}
          </h2>

          <div className="mt-2 flex min-w-0 flex-col gap-1 sm:flex-row sm:flex-wrap sm:items-center sm:gap-2">
            <span className="w-fit rounded-full border border-zinc-800 px-2.5 py-1 text-xs capitalize text-zinc-400">
              {story.genre}
            </span>

            <span className="min-w-0 truncate text-xs text-zinc-600">
              {formatUpdatedAt(story.updatedAt)}
            </span>
          </div>
        </div>

        <p className="mt-4 line-clamp-2 min-w-0 break-words text-sm leading-6 text-zinc-400">
          {story.premise}
        </p>
      </Link>

      <button
        type="button"
        onClick={handleDelete}
        className="absolute right-4 top-4 min-h-10 shrink-0 rounded-full border border-zinc-800 px-3 py-1.5 text-xs text-zinc-500 transition hover:border-red-800 hover:bg-red-950/30 hover:text-red-200"
        aria-label={`Delete ${story.title}`}
      >
        Delete
      </button>
    </article>
  );
}

function CreateStorySheet({
  premise,
  selectedGenre,
  error,
  onPremiseChange,
  onGenreChange,
  onClose,
  onSubmit,
}: {
  premise: string;
  selectedGenre: StoryGenre;
  error: string;
  onPremiseChange: (value: string) => void;
  onGenreChange: (value: StoryGenre) => void;
  onClose: () => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-end overflow-hidden bg-black/65 p-2 backdrop-blur-sm sm:items-center sm:justify-center sm:p-4">
      <div className="max-h-[92dvh] w-full max-w-xl overflow-y-auto overscroll-contain rounded-3xl border border-zinc-800 bg-zinc-950 p-5 shadow-2xl">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <p className="text-xs uppercase tracking-[0.28em] text-zinc-500">
              New story
            </p>

            <h2 className="mt-2 text-2xl font-semibold text-zinc-50">
              Start playing
            </h2>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="min-h-10 shrink-0 rounded-full border border-zinc-800 px-4 py-2 text-sm text-zinc-400 transition hover:border-zinc-600 hover:text-zinc-50"
          >
            Close
          </button>
        </div>

        <form onSubmit={onSubmit} className="mt-5">
          <label
            htmlFor="story-premise"
            className="text-sm font-medium text-zinc-200"
          >
            Premise
          </label>

          <textarea
            id="story-premise"
            value={premise}
            onChange={(event) => onPremiseChange(event.target.value)}
            placeholder="A city under the sea. A missing name. A door that opens only when no one is watching."
            rows={5}
            className="mt-3 w-full resize-none rounded-3xl border border-zinc-800 bg-zinc-900 px-5 py-4 text-base leading-7 text-zinc-100 outline-none transition placeholder:text-zinc-600 focus:border-zinc-500 sm:text-sm sm:leading-6"
            autoFocus
          />

          <div className="mt-5">
            <p className="text-sm font-medium text-zinc-200">Mode</p>

            <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
              {GENRE_PRESETS.map((genre) => {
                const isSelected = selectedGenre === genre.value;

                return (
                  <button
                    key={genre.value}
                    type="button"
                    onClick={() => onGenreChange(genre.value)}
                    className={[
                      "min-h-12 rounded-2xl border px-4 py-3 text-left text-sm transition active:scale-[0.98]",
                      isSelected
                        ? "border-zinc-200 bg-zinc-100 text-zinc-950"
                        : "border-zinc-800 bg-zinc-900 text-zinc-300 hover:border-zinc-600",
                    ].join(" ")}
                  >
                    {genre.label}
                  </button>
                );
              })}
            </div>
          </div>

          {error ? (
            <p className="mt-4 rounded-2xl border border-red-900/70 bg-red-950/30 px-4 py-3 text-sm text-red-200">
              {error}
            </p>
          ) : null}

          <button
            type="submit"
            className="mt-6 min-h-12 w-full rounded-full bg-zinc-50 px-5 py-3 text-sm font-medium text-zinc-950 transition hover:bg-zinc-200"
          >
            Start new story
          </button>
        </form>
      </div>
    </div>
  );
}

export default function PlayPage() {
  const router = useRouter();

  const initialStories = useMemo(() => {
    return sortStories(getStorySessions());
  }, []);

  const [stories, setStories] = useState<StorySession[]>(initialStories);
  const [isCreating, setIsCreating] = useState(false);
  const [premise, setPremise] = useState("");
  const [selectedGenre, setSelectedGenre] = useState<StoryGenre>("custom");
  const [error, setError] = useState("");

  useEffect(() => {
    if (!isCreating) {
      return;
    }

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, [isCreating]);

  function refreshStories() {
    setStories(sortStories(getStorySessions()));
  }

  function handleOpenCreate() {
    setError("");
    setIsCreating(true);
  }

  function handleCloseCreate() {
    setError("");
    setIsCreating(false);
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const trimmed = premise.trim();

    if (!trimmed) {
      setError("Add a premise first.");
      return;
    }

    setError("");

    const session = createStorySession({
      premise: trimmed,
      genre: selectedGenre,
    });

    refreshStories();
    setPremise("");
    setIsCreating(false);

    router.push(`/play/${session.id}`);
  }

  function handleDeleteStory(story: StorySession) {
    const confirmed = window.confirm(`Delete "${story.title}"?`);

    if (!confirmed) {
      return;
    }

    deleteStorySession(story.id);
    refreshStories();
  }

  return (
    <main className="min-h-[100dvh] overflow-x-hidden bg-zinc-950 px-4 py-5 pb-[calc(5rem+env(safe-area-inset-bottom))] text-zinc-50 sm:px-6 sm:py-8 sm:pb-8">
      <div className="mx-auto w-full max-w-3xl min-w-0">
        <header className="sticky top-0 z-10 flex min-w-0 items-start justify-between gap-4 border-b border-zinc-900 bg-zinc-950/95 py-3 backdrop-blur sm:static sm:border-b-0 sm:bg-transparent sm:py-0 sm:backdrop-blur-0">
          <div className="min-w-0">
            <p className="text-xs uppercase tracking-[0.28em] text-zinc-500">
              Stories
            </p>

            <h1 className="mt-2 truncate text-3xl font-semibold tracking-tight">
              Saved stories
            </h1>
          </div>

          <button
            type="button"
            onClick={handleOpenCreate}
            className="hidden h-12 w-12 shrink-0 items-center justify-center rounded-full bg-zinc-50 text-2xl leading-none text-zinc-950 shadow-lg transition active:scale-95 hover:bg-zinc-200 sm:flex"
            aria-label="Start new story"
          >
            +
          </button>
        </header>

        {stories.length === 0 ? (
          <section className="mt-8 w-full min-w-0 rounded-3xl border border-dashed border-zinc-800 bg-zinc-900/50 p-8">
            <h2 className="text-xl font-semibold text-zinc-100">
              No stories yet
            </h2>

            <p className="mt-3 text-sm leading-6 text-zinc-500">
              Tap plus to start one.
            </p>
          </section>
        ) : (
          <section className="mt-6 grid w-full min-w-0 gap-4">
            {stories.map((story) => (
              <StoryCard
                key={story.id}
                story={story}
                onDelete={handleDeleteStory}
              />
            ))}
          </section>
        )}
      </div>

      <button
        type="button"
        onClick={handleOpenCreate}
        className="fixed bottom-[calc(1rem+env(safe-area-inset-bottom))] right-4 z-20 flex h-14 w-14 items-center justify-center rounded-full bg-zinc-50 text-3xl leading-none text-zinc-950 shadow-2xl transition active:scale-95 hover:bg-zinc-200 sm:hidden"
        aria-label="Start new story"
      >
        +
      </button>

      {isCreating ? (
        <CreateStorySheet
          premise={premise}
          selectedGenre={selectedGenre}
          error={error}
          onPremiseChange={(value) => {
            setPremise(value);
            setError("");
          }}
          onGenreChange={setSelectedGenre}
          onClose={handleCloseCreate}
          onSubmit={handleSubmit}
        />
      ) : null}
    </main>
  );
}