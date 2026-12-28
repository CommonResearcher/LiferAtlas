import type { ReactNode } from "react";
import { LanguageProvider } from "./lib/i18n";
import { LifeListSummary } from "./components/lifelist-summary";
import type { StoredLifeList } from "./lib/life-list";

export type { StoredLifeList };

export function Atlas({list, children}: {list: StoredLifeList; children?: ReactNode}) {
  return (
    <LanguageProvider>
      <main className="wrap app-shell">
        {children}
        <LifeListSummary lifeList={list} embedded />
      </main>
    </LanguageProvider>
  );
}
