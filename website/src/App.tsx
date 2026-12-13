import { useCallback, useEffect, useState } from "react";
import { MotionConfig } from "framer-motion";
import { CraftChapter } from "./components/CraftChapter";
import { DownloadSection } from "./components/DownloadSection";
import { EngineChapter } from "./components/EngineChapter";
import { FaqSection } from "./components/FaqSection";
import { Footer } from "./components/Footer";
import { Hero } from "./components/Hero";
import { InstallDrawer } from "./components/InstallDrawer";
import { LivingAsciiField } from "./components/LivingAsciiField";
import { Navbar } from "./components/Navbar";
import { ShelfChapter } from "./components/ShelfChapter";
import { ThemeBackdropCanvas } from "./components/ThemeBackdropCanvas";
import { ThemesShowcase } from "./components/ThemesShowcase";
import {
  applySiteTheme,
  DEFAULT_SITE_THEME,
  type ShowcaseTheme,
} from "./config/themes";
import { useLatestRelease } from "./hooks/useLatestRelease";
import { usePlatform } from "./hooks/usePlatform";

export default function App() {
  const platform = usePlatform();
  const release = useLatestRelease();

  const [activeTheme, setActiveTheme] = useState<ShowcaseTheme>(DEFAULT_SITE_THEME);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerPlatform, setDrawerPlatform] = useState<"macos" | "windows">("macos");

  useEffect(() => {
    applySiteTheme(activeTheme);
  }, [activeTheme]);

  const handleOpenInstall = useCallback((target: "macos" | "windows") => {
    setDrawerPlatform(target);
    setDrawerOpen(true);
  }, []);

  const handleOpenDefaultInstall = useCallback(() => {
    setDrawerPlatform(platform === "windows" ? "windows" : "macos");
    setDrawerOpen(true);
  }, [platform]);

  const handleTriggerWindowsDownload = useCallback(() => {
    setDrawerPlatform("windows");
    setDrawerOpen(true);
  }, []);

  return (
    <MotionConfig reducedMotion="user">
      <div className="relative min-h-screen bg-desk text-ink transition-colors duration-500">
        {/* Subtle archival rag-paper grain across the desk */}
        <div
          aria-hidden="true"
          className="paper-grain pointer-events-none fixed inset-0 z-0"
        />

        {/* Full-viewport living ambient weather canvas when an animated theme is active */}
        {activeTheme.animated && (
          <div aria-hidden="true" className="pointer-events-none fixed inset-0 z-0 opacity-80">
            <ThemeBackdropCanvas key={activeTheme.id} mode={activeTheme.animated} />
          </div>
        )}

        {/* Living generative ASCII art tapestry below the Hero, focused in the margins */}
        <LivingAsciiField theme={activeTheme} />

        <div className="relative z-10">
          <Navbar release={release} onOpenInstall={handleOpenDefaultInstall} />

          <main>
            <Hero platform={platform} onOpenInstall={handleOpenInstall} />
            <EngineChapter />
            <CraftChapter />
            <ShelfChapter />
            <ThemesShowcase
              activeTheme={activeTheme}
              onSelectTheme={setActiveTheme}
            />
            <DownloadSection
              release={release}
              onTriggerWindowsDownload={handleTriggerWindowsDownload}
            />
            <FaqSection />
          </main>

          <Footer release={release} />
        </div>

        <InstallDrawer
          open={drawerOpen}
          initialPlatform={drawerPlatform}
          release={release}
          onClose={() => setDrawerOpen(false)}
        />
      </div>
    </MotionConfig>
  );
}
