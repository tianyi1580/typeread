import { useEffect, useState } from "react";
import { clamp } from "../lib/utils";
import { Button } from "./ui/button";
import { Modal } from "./ui/modal";
import { CloseIcon } from "./ui/icons";

const MIN_BOT_WPM = 10;
const MAX_BOT_WPM = 200;
const PRESET_WPMS = [40, 60, 80, 100, 120] as const;

function clampBotWpm(value: number) {
  return clamp(Math.round(value), MIN_BOT_WPM, MAX_BOT_WPM);
}

interface VersusConfigModalProps {
  isOpen: boolean;
  onClose: () => void;
  /** Starts the race with the configured bot speed in CPM (WPM * 5). */
  onStart: (cpm: number) => void;
  /** Current configured bot speed in CPM. */
  currentCpm: number;
  /** User's average speed in WPM. */
  averageWpm: number;
}

export function VersusConfigModal({
  isOpen,
  onClose,
  onStart,
  currentCpm,
  averageWpm,
}: VersusConfigModalProps) {
  const [wpm, setWpm] = useState(() => clampBotWpm(currentCpm / 5));
  const userAverageWpm = clampBotWpm(averageWpm > 0 ? averageWpm : 60);

  useEffect(() => {
    if (isOpen) {
      setWpm(clampBotWpm(currentCpm / 5));
    }
  }, [currentCpm, isOpen]);

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      ariaLabelledBy="versus-config-title"
      zIndexClassName="z-[100]"
      panelClassName="w-full max-w-md p-7"
    >
      <button
        type="button"
        onClick={onClose}
        aria-label="Close Versus setup"
        className="absolute right-5 top-5 rounded-full p-1.5 text-[var(--text-muted)] transition hover:bg-[var(--panel-soft)] hover:text-[var(--text)]"
      >
        <CloseIcon size={16} />
      </button>

      <div
        onKeyDown={(event) => {
          if (event.key === "Enter" && !(event.target instanceof HTMLButtonElement)) {
            event.preventDefault();
            onStart(clampBotWpm(wpm) * 5);
          }
        }}
      >
        <div>
          <p className="text-[11px] font-bold uppercase tracking-[0.2em] text-[var(--accent)]">Versus Mode</p>
          <h2 id="versus-config-title" className="mt-1.5 text-2xl font-bold tracking-tight text-[var(--text)]">
            Configure Pace Bot
          </h2>
          <p className="mt-1.5 text-sm text-[var(--text-muted)]">
            Choose the target WPM of the bot you’ll race through this chapter.
          </p>
        </div>

        <div className="mt-7 space-y-6">
          <div className="space-y-3">
            <div className="flex items-baseline justify-between">
              <span className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                Bot Speed
              </span>
              <div className="text-right">
                <span className="text-3xl font-bold tabular-nums text-[var(--accent)]">{wpm}</span>
                <span className="ml-1.5 text-xs font-semibold text-[var(--text)]">WPM</span>
                <span className="ml-2 text-xs tabular-nums text-[var(--text-muted)]">({wpm * 5} CPM)</span>
              </div>
            </div>

            <input
              type="range"
              min={MIN_BOT_WPM}
              max={MAX_BOT_WPM}
              step={5}
              value={wpm}
              onChange={(e) => setWpm(clampBotWpm(Number(e.target.value)))}
              aria-label="Bot WPM speed"
              className="h-2 w-full cursor-pointer appearance-none rounded-full bg-[var(--panel-soft)] accent-[var(--accent)]"
            />

            <div className="flex justify-between text-[11px] font-medium text-[var(--text-muted)]">
              <span>{MIN_BOT_WPM} WPM</span>
              <span>{MAX_BOT_WPM} WPM</span>
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            {PRESET_WPMS.map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => setWpm(preset)}
                className={`flex-1 rounded-full border py-1.5 text-xs font-semibold tabular-nums transition ${
                  wpm === preset
                    ? "border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-fg)]"
                    : "border-[var(--border)] bg-[var(--panel-soft)] text-[var(--text-muted)] hover:border-[var(--accent)] hover:text-[var(--text)]"
                }`}
              >
                {preset}
              </button>
            ))}
          </div>

          <Button
            variant="secondary"
            className="h-11 w-full justify-between rounded-2xl px-4"
            onClick={() => setWpm(userAverageWpm)}
          >
            <span className="text-xs font-medium">Match My Average Speed</span>
            <span className="text-xs font-bold tabular-nums text-[var(--accent)]">{userAverageWpm} WPM</span>
          </Button>
        </div>

        <div className="mt-7 flex items-center justify-end gap-2.5">
          <Button variant="ghost" className="h-10 px-5" onClick={onClose}>
            Cancel
          </Button>
          <Button className="h-10 px-6 font-semibold" onClick={() => onStart(clampBotWpm(wpm) * 5)}>
            Start Race
          </Button>
        </div>
      </div>
    </Modal>
  );
}
