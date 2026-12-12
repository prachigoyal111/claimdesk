import { Routes, Route } from "react-router-dom";
import Home from "./pages/Home.jsx";
import FileClaim from "./pages/FileClaim.jsx";
import TrackClaim from "./pages/TrackClaim.jsx";

export default function App() {
  return (
    <div className="min-h-screen flex flex-col">
      <header className="bg-cream-100/80 backdrop-blur border-b border-peach-300/40">
        <div className="max-w-xl mx-auto px-5 h-16 flex items-center justify-between">
          <a href="/" className="flex items-center gap-2">
            <span className="w-8 h-8 rounded-xl bg-peach-500 text-white grid place-items-center font-bold text-sm">CD</span>
            <span className="font-semibold tracking-tight">ClaimDesk</span>
          </a>
          <a
            href="/track"
            className="text-sm font-medium text-ink-700 hover:text-peach-600 transition-colors"
          >
            Track a claim →
          </a>
        </div>
      </header>

      <main className="flex-1">
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/claim/:policyNo/:regNo" element={<FileClaim />} />
          <Route path="/claim" element={<FileClaim />} />
          <Route path="/track" element={<TrackClaim />} />
          <Route path="/track/:claimId" element={<TrackClaim />} />
        </Routes>
      </main>

      <footer className="py-6 text-center text-xs text-ink-500">
        ClaimDesk · your car insurance claim, without the runaround
      </footer>
    </div>
  );
}
