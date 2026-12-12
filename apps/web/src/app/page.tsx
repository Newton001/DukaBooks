import Link from 'next/link';

export default function Home() {
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-6 px-4 py-10">
      <header>
        <p className="text-sm font-semibold uppercase tracking-wide text-accent">Duka Books</p>
        <h1 className="mt-1 font-display text-3xl font-bold">
          Books, stock and till for your duka
        </h1>
        <p className="mt-3 text-muted">
          Record sales, purchases and expenses. Duka Books keeps the books for you, in plain
          English. M-Pesa first.
        </p>
      </header>
      <div className="rounded-xl border border-line bg-surface p-4">
        <h2 className="font-semibold">This is an early build</h2>
        <p className="mt-1 text-sm text-muted">
          Sign-up opens in a later milestone. You can look at the books of a sample duka, worked out
          by the new ledger engine.
        </p>
        <Link
          href="/demo"
          className="mt-4 inline-flex min-h-11 items-center rounded-lg bg-accent px-4 font-semibold text-accent-ink"
        >
          See the sample duka’s books
        </Link>
      </div>
    </main>
  );
}
