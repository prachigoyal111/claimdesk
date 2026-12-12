import { Routes, Route } from "react-router-dom";
import Queue from "./pages/Queue.jsx";
import ClaimDetail from "./pages/ClaimDetail.jsx";

export default function App() {
  return (
    <div className="min-h-screen flex flex-col">
      <header className="bg-cream-100/80 backdrop-blur border-b border-peach-300/40">
        <div className="max-w-5xl mx-auto px-5 h-14 flex items-center justify-between">
          <a href="/" className="flex items-center gap-2">
            <span className="w-7 h-7 rounded-lg bg-peach-500 text-white grid place-items-center font-bold text-xs">
              CD
            </span>
            <span className="font-semibold tracking-tight text-sm">ClaimDesk · Ops</span>
          </a>
          <span className="text-xs text-ink-500">claims desk · all data synthetic</span>
        </div>
      </header>
      <main className="flex-1">
        <Routes>
          <Route path="/" element={<Queue />} />
          <Route path="/claims/:claimId" element={<ClaimDetail />} />
        </Routes>
      </main>
    </div>
  );
}
