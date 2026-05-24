import { BetPanel } from "./components/BetPanel";
import { CrashGraph } from "./components/CrashGraph";
import { History } from "./components/History";
import { Multiplier } from "./components/Multiplier";
import { PhaseBadge } from "./components/PhaseBadge";
import { useGameSocket } from "./hooks/useGameSocket";

export default function App() {
  const transport = useGameSocket();

  return (
    <div className="app">
      <header>
        <h1>
          Crash<span className="dot">.</span>
        </h1>
        <PhaseBadge />
      </header>

      <main>
        <section className="graph-wrap">
          <CrashGraph />
          <div className="multiplier-overlay">
            <Multiplier />
          </div>
        </section>
        <aside className="side">
          <BetPanel transport={transport} />
          <History />
        </aside>
      </main>

      <footer>
        <small>
          Mock server runs in-browser. Swap{" "}
          <code>new MockServer()</code> for{" "}
          <code>new ReliableSocket(url)</code> to point at a real backend.
        </small>
      </footer>
    </div>
  );
}
