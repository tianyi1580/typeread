import type { TokenizedWord } from "../types";

/**
 * Represents a range of characters defining a page.
 */
export interface PageRange {
  /** The starting character index (inclusive). */
  start: number;
  /** The ending character index (exclusive). */
  end: number;
}

/**
 * Calculates the line wrap state for a string of characters.
 * 
 * @param charsInLine - Total characters in the current line.
 * @param charsPerLine - Maximum characters allowed per line.
 * @returns Object containing additional lines used and characters on the last line.
 */
function resolveWrappedLineState(charsInLine: number, charsPerLine: number) {
  if (charsInLine <= charsPerLine) {
    return {
      additionalLines: 0,
      charsOnLastLine: charsInLine,
    };
  }

  const totalLines = Math.ceil(charsInLine / charsPerLine);
  const remainder = charsInLine % charsPerLine;

  return {
    additionalLines: totalLines - 1,
    // Preserve an exact-fit line as "full" so the next appended chars still force a wrap.
    charsOnLastLine: remainder === 0 ? charsPerLine : remainder,
  };
}

interface PageMeasurements {
  width: number;
  measure: (text: string) => number;
  newlineMarkerWidth?: number;
}

/**
 * Splits text into pages based on the available vertical space (maxLines).
 * It simulates word-wrapping to estimate how many lines each token will occupy.
 * This ensures that Page 2 resumes exactly where Page 1's visible content ended.
 * 
 * @param text - The full text to paginate.
 * @param maxLines - Maximum number of lines per page.
 * @param charsPerLine - Estimated characters per line.
 * @param tokens - Tokenized words in the text.
 * @param measurements - Optional real width and text metrics in CSS pixels.
 * @returns An array of page ranges.
 */
export function paginateText(
  text: string, 
  maxLines: number,
  charsPerLine: number,
  tokens: TokenizedWord[],
  measurements?: PageMeasurements,
): PageRange[] {

  if (tokens.length === 0) {
    return [{ start: 0, end: text.length }];
  }

  // Sanity check for inputs
  // We use a slightly more conservative charsPerLine internally to account for 
  // proportional font variance and potential browser wrapping differences.
  const safeMaxLines = Math.max(1, maxLines);
  const lineCapacity = measurements ? Math.max(1, measurements.width) : Math.max(10, charsPerLine);
  const measure = measurements?.measure ?? ((value: string) => value.length);

  const ranges: PageRange[] = [];
  let currentTokenIndex = 0;
  let cursor = 0;

  while (currentTokenIndex < tokens.length) {
    if (maxLines <= 0 || charsPerLine <= 0) {
      // Safety break for invalid layout parameters
      ranges.push({ start: cursor, end: text.length });
      break;
    }
    const rangeStart = cursor;
    let linesUsed = 1; // Start with the first line
    let lineWidth = 0;
    let bestBreakIndex = currentTokenIndex;

    for (let i = currentTokenIndex; i < tokens.length; i++) {
      const token = tokens[i];
      const wordWidth = measure(token.word);
      
      // 1. Simulate word wrapping
      // If adding this word exceeds the line width, it moves to a new line
      if (lineWidth + wordWidth > lineCapacity && lineWidth > 0) {
        linesUsed++;
        lineWidth = wordWidth;
      } else {
        lineWidth += wordWidth;
      }

      // Handle words longer than a single line (rare but possible)
      if (lineWidth > lineCapacity) {
        const overflow = resolveWrappedLineState(lineWidth, lineCapacity);
        linesUsed += overflow.additionalLines;
        lineWidth = overflow.charsOnLastLine;
      }

      // 2. Check if we've exceeded the page capacity BEFORE adding the separator
      // This is more conservative and prevents the last word of a page from being cut off
      if (linesUsed > safeMaxLines) {
        break;
      }

      // 3. Handle the separator (spaces or newlines)
      if (token.separator.includes("\n")) {
        const parts = token.separator.split("\n");
        for (let index = 0; index < parts.length - 1; index++) {
          // The typing view displays a return marker before each hard break.
          const usedWidth = lineWidth + measure(parts[index]) + (measurements?.newlineMarkerWidth ?? 0);
          linesUsed += measurements ? Math.max(1, Math.ceil(usedWidth / lineCapacity)) : 1;
          lineWidth = 0;
        }
        lineWidth = measure(parts[parts.length - 1]);
      } else {
        lineWidth += measure(token.separator);
        if (lineWidth > lineCapacity) {
          const overflow = resolveWrappedLineState(lineWidth, lineCapacity);
          linesUsed += overflow.additionalLines;
          lineWidth = overflow.charsOnLastLine;
        }
      }

      // Check again after separator
      if (linesUsed > safeMaxLines) {
        // The word itself fit on the page; only its trailing whitespace pushed us
        // over.  Include the word on the current page (trailing whitespace at the
        // end of a page is not visible) and let the next page start fresh.
        // If the separator contains newlines, however, TypingLayer renders visible
        // line breaks (`↵` + `\n`) that increase scrollHeight, so unless this is
        // the only token on the page, keep the previous break and move it to the next page.
        if (!token.separator.includes("\n") || i === currentTokenIndex) {
          bestBreakIndex = i;
        }
        break;
      }
      
      bestBreakIndex = i;
    }

    const endToken = tokens[bestBreakIndex];
    ranges.push({ start: rangeStart, end: endToken.end });
    
    cursor = endToken.end;
    currentTokenIndex = bestBreakIndex + 1;
  }

  // Ensure the last range covers any trailing content
  if (ranges.length > 0 && ranges[ranges.length - 1].end < text.length) {
    ranges[ranges.length - 1].end = text.length;
  }

  return ranges;
}
