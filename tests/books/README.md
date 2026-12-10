# Typing Lab

Import **Typing Lab.txt** from the desktop library and open it in Type mode. Use the chapter picker to reach each case independently. Chapter headings are themselves typeable. Start with ignored characters cleared and Tab to skip enabled. Record the OS, keyboard layout, chapter, visible target, exact keys, and first unexpected cursor position for each failure.

| Chapter | Try this | Check |
| --- | --- | --- |
| 1 · Corrections | Backspace at the beginning. At the first body line type an incorrect letter, erase it, then type the line exactly. Swap Space and Enter at a boundary. Hold a letter and then Backspace. | The cursor stays inside the chapter. Wrong input is visible, repair restores alignment, and first-attempt accuracy remembers the mistake. Repeated words retain independent positions. |
| 1 · Delete and skip | Delete inside a word and at the start of its successor. Use Option or Command + Backspace on macOS, Ctrl + Backspace elsewhere. Tab on empty, partial, and final words. Backspace after a skip. Repeat with skip disabled. | Word deletion clears the current or previous word as appropriate. An enabled skip advances once without typed-word credit. A disabled skip consumes no text. Verify a final-word skip offers a path forward. |
| 2 · Keyboard | Type each row using Shift, Caps Lock, number row and keypad. Try arrows, function keys, modifier keys alone, and ordinary clipboard shortcuts between letters. | Case errors are visible. Navigation and shortcut keys contribute no stray letters. Each printable ASCII character has a target. |
| 3 · Typography | Type straight quotes, two hyphens for an em dash, one for an en dash, and three periods for an ellipsis. Compare with direct typographic input on the same passages. | ASCII equivalents score correctly. Watch the cursor after each direct dash or ellipsis, especially beside adjacent punctuation. Record how many inputs it takes. |
| 4 · Ignore rules | Enable ignored quotes before entering the chapter, then toggle mid-word. Repeat with parentheses ignored. Backspace and word-delete across the standalone runs. Finish with quotes ignored. | Leading, embedded, trailing, consecutive and final ignored marks require no keystroke. Deletion reaches editable text. Spaces and newlines between ordinary words remain actionable. |
| 5 · Whitespace | Compare the source with the imported passage. Type across the single line break and paragraph break. Deliberately press Space at an Enter target and repair it. | Import collapses horizontal whitespace, trims space before punctuation, and reduces long blank runs. Type one Enter per remaining newline. No invisible tab should require the skip key. |
| 6 · Technical text | Type the URL, path, JSON, prices and arithmetic with the layouts you support. Try AltGr or Option for punctuation and currency where applicable. | Slashes, escapes, operators and case stay distinct. A layout modifier producing a printable character should enter it once. |
| 7–9 · International input | Compare composed and combining accents, ligatures and fullwidth forms. Use a dead key, then an IME. Cancel one composition and commit the next. Type mixed RTL/LTR text and emoji, then delete at either side. Try the invisible characters in the last line of chapter 9. | Look for premature input during composition, missing or duplicated commits, broken glyphs, reversed caret movement and targets that require skipping. Record direct entry and recovery separately. Saved positions use UTF-16 offsets and the reader accepts Unicode keyboard input and committed IME text. |
| 10 · Wrapping | Narrow and widen the window during the long token. Change font size mid-word. Cross a viewport and chunk boundary using the numbered words. Switch chapter and back, then return to the library and reopen. | The active glyph stays visible and the saved location resolves to the intended word. Use the numbered positions to catch silent jumps or duplicated text. |
| 10 · Session controls | Open typography controls and use keyboard navigation. Switch to Read mode and type. Return to Type, pause with Escape and resume after a delay. In a separate run press Escape twice during an active session. | Focused controls handle their keys. Reading consumes no typing input. Resume preserves the cursor and excludes paused time. Ending the session produces one summary. |
| 11 · Completion | Finish the preceding chapter and press a printable key. At the last Z, run separate passes for correct input, wrong input, correction and skip. Continue pressing keys after completion and reopen the book. | Chapter advance consumes the transition key. Check final progress, summary, saved position and absence of duplicate completion. Compare a skip with typing the last character. A wrong final key currently completes the book immediately; record whether a repair is offered. |
| Any · Chapter picker | Mid-word in chapter 1, jump to chapter 6 with the picker, type a word, then jump back. Repeat with a pending pause. | The partial session is flushed or carried over exactly once, each chapter resumes at its own position, and the jump itself types nothing. |
| Any · Read mode | Read a few pages in Read mode, switch to Type, and back. Reopen the book. | Read and Type positions are saved independently; switching modes never moves the typing cursor. |
| Any · Spread layout | Switch the reader between scroll and spread layouts mid-chapter. In spread, use the arrow keys while typing and while paused. | Arrows turn pages without entering text; the active word stays on the visible page after typing resumes. |
| Any · Versus | Start a Versus race from chapter 1, make an error, pause with Escape, and let the bot finish. Run a second race you win. | The bot pauses with you, exactly one result appears per race, and your saved position matches where you stopped. |
| Any · Restart | Quit the app (Cmd+Q) mid-word and mid-pause, relaunch, and reopen the book. | The library shows the same progress; the reader resumes at the saved word with no duplicated session. |

Run the clean path first, then combine an error, a skip, deletion and a pause in one session. Repeat the international and focus cases on each supported OS and physical layout. For paste, IME, bidi and grapheme failures, note whether the reader ignored input, entered partial text, or scored the visible character incorrectly. These observations distinguish input delivery from comparison and display errors.

## Native import checks

Import each companion through the same library picker. Compare the chapter picker, the visible passage, and the text you can actually type. Record the first layer where a marker disappears, repeats, joins its neighbor, or changes order.

| Book | Markers and checks |
| --- | --- |
| Typing Lab Markdown.md | Find the opening before the first heading. Visit both “Same title” chapters and resume each independently. The fenced heading and shorter tilde run belong inside the code sample. Check numbering starts at 7 and resumes at 8 after the nested bullet. Type “unbreakable”, the link label, the quoted line break, literal stars and decoded é. Inspect the image description, Setext heading and level-four heading for loss or unexpected chapter splits. |
| Typing Lab EPUB.epub | Start at First leaf, then reach Second leaf even though archive and manifest order are reversed. Verify “unbreakable & intact” and the verse break. Follow the reading order through the quotation, caption, table headings and cells, ruby annotation, note reference and footnote. Check H2O and m2 for inserted spaces. Reach “Final amber anchor.” once. The navigation document is outside the spine. |
| Typing Lab PDF.pdf | Compare the three bookmark destinations with Harbor, Orchard and Quarry. On each page read down the left column before starting the right. The file deliberately paints the columns in alternating order. Record whether the importer interleaves them. Check each location’s unique caption and footnote, the repeated running header, and page numerals. Verify the first and last body lines survive cleanup on every page. |

In TXT chapter 1, pause on the second identical “echo echo” line, reopen, delete one word and continue. The preceding identical paragraph should retain its own position. In chapter 7 compare a single ¼ with its three-character expansion. In chapter 9 compare text and emoji presentation of the airplane, move across adjacent flags, and cancel then recommit the Indic conjunct. The final mixed-direction line contains paired directional isolates. Check whether deletion, skip and resume can escape every invisible position without changing the surrounding letters.

For focus and persistence, interrupt a partial word by switching applications, reopen the same book immediately after a skip, and resize at a pending chapter transition. Try paste and a cancelled composition in both the reader and a focused settings field. Compare the visible caret, saved word, mistake count and elapsed time before and after each interruption.

## Import edge cases

The files in `import/` exercise the import path itself. Regenerate them with `python3 tests/books/tools/make_import_fixtures.py`. Import each one through the library picker **and** by dragging it onto the window, then import the same file a second time.

| File | Expect |
| --- | --- |
| Typing Lab Import Edge.txt | UTF-8 BOM, CRLF and one lone CR. Six chapters: “CHAPTER ONE · The Subtitle Block”, “Chapter II”, “Chapter Three. Number Word Title”, “PART 4”, “Prologue: Out of Order”, “Epilogue”. The first typeable key is the F of “Front matter” (no invisible mark). “Chapter 5 is mentioned mid-sentence” stays body text in PART 4. Four blank lines collapse to one paragraph break. The merged heading inserts a “·” that is not in the source; record how you get past it with Tab-to-skip on and off. |
| 01 - Typing_Lab-No-Headings.txt | Title shows as “Typing Lab No Headings” (track number, underscores and hyphens cleaned). No headings, so the text is split into “· Part 1” and “· Part 2”. Sentences 001–060 appear once and in order across the parts; the single line breaks after sentences 003, 009… are currently joined into spaces. Finish Part 1 and press a key to move into Part 2. |
| Typing Lab Windows-1252.txt | Legacy encoding. Imports with “café “quoted” — dash … naïve £5” intact (no replacement characters). |
| Typing Lab UTF-16.txt | UTF-16 LE with BOM. Imports as “Chapter 1: Wide encoding” with “UTF-16 body anchor.” |
| Typing Lab Empty.txt | Rejected with “No readable text content found in file.” The library is unchanged and stays usable. |
| Typing Lab Corrupt.epub | Rejected with a readable error naming the archive problem; no crash, no half-imported book. |
| Typing Lab Blank.pdf | A valid PDF with no text (like an un-OCRed scan). Rejected with “No readable text content found in file.” |
| Typing Lab Unsupported.rtf | Not selectable in the picker (filter is epub/md/txt/pdf). Dropping it shows “unsupported file type: rtf”. |

Batch and library checks:

- Select or drop several good files at once: one success toast with the right count, and every book appears once.
- Drop a good file, a rejected file and another good file together. Both good books should appear. The error should name the rejected file and give the successful count.
- Re-import a book you have progress in: no duplicate appears and progress is kept. Rename a book first, then re-import it, and record whether the custom title survives.
- Delete a book with progress and import it again: it returns as a fresh book.
- Move or delete the original source file after import: the book still opens (the app keeps a managed copy).

## Automated coverage

- `cd src-tauri && cargo test --no-default-features` — parser checks for every fixture, including `typing_lab_golden_snapshots_match_parser_output`, which pins the exact text each book imports as in `__golden__/`. After an intended parser change, run `UPDATE_GOLDEN=1 cargo test --no-default-features typing_lab_golden` and review the diff.
- `npx vitest run src/utils/__tests__/typing-lab-walkthrough.test.ts` — types every chapter of every golden book through the typing engine three ways (clean, error-and-repair, ignored quotes) and checks completion without skips.
- `npx vitest run src/utils/__tests__/typing.test.ts src/components/__tests__/ReaderView.keyboard.test.tsx` — engine rules and reader key filtering (modifiers, composition, Escape pause/end, chapter advance, read mode).

The application-level test in `src/components/__tests__/ImportAndType.test.tsx` exercises Choose Files, opens the imported library entry, types through the reader, checks the saved endpoint and completion notification, and reopens the book. It substitutes the desktop bridge. The Rust test `fixture_batch_survives_rejection_reimport_and_cold_reopen` exercises the actual importer and database, including a failed sibling file and removal of the originals.
