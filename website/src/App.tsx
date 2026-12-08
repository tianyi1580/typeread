import { useCallback, useState } from "react";
import { MotionConfig } from "framer-motion";
import { BentoGrid } from "./components/BentoGrid";
import { DownloadSection } from "./components/DownloadSection";
import { FaqSection } from "./components/FaqSection";
import { Footer } from "./components/Footer";
import { Hero } from "./components/Hero";
import { InstallDrawer } from "./components/InstallDrawer";
import { Navbar } from "./components/Navbar";
import { ThemesShowcase } from "./components/ThemesShowcase";
import { TrustBar } from "./components/TrustBar";
import { useLatestRelease } from "./hooks/useLatestRelease";
import { usePlatform } from "./hooks/usePlatform";

export default function App() {
  const platform = usePlatform();
  const release = useLatestRelease();

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerPlatform, setDrawerPlatform] = useState<"macos" | "windows">("macos");

  const handleOpenInstall = useCallback((target: "macos" | "windows") => {
    setDrawerPlatform(target);
    setDrawerOpen(true);
  }, []);

  const handleTriggerWindowsDownload = useCallback(() => {
    setDrawerPlatform("windows");
    setDrawerOpen(true);
  }, []);

  return (
    <MotionConfig reducedMotion="user">
      <div className="dot-field min-h-screen bg-[#09090b] text-[#f4f4f5]">
        <Navbar
          platform={platform}
          version={release.version}
          onOpenInstall={handleOpenInstall}
        />

        <main>
          <Hero
            platform={platform}
            release={release}
            onOpenInstall={handleOpenInstall}
          />
          <BentoGrid />
          <ThemesShowcase />
          <TrustBar />
          <DownloadSection
            release={release}
            onTriggerWindowsDownload={handleTriggerWindowsDownload}
          />
          <FaqSection />
        </main>

        <Footer release={release} />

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
