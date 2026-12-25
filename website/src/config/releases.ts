export const RELEASE_CONFIG = {
  repo: "tianyi1580/typeread",
  repoUrl: "https://github.com/tianyi1580/typeread",
  releasesUrl: "https://github.com/tianyi1580/typeread/releases/latest",
  apiLatestUrl: "https://api.github.com/repos/tianyi1580/typeread/releases/latest",
  fallbackVersion: "0.1.21",
  homebrewTap: "tianyi1580/tap",
  homebrewCask: "typeread",
  homebrewSingleCommand: "brew install --cask tianyi1580/tap/typeread",
  homebrewUpgradeCommand: "brew update && brew upgrade --cask typeread",
  appStore: {
    enabled: false, // Flip to true once TypeRead is live on the Mac App Store
    priceLabel: "$5",
    url: "", // Paste your Mac App Store listing URL here
  },
  macosNotarized: false, // Flip to true once Apple Developer notarization is configured
  windowsSigned: false, // Flip to true if Windows Authenticode signing is added
} as const;

export interface ReleaseAssetInfo {
  version: string;
  tagName: string;
  releaseUrl: string;
  publishedAt: string | null;
  macosDmgUrl: string | null;
  macosDmgName: string | null;
  macosDmgSizeMb: string | null;
  windowsInstallerUrl: string | null;
  windowsInstallerName: string | null;
  windowsInstallerSizeMb: string | null;
  source: "live" | "fallback";
}

const FALLBACK_DMG_NAME = `TypeRead_${RELEASE_CONFIG.fallbackVersion}_universal.dmg`;
const FALLBACK_EXE_NAME = `TypeRead_${RELEASE_CONFIG.fallbackVersion}_x64-setup.exe`;
const FALLBACK_BASE_URL = `${RELEASE_CONFIG.repoUrl}/releases/download/v${RELEASE_CONFIG.fallbackVersion}`;

export const FALLBACK_RELEASE: ReleaseAssetInfo = {
  version: RELEASE_CONFIG.fallbackVersion,
  tagName: `v${RELEASE_CONFIG.fallbackVersion}`,
  releaseUrl: RELEASE_CONFIG.releasesUrl,
  publishedAt: null,
  macosDmgUrl: `${FALLBACK_BASE_URL}/${FALLBACK_DMG_NAME}`,
  macosDmgName: FALLBACK_DMG_NAME,
  macosDmgSizeMb: null,
  windowsInstallerUrl: `${FALLBACK_BASE_URL}/${FALLBACK_EXE_NAME}`,
  windowsInstallerName: FALLBACK_EXE_NAME,
  windowsInstallerSizeMb: null,
  source: "fallback",
};
