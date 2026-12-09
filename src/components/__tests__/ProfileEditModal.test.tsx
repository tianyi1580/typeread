import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ProfileEditModal } from "../ProfileEditModal";
import { PROFILE_BIO_MAX_CHARS, USERNAME_MAX_CHARS } from "../../types";

afterEach(() => cleanup());

describe("ProfileEditModal", () => {
  it("tells users they can add a bio or favorite quote", () => {
    render(<ProfileEditModal isOpen username="" bio="" onClose={vi.fn()} onSave={vi.fn()} />);
    expect(screen.getByText(/short bio, or add your favorite quote/i)).toBeTruthy();
  });

  it("clamps input length and shows counters", () => {
    render(<ProfileEditModal isOpen username="" bio="" onClose={vi.fn()} onSave={vi.fn()} />);
    const name = screen.getByLabelText("Username") as HTMLInputElement;
    const bio = screen.getByLabelText("Bio") as HTMLTextAreaElement;
    fireEvent.change(name, { target: { value: "x".repeat(USERNAME_MAX_CHARS + 10) } });
    fireEvent.change(bio, { target: { value: "y".repeat(PROFILE_BIO_MAX_CHARS + 10) } });
    expect(name.value).toHaveLength(USERNAME_MAX_CHARS);
    expect(bio.value).toHaveLength(PROFILE_BIO_MAX_CHARS);
    expect(screen.getByText(`${USERNAME_MAX_CHARS}/${USERNAME_MAX_CHARS}`)).toBeTruthy();
  });

  it("saves trimmed values and closes", async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    const onClose = vi.fn();
    render(<ProfileEditModal isOpen username="old" bio="" onClose={onClose} onSave={onSave} />);
    fireEvent.change(screen.getByLabelText("Username"), { target: { value: "  fox  " } });
    fireEvent.change(screen.getByLabelText("Bio"), { target: { value: "  So it goes.  " } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(onSave).toHaveBeenCalledWith({ username: "fox", profileBio: "So it goes." }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it("stays open and keeps the draft when saving fails", async () => {
    const onSave = vi.fn().mockRejectedValue(new Error("disk full"));
    const onClose = vi.fn();
    render(<ProfileEditModal isOpen username="" bio="" onClose={onClose} onSave={onSave} />);
    const name = screen.getByLabelText("Username") as HTMLInputElement;
    fireEvent.change(name, { target: { value: "fox" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(onSave).toHaveBeenCalled());
    await waitFor(() => expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(false));
    expect(onClose).not.toHaveBeenCalled();
    expect(name.value).toBe("fox");
  });

  it("disables save when nothing changed", () => {
    render(<ProfileEditModal isOpen username="fox" bio="hi" onClose={vi.fn()} onSave={vi.fn()} />);
    expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(true);
  });
});
