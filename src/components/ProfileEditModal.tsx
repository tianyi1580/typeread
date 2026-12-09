import { useEffect, useState } from "react";
import { PROFILE_BIO_MAX_CHARS, USERNAME_MAX_CHARS } from "../types";
import { Button } from "./ui/button";
import { Modal } from "./ui/modal";
import { CloseIcon } from "./ui/icons";

interface ProfileEditModalProps {
  isOpen: boolean;
  username: string;
  bio: string;
  onClose: () => void;
  onSave: (profile: { username: string; profileBio: string }) => Promise<void> | void;
}

function charCount(value: string) {
  return Array.from(value).length;
}

function clampChars(value: string, max: number) {
  const chars = Array.from(value);
  return chars.length > max ? chars.slice(0, max).join("") : value;
}

/**
 * Lets the user set a username and a short bio (or favorite quote) for their Typing Passport.
 */
export function ProfileEditModal({ isOpen, username, bio, onClose, onSave }: ProfileEditModalProps) {
  const [draftName, setDraftName] = useState(username);
  const [draftBio, setDraftBio] = useState(bio);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setDraftName(username);
      setDraftBio(bio);
    }
  }, [isOpen, username, bio]);

  if (!isOpen) return null;

  const nameCount = charCount(draftName);
  const bioCount = charCount(draftBio);
  const dirty = draftName.trim() !== username.trim() || draftBio.trim() !== bio.trim();

  const handleSave = async () => {
    if (saving) return;
    setSaving(true);
    try {
      await onSave({ username: draftName.trim(), profileBio: draftBio.trim() });
      onClose();
    } catch {
      // The caller surfaces the error; keep the editor open so the draft isn't lost.
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      isOpen
      onClose={onClose}
      ariaLabelledBy="profile-edit-title"
      zIndexClassName="z-[105]"
      panelClassName="w-full max-w-lg p-6 md:p-8"
    >
      <button
        type="button"
        onClick={onClose}
        aria-label="Close profile editor"
        className="absolute right-5 top-5 rounded-full p-2 text-[var(--text-muted)] transition hover:bg-[var(--panel-soft)] hover:text-[var(--text)]"
      >
        <CloseIcon size={18} />
      </button>

      <p className="text-xs font-bold uppercase tracking-[0.24em] text-[var(--accent)]">Typing Passport</p>
      <h2 id="profile-edit-title" className="mt-1.5 text-2xl font-bold tracking-tight text-[var(--text)]">
        Edit Profile
      </h2>
      <p className="mt-2 text-sm leading-relaxed text-[var(--text-muted)]">
        This appears on your shareable Typing Passport. It stays on this device unless you share a card.
      </p>

      <form
        className="mt-6 space-y-5"
        onSubmit={(event) => {
          event.preventDefault();
          void handleSave();
        }}
      >
        <div>
          <div className="flex items-center justify-between">
            <label htmlFor="profile-username" className="text-xs font-semibold uppercase tracking-[0.14em] text-[var(--text-muted)]">
              Username
            </label>
            <span className="text-[11px] font-semibold tabular-nums text-[var(--text-muted)]">
              {nameCount}/{USERNAME_MAX_CHARS}
            </span>
          </div>
          <input
            id="profile-username"
            data-autofocus
            value={draftName}
            onChange={(e) => setDraftName(clampChars(e.target.value, USERNAME_MAX_CHARS))}
            placeholder="e.g. quickbrownfox"
            autoComplete="off"
            spellCheck={false}
            className="mt-2 w-full rounded-xl border border-[var(--border)] bg-[var(--panel-soft)] px-4 py-2.5 text-sm font-medium text-[var(--text)] outline-none transition placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
          />
        </div>

        <div>
          <div className="flex items-center justify-between">
            <label htmlFor="profile-bio" className="text-xs font-semibold uppercase tracking-[0.14em] text-[var(--text-muted)]">
              Bio
            </label>
            <span className="text-[11px] font-semibold tabular-nums text-[var(--text-muted)]">
              {bioCount}/{PROFILE_BIO_MAX_CHARS}
            </span>
          </div>
          <p id="profile-bio-hint" className="mt-1 text-xs leading-relaxed text-[var(--text-muted)]">
            Write a short bio, or add your favorite quote. A line from a book you love works great.
          </p>
          <textarea
            id="profile-bio"
            aria-describedby="profile-bio-hint"
            value={draftBio}
            onChange={(e) => setDraftBio(clampChars(e.target.value, PROFILE_BIO_MAX_CHARS))}
            rows={4}
            placeholder={'"So it goes." (Kurt Vonnegut, Slaughterhouse-Five)'}
            className="mt-2 w-full resize-none rounded-xl border border-[var(--border)] bg-[var(--panel-soft)] px-4 py-3 text-sm leading-relaxed text-[var(--text)] outline-none transition placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
          />
        </div>

        <div className="flex justify-end gap-3 pt-2">
          <Button variant="secondary" onClick={onClose} className="h-10 px-5 font-semibold">
            Cancel
          </Button>
          <Button type="submit" disabled={!dirty || saving} className="h-10 min-w-[110px] px-5 font-semibold">
            {saving ? "Saving…" : "Save"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
