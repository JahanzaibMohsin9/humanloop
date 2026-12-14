import { createRoot } from "react-dom/client";
import "@fontsource-variable/manrope/index.css";
import "./styles.css";
import "./design.css";
import { Judge, ReviewBoundary } from "./pages/Judge";
createRoot(document.getElementById("root")!).render(
  <main>
    <ReviewBoundary>
      <Judge offline />
    </ReviewBoundary>
  </main>,
);
