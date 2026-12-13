import { RELEASE_CONFIG, type ReleaseAssetInfo } from "../config/releases";
import { GitHubIcon, TypeReadMark } from "./Icons";

interface FooterProps {
  release: ReleaseAssetInfo;
}

export function Footer({ release }: FooterProps) {
  return (
    <footer className="border-t border-rule py-12">
      <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-4 px-5 text-xs text-ink-muted sm:flex-row sm:px-8">
        <div className="flex items-center gap-2.5">
          <TypeReadMark className="h-5 w-5" />
          <span className="font-serif text-base font-medium text-ink">TypeRead</span>
          <span className="font-mono text-xs">v{release.version}</span>
        </div>

        <div className="flex flex-wrap items-center gap-5">
          <a
            href="./THIRD-PARTY-NOTICES.txt"
            className="transition-colors hover:text-ink"
          >
            Third-party notices
          </a>
          <a
            href={release.releaseUrl}
            target="_blank"
            rel="noreferrer"
            className="transition-colors hover:text-ink"
          >
            Releases
          </a>
          <a
            href={`${RELEASE_CONFIG.repoUrl}/blob/main/LICENSE`}
            target="_blank"
            rel="noreferrer"
            className="transition-colors hover:text-ink"
          >
            License
          </a>
          <a
            href={RELEASE_CONFIG.repoUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 text-ink transition-opacity hover:opacity-75"
          >
            <GitHubIcon className="h-3.5 w-3.5" />
            <span>GitHub</span>
          </a>
        </div>
      </div>
    </footer>
  );
}
