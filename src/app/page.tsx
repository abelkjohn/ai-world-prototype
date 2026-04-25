import Link from "next/link";

export default function HomePage() {
  return (
    <main className="min-h-screen bg-zinc-950 px-6 py-10 text-zinc-50">
      <div className="mx-auto flex max-w-3xl flex-col gap-8">
        <section className="rounded-3xl border border-zinc-800 bg-zinc-900/70 p-8 shadow-2xl">
          <p className="mb-3 text-sm uppercase tracking-[0.3em] text-zinc-500">
            Prototype
          </p>

          <h1 className="text-4xl font-semibold tracking-tight">
            AI Dungeon-ish Story Engine
          </h1>

          <p className="mt-4 max-w-2xl text-base leading-7 text-zinc-300">
            Start a local story session, pick a genre, and create the first
            playable shell. No model yet. No memory graph yet. The software
            equivalent of not summoning the demon before drawing the circle.
          </p>

          <Link
            href="/play"
            className="mt-8 inline-flex rounded-full bg-zinc-50 px-5 py-3 text-sm font-medium text-zinc-950 transition hover:bg-zinc-200"
          >
            Start playing
          </Link>
        </section>
      </div>
    </main>
  );
}