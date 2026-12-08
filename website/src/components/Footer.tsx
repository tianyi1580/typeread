import { RELEASE_CONFIG, type ReleaseAssetInfo } from "../config/releases";
import { GitHubIcon, TypeReadMark } from "./Icons";

interface FooterProps {
  release: ReleaseAssetInfo;
}

export function Footer({ release }: FooterProps) {
  return (
    <footer className="border-t border-white/[0.06] py-9">
      <div className="mx-auto flex max-w-5xl flex-col items-center justify-between gap-4 px-5 text-xs text-zinc-500 sm:flex-row sm:px-8">
        <div className="flex items-center gap-2.5">
          <TypeReadMark className="h-5 w-5" />
          <span className="font-medium text-zinc-300">TypeRead</span>
          <span className="font-mono text-[11px]">v{release.version}</span>
        </div>

        <div className="flex flex-wrap items-center gap-5">
          <a
            href={release.releaseUrl}
            target="_blank"
            rel="noreferrer"
            className="transition-colors hover:text-zinc-200"
          >
            Releases
          </a>
          <a
            href={`${RELEASE_CONFIG.repoUrl}/blob/main/LICENSE`}
            target="_blank"
            rel="noreferrer"
            className="transition-colors hover:text-zinc-200"
          >
            License
          </a>
          <a
            href={RELEASE_CONFIG.repoUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 text-zinc-300 transition-colors hover:text-white"
          >
            <GitHubIcon className="h-3.5 w-3.5" />
            <span>GitHub</span>
          </a>
        </div>
      </div>
    </footer>
  );
}
