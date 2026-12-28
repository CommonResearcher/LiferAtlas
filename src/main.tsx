import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { PlannerView } from "./PlannerView";
import App from "./App";
import { FontScaleProvider } from "./lib/font-scale";
import { LanguageProvider } from "./lib/i18n";
import "./styles/app.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <FontScaleProvider>
      <LanguageProvider>
        {new URLSearchParams(location.search).get("from") === "planner" ? <PlannerView /> : <App />}
      </LanguageProvider>
    </FontScaleProvider>
  </StrictMode>,
);
