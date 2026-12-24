import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { HelmetProvider } from "react-helmet-async";
import App from "./App";
import { loadAnalytics } from "./analytics";
import { wakeApi } from "./api/wake";
import { AuthProvider } from "./features/auth/AuthContext";
import { initColorScheme } from "./features/theme/colorScheme";
import { initFrontendObservability } from "./observability";
// Bundled, not loaded from Google: no visitor's address goes to a third party
// just to draw text, and the CSP needs no outside font host.
import "@fontsource-variable/archivo/wdth.css";
import "./styles/tokens.css";
import "./styles/base.css";
import "./styles/controls.css";
import "./styles/chrome.css";
import "./styles/film.css";
import "./styles/landing.css";
import "./styles/deck.css";
import "./styles/picks.css";
import "./styles/title.css";
import "./styles/browse.css";
import "./styles/account.css";
import "./styles/pages.css";
import "./styles/forced-colors.css";

// First, before anything renders: the API may need most of a minute to wake.
wakeApi();
initColorScheme();
loadAnalytics();

void initFrontendObservability().finally(() => {
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <HelmetProvider>
        <BrowserRouter>
          <AuthProvider>
            <App />
          </AuthProvider>
        </BrowserRouter>
      </HelmetProvider>
    </StrictMode>,
  );
});
