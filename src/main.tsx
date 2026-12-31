import { lazy, StrictMode, Suspense } from "react";
import { createRoot } from "react-dom/client";

import App from "./App";
import { FontScaleProvider } from "./lib/font-scale";
import { LanguageProvider } from "./lib/i18n";
import "./styles/app.css";

const routesOnly = /^\/routes\/?$/.test(location.pathname);
const PlannerView = lazy(() => import("./PlannerView").then(m => ({ default: m.PlannerView })));

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <FontScaleProvider>
      <LanguageProvider>
        <Suspense fallback={null}>
          {!routesOnly && new URLSearchParams(location.search).get("from") === "planner"
            ? <PlannerView /> : <App routesOnly={routesOnly} />}
        </Suspense>
      </LanguageProvider>
    </FontScaleProvider>
  </StrictMode>,
);
