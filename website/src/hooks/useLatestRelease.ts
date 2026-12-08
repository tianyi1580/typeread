import { useEffect, useState } from "react";
import {
  FALLBACK_RELEASE,
  RELEASE_CONFIG,
  type ReleaseAssetInfo,
} from "../config/releases";

const CACHE_KEY = "typeread_latest_release_v1";
const CACHE_TTL_MS = 1000 * 60 * 15; // 15 minutes

interface GitHubAsset {
  name: string;
  browser_download_url: string;
  size: number;
}

interface GitHubReleaseResponse {
  tag_name?: string;
  html_url?: string;
  published_at?: string;
  assets?: GitHubAsset[];
}

function formatSizeMb(bytes: number | undefined): string | null {
  if (!bytes || bytes <= 0) return null;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function pickAssets(data: GitHubReleaseResponse): ReleaseAssetInfo {
  const tagName = data.tag_name || `v${RELEASE_CONFIG.fallbackVersion}`;
  const version = tagName.replace(/^v/i, "");
  const assets = Array.isArray(data.assets) ? data.assets : [];

  const macosDmg =
    assets.find((a) => /universal.*\.dmg$/i.test(a.name)) ||
    assets.find((a) => /\.dmg$/i.test(a.name));

  // Prefer NSIS setup .exe over .msi for smoothest Windows install, falling back to .msi
  const windowsInstaller =
    assets.find((a) => /setup\.exe$/i.test(a.name)) ||
    assets.find((a) => /\.exe$/i.test(a.name)) ||
    assets.find((a) => /\.msi$/i.test(a.name));

  return {
    version,
    tagName,
    releaseUrl: data.html_url || RELEASE_CONFIG.releasesUrl,
    publishedAt: data.published_at || null,
    macosDmgUrl: macosDmg?.browser_download_url || data.html_url || RELEASE_CONFIG.releasesUrl,
    macosDmgName: macosDmg?.name || FALLBACK_RELEASE.macosDmgName,
    macosDmgSizeMb: formatSizeMb(macosDmg?.size),
    windowsInstallerUrl:
      windowsInstaller?.browser_download_url || data.html_url || RELEASE_CONFIG.releasesUrl,
    windowsInstallerName: windowsInstaller?.name || FALLBACK_RELEASE.windowsInstallerName,
    windowsInstallerSizeMb: formatSizeMb(windowsInstaller?.size),
    source: "live",
  };
}

export function useLatestRelease(): ReleaseAssetInfo {
  const [release, setRelease] = useState<ReleaseAssetInfo>(() => {
    if (typeof window === "undefined") return FALLBACK_RELEASE;
    try {
      const raw = sessionStorage.getItem(CACHE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as { ts: number; data: ReleaseAssetInfo };
        if (Date.now() - parsed.ts < CACHE_TTL_MS && parsed.data?.version) {
          return parsed.data;
        }
      }
    } catch {
      // Ignore storage access errors
    }
    return FALLBACK_RELEASE;
  });

  useEffect(() => {
    let cancelled = false;

    async function fetchLatest() {
      try {
        const res = await fetch(RELEASE_CONFIG.apiLatestUrl, {
          headers: { Accept: "application/vnd.github+json" },
        });
        if (!res.ok) return;
        const json = (await res.json()) as GitHubReleaseResponse;
        const parsed = pickAssets(json);
        if (!cancelled) {
          setRelease(parsed);
          try {
            sessionStorage.setItem(CACHE_KEY, JSON.stringify({ ts: Date.now(), data: parsed }));
          } catch {
            // Ignore quota errors
          }
        }
      } catch {
        // Silently keep fallback release URLs
      }
    }

    if (release.source !== "live") {
      void fetchLatest();
    }

    return () => {
      cancelled = true;
    };
  }, [release.source]);

  return release;
}
