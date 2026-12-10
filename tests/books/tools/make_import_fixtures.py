#!/usr/bin/env python3
"""Regenerates the import edge-case fixtures in tests/books/import/.

These files exercise the import path rather than the typing engine: byte-order
marks, CRLF/CR line endings, legacy encodings, headless text, filename cleanup,
heading variants, and files that must be rejected with a clear error.

Run from anywhere:  python3 tests/books/tools/make_import_fixtures.py
"""

from pathlib import Path

OUT = Path(__file__).resolve().parent.parent / "import"
OUT.mkdir(exist_ok=True)


def write(name: str, data: bytes) -> None:
    (OUT / name).write_bytes(data)
    print(f"wrote {name} ({len(data)} bytes)")


# 1. UTF-8 BOM + CRLF + lone CR + front matter + heading variants.
edge_lines = [
    "Front matter sits before any heading and joins the first chapter.",
    "",
    "CHAPTER ONE",
    "",
    "The Subtitle Block",
    "",
    "BOM anchor: the first typeable character must be the F above, not an invisible mark.   ",
    "Trailing spaces above vanish; one Enter remains.",
    "",
    "",
    "",
    "",
    "Four blank lines collapsed into one paragraph break.",
    "",
    "Chapter II",
    "",
    "Roman numeral heading body.\rOld Mac line ending joined here.",
    "",
    "Chapter Three. Number Word Title",
    "",
    "Number word heading body.",
    "",
    "PART 4",
    "",
    "Structural heading body.",
    "",
    "Chapter 5 is mentioned mid-sentence, so this line is not a heading.",
    "",
    "Prologue: Out of Order",
    "",
    "A prologue heading after numbered chapters.",
    "",
    "Epilogue",
    "",
    "Final edge anchor.",
]
edge_text = "\r\n".join(edge_lines) + "\r\n\r\n\t \r\n\r\n"
write("Typing Lab Import Edge.txt", b"\xef\xbb\xbf" + edge_text.encode("utf-8"))

# 2. Headless prose long enough to be split into "· Part N" chapters, with
#    single line breaks inside paragraphs and a leading track number in the
#    filename that should be stripped from the title.
paragraphs = []
sentence = 1
for p in range(1, 11):
    lines = []
    for _ in range(6):
        lines.append(f"Sentence {sentence:03d} of the headless book ends here.")
        sentence += 1
    # Half the sentences are separated by a single newline, half by spaces.
    paragraphs.append(" ".join(lines[:3]) + "\n" + " ".join(lines[3:]))
paragraphs.append("Headless final anchor.")
headless = "\n\n".join(paragraphs) + "\n"
write("01 - Typing_Lab-No-Headings.txt", headless.encode("utf-8"))

# 3. Legacy Windows-1252 bytes (invalid UTF-8). Expect either a lossless
#    decode or a clear, non-crashing error that names the file.
cp1252 = (
    "Chapter 1: Legacy encoding\r\n\r\n"
    "caf\u00e9 \u201cquoted\u201d \u2014 dash \u2026 na\u00efve \u00a35\r\n"
)
write("Typing Lab Windows-1252.txt", cp1252.encode("cp1252"))

# 3b. UTF-16 LE with BOM (what some Windows editors call "Unicode").
utf16 = "Chapter 1: Wide encoding\r\n\r\nUTF-16 body anchor.\r\n"
write("Typing Lab UTF-16.txt", b"\xff\xfe" + utf16.encode("utf-16-le"))

# 4. Whitespace only.
write("Typing Lab Empty.txt", b"  \r\n\t\r\n\r\n   \n")

# 5. Garbage with an .epub extension.
write("Typing Lab Corrupt.epub", b"PK\x03\x04 this is not really a zip archive\x00\xff" * 4)

# 6. Structurally valid PDF with no text (like a scanned book without OCR).
objects = [
    b"<< /Type /Catalog /Pages 2 0 R >>",
    b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << >> >>",
]
stream = b"0.8 g 72 72 468 648 re f"
objects.append(b"<< /Length %d >>\nstream\n" % len(stream) + stream + b"\nendstream")
pdf = bytearray(b"%PDF-1.4\n")
offsets = []
for number, body in enumerate(objects, start=1):
    offsets.append(len(pdf))
    pdf += b"%d 0 obj\n" % number + body + b"\nendobj\n"
xref = len(pdf)
pdf += b"xref\n0 %d\n0000000000 65535 f \n" % (len(objects) + 1)
for offset in offsets:
    pdf += b"%010d 00000 n \n" % offset
pdf += b"trailer\n<< /Size %d /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n" % (len(objects) + 1, xref)
write("Typing Lab Blank.pdf", bytes(pdf))

# 7. Unsupported extension (hidden by the picker filter; reachable by drag and drop).
write("Typing Lab Unsupported.rtf", b"{\\rtf1\\ansi Unsupported rich text anchor.}")
