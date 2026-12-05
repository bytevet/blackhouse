import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router";
import { App } from "./App";
import { AppThemeProvider } from "@/components/theme-provider";
import { TooltipProvider } from "@/components/ui/tooltip";
// Initialize i18next once, before any component that uses t() mounts.
import "./i18n";
import "./index.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <BrowserRouter>
      <AppThemeProvider>
        <TooltipProvider>
          <App />
        </TooltipProvider>
      </AppThemeProvider>
    </BrowserRouter>
  </StrictMode>,
);
