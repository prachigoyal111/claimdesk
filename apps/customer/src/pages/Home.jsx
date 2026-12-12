import { useNavigate } from "react-router-dom";

const reassurances = [
  {
    icon: "📄",
    title: "Know what you need",
    text: "Tell us what happened and we'll show you exactly which documents to gather. No guessing.",
  },
  {
    icon: "₹",
    title: "See your payout early",
    text: "A clear estimate of what you'll receive — and why — before you commit to anything.",
  },
  {
    icon: "⏱",
    title: "Track without chasing",
    text: "One live timeline for your claim. You'll always know what's happening and what's next.",
  },
];

export default function Home() {
  const navigate = useNavigate();

  return (
    <div className="max-w-xl mx-auto px-5 pb-16">
      {/* Hero */}
      <section className="pt-12 pb-10 text-center">
        <p className="text-sm font-medium text-peach-600 mb-3">
          Bad day? Let's make the claim the easy part.
        </p>
        <h1 className="text-3xl sm:text-4xl font-bold leading-tight tracking-tight">
          Your car claim,
          <br />
          sorted in minutes.
        </h1>
        <p className="mt-4 text-ink-700 leading-relaxed">
          File it, see what you'll get, and follow every step —
          right here, no phone calls, no chasing.
        </p>
        <button
          onClick={() => navigate("/claim")}
          className="mt-7 w-full sm:w-auto rounded-2xl bg-peach-500 hover:bg-peach-600 active:scale-[0.98] transition text-white font-semibold px-8 py-4 shadow-lg shadow-peach-500/25"
        >
          Start my claim
        </button>
        <button
          onClick={() => navigate("/track")}
          className="mt-3 w-full sm:w-auto sm:ml-3 rounded-2xl bg-white border border-peach-300 hover:border-peach-500 transition text-ink-900 font-medium px-8 py-4"
        >
          Track an existing claim
        </button>
      </section>

      {/* Reassurance cards */}
      <section className="grid gap-3">
        {reassurances.map((r) => (
          <div
            key={r.title}
            className="flex gap-4 items-start rounded-2xl bg-white border border-cream-200 p-5"
          >
            <span className="w-11 h-11 shrink-0 rounded-xl bg-cream-100 grid place-items-center text-lg">
              {r.icon}
            </span>
            <div>
              <h2 className="font-semibold">{r.title}</h2>
              <p className="mt-1 text-sm text-ink-700 leading-relaxed">{r.text}</p>
            </div>
          </div>
        ))}
      </section>

      <p className="mt-8 text-center text-xs text-ink-500">
        Takes about 2 minutes · you can stop and come back anytime
      </p>
    </div>
  );
}
