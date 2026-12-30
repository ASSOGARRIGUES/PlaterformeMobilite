import "./instrument";

import React from "react";
import { createRoot } from "react-dom/client";
import * as Sentry from "@sentry/react";

import App from "./App";
import dayjs from "dayjs";
import customParseFormat from "dayjs/plugin/customParseFormat";
import { restorePersistedQueries } from "./providers/persistedQueries";
import { registerAppUpdate } from "./offline/appUpdate";

const container = document.getElementById("root") as HTMLElement;
const root = createRoot(container);

dayjs.extend(customParseFormat);

// Droits et identité gardés sur l'appareil, avant le premier rendu : l'ouverture sans réseau retrouve les menus (story 6.2)
restorePersistedQueries();
// Service worker : une nouvelle version ne s'installe pas pendant une saisie (story 6.1)
registerAppUpdate();

root.render(
  <React.StrictMode>
    <Sentry.ErrorBoundary fallback={<p>Something went wrong</p>} showDialog>
      <App />
    </Sentry.ErrorBoundary>
  </React.StrictMode>
);
