import { useEffect, useRef, useState } from "react";
import { deleteCustomSound, listCustomSounds } from "../lib/custom-keyboard-sounds";
import { importKeyboardSound, playKeyboardSound, prepareKeyboardSound, wakeKeyboardAudio } from "../lib/keyboard-sound";
import { KEYBOARD_PACKS, isCustomKeyboardSound, type CustomKeyboardSound, type KeyboardSound } from "../types";
import { Button } from "./ui/button";

export function KeyboardSoundPicker({ value, onChange }: {
  value: KeyboardSound;
  onChange: (value: KeyboardSound) => void;
}) {
  const [uploads, setUploads] = useState<CustomKeyboardSound[]>([]);
  const [error, setError] = useState("");
  const [importing, setImporting] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const change = useRef(onChange);
  change.current = onChange;
  const mounted = useRef(false);

  useEffect(() => {
    mounted.current = true;
    let cancelled = false;
    void listCustomSounds().then(ids => {
      if (!cancelled) setUploads(previous => [...new Set([...previous, ...ids])]);
    }).catch(() => {
      if (!cancelled) setError("Could not open the local sound library.");
    });
    return () => { cancelled = true; mounted.current = false; };
  }, []);

  function select(sound: KeyboardSound) {
    setError("");
    const ready = prepareKeyboardSound(sound);
    wakeKeyboardAudio();
    change.current(sound);
    void ready.then(() => playKeyboardSound(sound)).catch(() => {
      if (mounted.current) setError("Could not play this sound. Try another recording.");
    });
  }

  async function upload(file: File) {
    setImporting(true);
    setError("");
    try {
      const id = await importKeyboardSound(file);
      if (mounted.current) {
        setUploads(previous => [...new Set([...previous, id])]);
        select(id);
      }
    } catch (caught) {
      if (mounted.current) setError(caught instanceof Error ? caught.message : "Could not save the recording.");
    } finally {
      if (mounted.current) setImporting(false);
    }
  }

  async function removeSelected(id: CustomKeyboardSound) {
    setError("");
    try {
      await deleteCustomSound(id);
      if (mounted.current) {
        setUploads(previous => previous.filter(item => item !== id));
        select("off");
      }
    } catch (caught) {
      if (mounted.current) setError(caught instanceof Error ? caught.message : "Could not remove the recording.");
    }
  }

  const custom = isCustomKeyboardSound(value) ? [...new Set([...uploads, value])] : uploads;
  return (
    <div className="space-y-3">
      <label className="block space-y-2">
        <span className="text-xs font-bold uppercase tracking-[0.18em] text-[var(--text-muted)]">Keyboard sound</span>
        <select aria-label="Keyboard sound" value={value} disabled={importing} onChange={e => select(e.target.value as KeyboardSound)}
          className="w-full rounded-2xl border border-[var(--border)] bg-[var(--panel-soft)] px-4 py-3 text-sm">
          <option value="off" className="bg-[var(--bg)] text-[var(--text)]">Off</option>
          {Object.entries(KEYBOARD_PACKS).map(([id, label]) => (
            <option key={id} value={id} className="bg-[var(--bg)] text-[var(--text)]">{label}</option>
          ))}
          {custom.map(id => (
            <option key={id} value={id} className="bg-[var(--bg)] text-[var(--text)]">{id.slice(id.indexOf("/") + 1)}</option>
          ))}
        </select>
      </label>
      <div className="flex flex-wrap items-center gap-2.5">
        <input
          ref={fileInputRef}
          type="file"
          accept="audio/*,.wav,.mp3,.ogg,.m4a,.flac"
          disabled={importing}
          aria-describedby="keystroke-upload-hint"
          className="sr-only"
          onChange={event => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = "";
            if (file) void upload(file);
          }}
        />
        <Button
          type="button"
          variant="secondary"
          disabled={importing}
          onClick={() => fileInputRef.current?.click()}
          className="h-9 px-4 text-xs font-semibold"
        >
          {importing ? "Importing…" : "Import Sound"}
        </Button>
        {isCustomKeyboardSound(value) && (
          <Button
            type="button"
            variant="ghost"
            disabled={importing}
            onClick={() => void removeSelected(value)}
            className="h-9 px-3 text-xs font-semibold text-[var(--danger)]"
          >
            Remove
          </Button>
        )}
      </div>
      <p id="keystroke-upload-hint" className="text-xs text-[var(--text-muted)]">
        Choose one key press, up to 2 seconds and 5 MB. Recordings stay on this device.
      </p>
      {importing && <p role="status" className="text-xs text-[var(--text-muted)]">Importing recording…</p>}
      {error && <p role="alert" className="text-sm text-[var(--danger)]">{error}</p>}
    </div>
  );
}
