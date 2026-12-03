use std::{
    collections::{HashMap, HashSet},
    fs,
    io::Read,
    path::{Component, Path, PathBuf},
    sync::OnceLock,
};

use anyhow::{anyhow, bail, Context, Result};
use pulldown_cmark::{Event, Parser};
use regex::Regex;
use roxmltree::Document;
use scraper::{Html, Selector};
use zip::ZipArchive;

use crate::models::{BookChapter, BookChunk, ParsedImport};

const CHUNK_TARGET: usize = 2000;

/// Parses a file based on its extension into a `ParsedImport`.
/// Supports TXT, MD, EPUB, and PDF formats.
pub fn parse_file(path: &Path, covers_dir: &Path) -> Result<ParsedImport> {
    let extension = path
        .extension()
        .and_then(|value| value.to_str())
        .map(|value| value.to_ascii_lowercase())
        .ok_or_else(|| anyhow!("unsupported file without extension"))?;

    match extension.as_str() {
        "txt" => parse_txt(path),
        "md" => parse_markdown(path),
        "epub" => parse_epub(path, covers_dir),
        "pdf" => parse_pdf(path),
        "json" => parse_extracted_json(path),
        other => bail!("unsupported file type: {other}"),
    }
}

fn parse_extracted_json(path: &Path) -> Result<ParsedImport> {
    let raw = fs::read_to_string(path)
        .with_context(|| format!("failed to read extracted book cache {}", path.display()))?;
    let mut parsed: ParsedImport = serde_json::from_str(&raw)
        .with_context(|| format!("failed to parse extracted book cache {}", path.display()))?;
    recompute_chapter_offsets(&mut parsed.chapters);
    parsed.total_chars = total_utf16_chars(&parsed.chapters);
    Ok(parsed)
}

/// Computes a deterministic 64-bit FNV-1a hash for a file path across Rust versions.
pub fn stable_path_hash(path: &Path) -> u64 {
    let mut hash: u64 = 0xcbf29ce484222325;
    for byte in path.to_string_lossy().as_bytes() {
        hash ^= u64::from(*byte);
        hash = hash.wrapping_mul(0x100000001b3);
    }
    hash
}

fn utf16_len(text: &str) -> usize {
    text.encode_utf16().count()
}

fn total_utf16_chars(chapters: &[BookChapter]) -> i64 {
    chapters.last().map(|ch| ch.end as i64).unwrap_or(0)
}

fn recompute_chapter_offsets(chapters: &mut [BookChapter]) {
    let mut cursor = 0usize;
    for chapter in chapters.iter_mut() {
        let len = utf16_len(&chapter.text);
        chapter.start = cursor;
        chapter.end = cursor + len;
        cursor += len;
    }
}


fn parse_txt(path: &Path) -> Result<ParsedImport> {
    let source =
        fs::read_to_string(path).with_context(|| format!("failed to read {}", path.display()))?;
    let title = fallback_title(path);
    let chapters = chapters_from_text(&source, &title);
    Ok(ParsedImport {
        title,
        author: None,
        format: "txt".to_string(),
        cover_path: None,
        total_chars: total_utf16_chars(&chapters),
        chapters,
    })
}

fn parse_markdown(path: &Path) -> Result<ParsedImport> {
    let source =
        fs::read_to_string(path).with_context(|| format!("failed to read {}", path.display()))?;
    let fallback = fallback_title(path);
    let mut sections: Vec<(String, String)> = Vec::new();
    let mut current_title = fallback.clone();
    let mut current_body = String::new();

    for line in source.lines() {
        if let Some(title) = line
            .strip_prefix("# ")
            .or_else(|| line.strip_prefix("## "))
            .or_else(|| line.strip_prefix("### "))
        {
            if !current_body.trim().is_empty() {
                sections.push((current_title.clone(), current_body.trim().to_string()));
                current_body.clear();
            }
            current_title = title.trim().to_string();
        } else {
            current_body.push_str(line);
            current_body.push('\n');
        }
    }

    if !current_body.trim().is_empty() {
        sections.push((current_title.clone(), current_body.trim().to_string()));
    }

    if sections.is_empty() {
        sections.push((fallback.clone(), source.clone()));
    }

    let chapters = if sections.len() > 1 {
        build_chapters(
            sections
                .into_iter()
                .enumerate()
                .filter_map(|(index, (title, body))| {
                    let text = markdown_to_text(&body);
                    if text.trim().is_empty() {
                        None
                    } else {
                        Some((index, title.clone(), prepend_heading(&title, &text)))
                    }
                })
                .collect(),
        )
    } else {
        chapters_from_text(&markdown_to_text(&source), &fallback)
    };

    Ok(ParsedImport {
        title: fallback,
        author: None,
        format: "md".to_string(),
        cover_path: None,
        total_chars: total_utf16_chars(&chapters),
        chapters,
    })
}

fn parse_pdf(path: &Path) -> Result<ParsedImport> {
    let bytes = fs::read(path).with_context(|| format!("failed to read PDF {}", path.display()))?;
    let title = fallback_title(path);

    // Extract pages from memory
    let raw_pages = match pdf_extract::extract_text_from_mem_by_pages(&bytes) {
        Ok(pages) if !pages.is_empty() => pages,
        _ => {
            let single_blob = pdf_extract::extract_text_from_mem(&bytes)
                .with_context(|| format!("failed to extract text from PDF {}", path.display()))?;
            vec![single_blob]
        }
    };

    let cleaned_pages = clean_pdf_pages(&raw_pages, &title);

    // Try TOC / Bookmarks first
    let mut chapters = Vec::new();
    if let Ok(doc) = pdf_extract::Document::load_mem(&bytes) {
        if let Ok(toc) = doc.get_toc() {
            let toc_items: Vec<(String, usize)> = toc
                .toc
                .iter()
                .map(|item| (item.title.clone(), item.page))
                .collect();
            chapters = chapters_from_pdf_toc(&toc_items, &cleaned_pages, raw_pages.len());
        }
    }

    // If TOC did not produce chapters, try text-based chapter detection
    if chapters.is_empty() {
        let combined_text = cleaned_pages
            .iter()
            .filter(|p| !p.trim().is_empty())
            .cloned()
            .collect::<Vec<_>>()
            .join("\n\n");
        let fixed_text = fix_separated_words(&combined_text);
        chapters = chapters_from_text(&fixed_text, &title);
    }

    // If still no chapters, chunk the text
    if chapters.is_empty() {
        let combined_text = cleaned_pages.join("\n\n");
        let fixed_text = fix_separated_words(&combined_text);
        chapters = build_chapters(
            split_text_into_sections(&normalize_text(&fixed_text), &title)
                .into_iter()
                .enumerate()
                .map(|(index, (t, text))| (index, t, text))
                .collect(),
        );
    }

    let total_chars = total_utf16_chars(&chapters);

    Ok(ParsedImport {
        title,
        author: None,
        format: "pdf".to_string(),
        cover_path: None,
        total_chars,
        chapters,
    })
}

fn clean_pdf_pages(raw_pages: &[String], book_title: &str) -> Vec<String> {
    static HEADER_PAGE_PATTERN: OnceLock<Regex> = OnceLock::new();
    let header_pattern = HEADER_PAGE_PATTERN.get_or_init(|| {
        Regex::new(r"(?i)^(.+?)\s*[•·|\-—/]\s*\d+\s*$|^\d+\s*[•·|\-—/]\s*(.+)$|^(?:page\s+)?\d+(?:\s+of\s+\d+)?$|^-\s*\d+\s*-$|^[ivxlcdm]+$")
            .expect("valid header pattern")
    });

    let norm_title = normalize_for_comparison(book_title);

    // Count line occurrences at top/bottom across pages to identify repeating headers/footers
    let mut top_counts: HashMap<String, usize> = HashMap::new();
    let mut bottom_counts: HashMap<String, usize> = HashMap::new();

    for page in raw_pages {
        let lines: Vec<&str> = page.lines().map(str::trim).filter(|l| !l.is_empty()).collect();
        if let Some(&top) = lines.first() {
            let key = normalize_for_comparison(top);
            if !key.is_empty() {
                *top_counts.entry(key).or_insert(0) += 1;
            }
        }
        if lines.len() > 1 {
            let bottom = lines.last().unwrap();
            let key = normalize_for_comparison(bottom);
            if !key.is_empty() {
                *bottom_counts.entry(key).or_insert(0) += 1;
            }
        }
    }

    let min_repeats = (raw_pages.len() / 20).max(3);

    raw_pages
        .iter()
        .map(|page| {
            let mut lines: Vec<String> = page
                .lines()
                .map(|l| collapse_spaced_words(l).trim().to_string())
                .filter(|l| !l.is_empty())
                .collect();

            // Check first 1-2 lines for headers
            let mut checks = 0;
            while !lines.is_empty() && checks < 2 {
                let first = &lines[0];
                let is_header_pat = header_pattern.is_match(first);
                let first_norm = normalize_for_comparison(first);
                let is_exact_title = !norm_title.is_empty()
                    && first_norm == norm_title
                    && !first.ends_with(['.', '?', '!']);
                let is_repeating =
                    top_counts.get(&first_norm).copied().unwrap_or(0) >= min_repeats || is_exact_title;

                if is_header_pat || is_repeating {
                    lines.remove(0);
                    checks += 1;
                } else {
                    break;
                }
            }

            // Check last 1-2 lines for footers
            checks = 0;
            while !lines.is_empty() && checks < 2 {
                let last = lines.last().unwrap();
                let is_footer_pat = header_pattern.is_match(last);
                let last_norm = normalize_for_comparison(last);
                let is_exact_title = !norm_title.is_empty()
                    && last_norm == norm_title
                    && !last.ends_with(['.', '?', '!']);
                let is_repeating =
                    bottom_counts.get(&last_norm).copied().unwrap_or(0) >= min_repeats || is_exact_title;

                if is_footer_pat || is_repeating {
                    lines.pop();
                    checks += 1;
                } else {
                    break;
                }
            }

            lines.join("\n")
        })
        .collect()
}

fn is_front_matter_title(title: &str) -> bool {
    let lower = title.to_lowercase();
    let trimmed = lower.trim();
    matches!(
        trimmed,
        "contents"
            | "table of contents"
            | "cover"
            | "title page"
            | "title"
            | "copyright"
            | "dedication"
            | "front matter"
    )
}

fn chapters_from_pdf_toc(
    toc_items: &[(String, usize)],
    cleaned_pages: &[String],
    total_pages: usize,
) -> Vec<BookChapter> {
    let chapter_items: Vec<&(String, usize)> = toc_items
        .iter()
        .filter(|(title, page)| !is_front_matter_title(title) && *page > 0)
        .collect();

    if chapter_items.is_empty() {
        return Vec::new();
    }

    static CH_NUM_REGEX: OnceLock<Regex> = OnceLock::new();
    static CH_PREFIX_REGEX: OnceLock<Regex> = OnceLock::new();
    let ch_num_re = CH_NUM_REGEX.get_or_init(|| {
        Regex::new(r"(?i)^(?:chapter|part|section|book|act|scene|volume|episode)\s+[\divxlcdm]+$")
            .expect("valid ch num regex")
    });
    let ch_prefix_re = CH_PREFIX_REGEX.get_or_init(|| {
        Regex::new(r"(?i)^(?:chapter|part|section|book|act|scene|volume|episode)\s+[\divxlcdm]+\s*(?:[•·:.\-–—]\s*)?")
            .expect("valid ch prefix regex")
    });

    // Detect repeating series/imprint lines appearing at the top of >= 3 chapter start pages
    let mut opener_line_counts: HashMap<String, usize> = HashMap::new();
    for (_, page) in &chapter_items {
        let idx = page.saturating_sub(1);
        if let Some(first_page) = cleaned_pages.get(idx) {
            for line in first_page.lines().map(str::trim).filter(|l| !l.is_empty()).take(2) {
                if line.len() <= 80 {
                    let norm = normalize_for_comparison(line);
                    if !norm.is_empty() {
                        *opener_line_counts.entry(norm).or_insert(0) += 1;
                    }
                }
            }
        }
    }
    let repeating_opener_threshold = 3usize;

    let mut chapters = Vec::new();

    for (index, (title, page)) in chapter_items.iter().enumerate() {
        let start_page = *page;
        let end_page = if index + 1 < chapter_items.len() {
            chapter_items[index + 1].1
        } else {
            total_pages + 1
        };

        if start_page > cleaned_pages.len() {
            continue;
        }

        let start_idx = start_page.saturating_sub(1);
        let end_idx = (end_page.saturating_sub(1)).min(cleaned_pages.len());

        if start_idx >= end_idx {
            continue;
        }

        let chapter_pages = &cleaned_pages[start_idx..end_idx];
        let chapter_raw = chapter_pages
            .iter()
            .map(|p| p.as_str())
            .filter(|p| !p.trim().is_empty())
            .collect::<Vec<&str>>()
            .join("\n\n");

        let mut lines: Vec<&str> = chapter_raw.lines().map(str::trim).filter(|l| !l.is_empty()).collect();
        let title_norm = normalize_for_comparison(title);
        let subtitle_raw = ch_prefix_re.replace(title.trim(), "");
        let subtitle_norm = normalize_for_comparison(&subtitle_raw);

        // Strip leading isolated chapter title page lines (e.g. "CHAPTER 01", subtitle, or repeating series header)
        while !lines.is_empty() {
            let line = lines[0];
            let line_norm = normalize_for_comparison(line);
            let is_ch_num = ch_num_re.is_match(line);
            let is_heading_candidate =
                line.len() <= 100 && !line.ends_with(['.', '?', '!', '"', '\u{201d}', '\'']);
            let is_exact_title_line = is_heading_candidate
                && !line_norm.is_empty()
                && (line_norm == title_norm
                    || (!subtitle_norm.is_empty() && line_norm == subtitle_norm));
            let is_repeating_opener = is_heading_candidate
                && line.len() <= 80
                && opener_line_counts.get(&line_norm).copied().unwrap_or(0) >= repeating_opener_threshold;

            if is_ch_num || is_exact_title_line || is_repeating_opener {
                lines.remove(0);
            } else {
                break;
            }
        }

        let body = lines.join("\n\n");
        let fixed_body = fix_separated_words(&body);
        let full_text = prepend_heading(title, &fixed_body);
        chapters.push(build_chapter(index, title, &full_text));
    }

    recompute_chapter_offsets(&mut chapters);
    chapters
}

fn parse_epub(path: &Path, covers_dir: &Path) -> Result<ParsedImport> {
    // EPUB ingestion is intentionally explicit here so we control sanitization instead of trusting embedded styles.
    let file =
        fs::File::open(path).with_context(|| format!("failed to open {}", path.display()))?;
    let mut archive = ZipArchive::new(file).context("failed to open epub archive")?;
    let container_xml = read_zip_string(&mut archive, "META-INF/container.xml")?;
    let container = Document::parse(&container_xml).context("failed to parse container.xml")?;
    let rootfile_path = container
        .descendants()
        .find(|node| node.has_tag_name("rootfile"))
        .and_then(|node| node.attribute("full-path"))
        .ok_or_else(|| anyhow!("missing package rootfile in epub"))?;

    let opf_xml = read_zip_string(&mut archive, rootfile_path)?;
    let opf = Document::parse(&opf_xml).context("failed to parse package document")?;
    let package_dir = Path::new(rootfile_path)
        .parent()
        .map(Path::to_path_buf)
        .unwrap_or_default();

    let title = opf
        .descendants()
        .find(|node| node.tag_name().name() == "title")
        .and_then(|node| node.text())
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_string)
        .unwrap_or_else(|| fallback_title(path));

    let author = opf
        .descendants()
        .find(|node| node.tag_name().name() == "creator")
        .and_then(|node| node.text())
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_string);

    let mut manifest: HashMap<String, (String, String, Option<String>)> = HashMap::new();
    for item in opf
        .descendants()
        .filter(|node| node.tag_name().name() == "item")
    {
        if let (Some(id), Some(href), Some(media_type)) = (
            item.attribute("id"),
            item.attribute("href"),
            item.attribute("media-type"),
        ) {
            manifest.insert(
                id.to_string(),
                (
                    normalize_zip_path(&package_dir.join(href)),
                    media_type.to_string(),
                    item.attribute("properties").map(str::to_string),
                ),
            );
        }
    }

    let cover_path = extract_cover(&mut archive, &manifest, covers_dir, &title, path)?;
    let explicit_sections = opf
        .descendants()
        .filter(|node| node.tag_name().name() == "itemref")
        .filter_map(|itemref| itemref.attribute("idref"))
        .enumerate()
        .filter_map(|(index, idref)| manifest.get(idref).map(|entry| (index, entry)))
        .filter(|(_, (_, media_type, _))| media_type.contains("html"))
        .filter_map(
            |(index, (href, _, _))| match read_zip_string(&mut archive, href) {
                Ok(html) => {
                    let (detected_title, text) = html_to_text(&html);
                    if text.trim().is_empty() {
                        None
                    } else {
                        let chapter_title =
                            detected_title.unwrap_or_else(|| chapter_title_from_path(index, href));
                        Some((index, chapter_title, text))
                    }
                }
                Err(_) => None,
            },
        )
        .collect::<Vec<_>>();

    let mut chapters = if explicit_sections.is_empty() {
        vec![build_chapter(
            0,
            &title,
            "This EPUB did not expose readable XHTML content.",
        )]
    } else {
        let full_text = explicit_sections
            .iter()
            .map(|(_, _, text)| text.as_str())
            .collect::<Vec<_>>()
            .join("\n\n");
        let inferred_sections = detect_chapter_sections(&full_text);

        if inferred_sections.len() > explicit_sections.len() {
            build_chapters(
                inferred_sections
                    .into_iter()
                    .enumerate()
                    .map(|(index, (chapter_title, text))| (index, chapter_title, text))
                    .collect(),
            )
        } else {
            build_chapters(explicit_sections)
        }
    };
    recompute_chapter_offsets(&mut chapters);

    Ok(ParsedImport {
        title,
        author,
        format: "epub".to_string(),
        cover_path,
        total_chars: total_utf16_chars(&chapters),
        chapters,
    })
}

fn chapters_from_text(source: &str, fallback: &str) -> Vec<BookChapter> {
    let normalized = normalize_text(source);
    let sections = detect_chapter_sections(&normalized);

    if !sections.is_empty() {
        return build_chapters(
            sections
                .into_iter()
                .enumerate()
                .map(|(index, (title, text))| (index, title, text))
                .collect(),
        );
    }

    build_chapters(
        split_text_into_sections(&normalized, fallback)
            .into_iter()
            .enumerate()
            .map(|(index, (title, text))| (index, title, text))
            .collect(),
    )
}

fn build_chapter(index: usize, title: &str, text: &str) -> BookChapter {
    let normalized = normalize_text(text);
    let chunks = chunk_text(&normalized);
    let len = utf16_len(&normalized);
    BookChapter {
        id: format!("chapter-{index}"),
        title: title.to_string(),
        start: 0,
        end: len,
        text: normalized,
        chunks,
    }
}

fn chunk_text(text: &str) -> Vec<BookChunk> {
    let sections = split_text_into_sections(text, "Chunk");
    if sections.is_empty() {
        return vec![BookChunk {
            id: "chunk-0".to_string(),
            start: 0,
            end: utf16_len(text),
            text: text.to_string(),
        }];
    }

    let mut chunks = Vec::with_capacity(sections.len());
    let mut cursor = 0usize;
    for (index, (_, chunk_text)) in sections.into_iter().enumerate() {
        let end = cursor + utf16_len(&chunk_text);
        chunks.push(BookChunk {
            id: format!("chunk-{index}"),
            start: cursor,
            end,
            text: chunk_text,
        });
        cursor = end;
    }

    chunks
}

fn build_chapters(sections: Vec<(usize, String, String)>) -> Vec<BookChapter> {
    let mut chapters: Vec<BookChapter> = sections
        .into_iter()
        .filter(|(_, _, text)| !text.trim().is_empty())
        .map(|(index, title, text)| build_chapter(index, &title, &text))
        .collect();
    recompute_chapter_offsets(&mut chapters);
    chapters
}

fn detect_chapter_sections(source: &str) -> Vec<(String, String)> {
    let mut sections = Vec::new();
    let mut front_matter = String::new();
    let mut current_title: Option<String> = None;
    let mut current_blocks: Vec<String> = Vec::new();

    let blocks: Vec<String> = source
        .split("\n\n")
        .map(normalize_text)
        .filter(|block| !block.is_empty())
        .collect();

    let mut i = 0;
    while i < blocks.len() {
        let block = &blocks[i];

        if let Some(mut heading_title) = detect_chapter_heading_title(block) {
            // Check if the next block is a chapter subtitle/name (e.g., line 1: "CHAPTER 01", next block: "A Guardian Rises")
            if i + 1 < blocks.len()
                && !heading_title.contains(':')
                && !heading_title.contains(" • ")
                && !heading_title.contains(" - ")
            {
                let next_block = &blocks[i + 1];
                let next_lines: Vec<&str> = next_block.lines().map(str::trim).filter(|l| !l.is_empty()).collect();
                if next_lines.len() <= 2
                    && next_block.len() <= 80
                    && !next_block.ends_with('.')
                    && !next_block.ends_with('?')
                    && !next_block.ends_with('!')
                    && detect_chapter_heading_title(next_block).is_none()
                {
                    heading_title = format!("{} · {}", heading_title, next_lines.join(" "));
                    i += 1; // consume subtitle block
                }
            }

            if let Some(title) = current_title.take() {
                let text = current_blocks.join("\n\n");
                if !text.trim().is_empty() {
                    sections.push((title, text));
                }
                current_blocks.clear();
            } else if !current_blocks.is_empty() {
                front_matter = current_blocks.join("\n\n");
                current_blocks.clear();
            }

            current_title = Some(heading_title.clone());
            current_blocks.push(heading_title);
            i += 1;
            continue;
        }

        current_blocks.push(block.clone());
        i += 1;
    }

    if let Some(title) = current_title.take() {
        let text = current_blocks.join("\n\n");
        if !text.trim().is_empty() {
            sections.push((title, text));
        }
    }

    if sections.is_empty() {
        return Vec::new();
    }

    if !front_matter.is_empty() {
        sections[0].1 = format!("{front_matter}\n\n{}", sections[0].1);
    }

    sections
}

fn split_text_into_sections(source: &str, fallback: &str) -> Vec<(String, String)> {
    let chunks = split_text_on_sentence_boundaries(source, CHUNK_TARGET);
    if chunks.is_empty() {
        return Vec::new();
    }

    if chunks.len() == 1 {
        return vec![(fallback.to_string(), chunks[0].clone())];
    }

    chunks
        .into_iter()
        .enumerate()
        .map(|(index, text)| (format!("{fallback} · Part {}", index + 1), text))
        .collect()
}

fn split_text_on_sentence_boundaries(source: &str, target: usize) -> Vec<String> {
    let normalized = normalize_text(source);
    if normalized.is_empty() {
        return Vec::new();
    }

    static SENTENCE_REGEX: OnceLock<Regex> = OnceLock::new();
    let sentence_regex = SENTENCE_REGEX.get_or_init(|| {
        Regex::new(r#"[.!?](?:["')\]]+)?(?:\s+|$)"#).expect("valid sentence regex")
    });

    let mut sentences = Vec::new();
    let mut last_end = 0;
    for mat in sentence_regex.find_iter(&normalized) {
        let sentence = &normalized[last_end..mat.end()];
        let trimmed = sentence.trim();
        if !trimmed.is_empty() {
            sentences.push(trimmed.to_string());
        }
        last_end = mat.end();
    }
    let tail = normalized[last_end..].trim();
    if !tail.is_empty() {
        sentences.push(tail.to_string());
    }

    if sentences.is_empty() {
        return split_text_on_word_boundaries(&normalized, target);
    }

    let mut chunks = Vec::new();
    let mut current = String::new();

    for sentence in sentences {
        let candidate = if current.is_empty() {
            sentence.clone()
        } else {
            format!("{current} {sentence}")
        };

        if candidate.len() > target && !current.is_empty() {
            chunks.push(current);
            if sentence.len() > target {
                chunks.extend(split_text_on_word_boundaries(&sentence, target));
                current = String::new();
            } else {
                current = sentence;
            }
            continue;
        }

        if sentence.len() > target && current.is_empty() {
            chunks.extend(split_text_on_word_boundaries(&sentence, target));
            current = String::new();
            continue;
        }

        current = candidate;
    }

    if !current.is_empty() {
        chunks.push(current);
    }

    chunks
}

fn split_text_on_word_boundaries(source: &str, target: usize) -> Vec<String> {
    let mut chunks = Vec::new();
    let mut current = String::new();

    for word in source.split_whitespace() {
        let candidate = if current.is_empty() {
            word.to_string()
        } else {
            format!("{current} {word}")
        };

        if candidate.len() > target && !current.is_empty() {
            chunks.push(current);
            current = word.to_string();
        } else {
            current = candidate;
        }
    }

    if !current.is_empty() {
        chunks.push(current);
    }

    chunks
}

fn prepend_heading(title: &str, text: &str) -> String {
    if text.starts_with(title) {
        text.to_string()
    } else {
        format!("{title}\n\n{text}")
    }
}

#[allow(dead_code)]
fn is_chapter_heading(block: &str) -> bool {
    detect_chapter_heading_title(block).is_some()
}

fn detect_chapter_heading_title(block: &str) -> Option<String> {
    static CHAPTER_REGEX: OnceLock<Regex> = OnceLock::new();
    let chapter_pattern = CHAPTER_REGEX.get_or_init(|| {
        Regex::new(r"(?i)^(?:chapter|part|section|book|act|scene|volume|episode)\s+[\w\divxlcdm-]+(?:[:.\-–—]?\s+.*)?$|^(?:prologue|epilogue|interlude|introduction|conclusion|preface|afterword)\b.*$")
            .expect("valid chapter regex")
    });

    let trimmed = block.trim();
    if trimmed.is_empty() || trimmed.len() > 200 {
        return None;
    }

    let lines: Vec<&str> = trimmed.lines().map(str::trim).filter(|l| !l.is_empty()).collect();
    if lines.is_empty() || lines.len() > 3 {
        return None;
    }

    // Strip markdown heading hashes if present
    let first_line = lines[0].strip_prefix('#').unwrap_or(lines[0]).trim_start_matches('#').trim();
    if chapter_pattern.is_match(first_line) {
        if lines.len() == 1 {
            return Some(first_line.to_string());
        }
        // Two-line heading: Line 1 = "Chapter 1", Line 2 = "A Guardian Rises"
        if lines.len() == 2 && lines[1].len() <= 80 && !lines[1].ends_with('.') && !lines[1].ends_with('?') && !lines[1].ends_with('!') {
            return Some(format!("{} · {}", first_line, lines[1]));
        }
        if lines.len() == 3 && lines[1].len() <= 80 && lines[2].len() <= 80 && !lines[2].ends_with('.') {
            return Some(format!("{} · {} {}", first_line, lines[1], lines[2]));
        }
        return Some(first_line.to_string());
    }

    None
}

fn markdown_to_text(source: &str) -> String {
    let mut rendered = String::new();
    let mut list_index: Vec<Option<u64>> = Vec::new();

    for event in Parser::new(source) {
        match event {
            Event::Start(pulldown_cmark::Tag::Item) => {
                if !rendered.is_empty() && !rendered.ends_with('\n') {
                    rendered.push('\n');
                }
                if let Some(Some(index)) = list_index.last_mut() {
                    rendered.push_str(&format!("{}. ", index));
                    *index += 1;
                } else {
                    rendered.push_str("• ");
                }
            }
            Event::Start(pulldown_cmark::Tag::List(start)) => {
                list_index.push(start);
                if !rendered.is_empty() && !rendered.ends_with('\n') {
                    rendered.push('\n');
                }
            }
            Event::End(pulldown_cmark::TagEnd::List(_)) => {
                list_index.pop();
                rendered.push('\n');
            }
            Event::Start(pulldown_cmark::Tag::Heading { .. })
            | Event::Start(pulldown_cmark::Tag::Paragraph) => {
                if !rendered.is_empty() && !rendered.ends_with('\n') {
                    rendered.push_str("\n\n");
                }
            }
            Event::End(pulldown_cmark::TagEnd::Heading { .. })
            | Event::End(pulldown_cmark::TagEnd::Paragraph) => {
                rendered.push('\n');
            }
            Event::Text(value) | Event::Code(value) => {
                rendered.push_str(&value);
            }
            Event::SoftBreak | Event::HardBreak => {
                rendered.push('\n');
            }
            _ => {}
        }
    }

    normalize_text(&rendered)
}

fn html_to_text(source: &str) -> (Option<String>, String) {
    static SANITIZE_REGEXES: OnceLock<Vec<Regex>> = OnceLock::new();
    let regexes = SANITIZE_REGEXES.get_or_init(|| {
        ["script", "style", "table", "svg", "nav", "footer", "header"]
            .iter()
            .map(|tag| {
                Regex::new(&format!(r"(?is)<{tag}[^>]*>.*?</{tag}>"))
                    .expect("valid block sanitizing regex")
            })
            .collect()
    });

    let mut sanitized = source.to_string();
    for pattern in regexes {
        sanitized = pattern.replace_all(&sanitized, "").into_owned();
    }

    static IMG_REGEX: OnceLock<Regex> = OnceLock::new();
    let img_pattern = IMG_REGEX
        .get_or_init(|| Regex::new(r"(?is)<img[^>]*>").expect("valid img sanitizing regex"));
    let stripped = img_pattern.replace_all(&sanitized, "");
    let document = Html::parse_document(&stripped);
    let title_selector = Selector::parse("h1, h2, h3, title").expect("valid title selector");
    let block_selector = Selector::parse("h1, h2, h3, h4, h5, h6, p, li, blockquote, pre")
        .expect("valid block selector");

    let title = document.select(&title_selector).find_map(|node| {
        let value = node.text().collect::<Vec<_>>().join(" ");
        let normalized = normalize_text(&value);
        if normalized.is_empty() {
            None
        } else {
            Some(normalized)
        }
    });

    let mut blocks = Vec::new();
    for node in document.select(&block_selector) {
        let text = node.text().collect::<Vec<_>>().join(" ");
        let normalized = normalize_text(&text);
        if !normalized.is_empty() {
            blocks.push(normalized);
        }
    }

    (title, blocks.join("\n\n"))
}

fn extract_cover(
    archive: &mut ZipArchive<fs::File>,
    manifest: &HashMap<String, (String, String, Option<String>)>,
    covers_dir: &Path,
    title: &str,
    book_path: &Path,
) -> Result<Option<String>> {
    let cover_item = manifest.values().find(|(_, media_type, properties)| {
        media_type.starts_with("image/")
            && properties
                .as_deref()
                .map(|value| value.contains("cover-image"))
                .unwrap_or(false)
    });

    let Some((href, media_type, _)) = cover_item else {
        return Ok(None);
    };

    let raw_ext = media_type.rsplit('/').next().unwrap_or("png");
    let clean_ext = raw_ext
        .split('+')
        .next()
        .unwrap_or("png")
        .chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .collect::<String>();
    let extension = if clean_ext.is_empty() { "png" } else { &clean_ext };
    let safe_title = title
        .chars()
        .map(|character| {
            if character.is_ascii_alphanumeric() {
                character
            } else {
                '-'
            }
        })
        .collect::<String>();
    let hash = stable_path_hash(book_path);
    let destination = covers_dir.join(format!("{safe_title}_{hash:016x}.{extension}"));
    let bytes = read_zip_bytes(archive, href)?;
    fs::write(&destination, bytes)
        .with_context(|| format!("failed to write {}", destination.display()))?;
    Ok(Some(destination.to_string_lossy().to_string()))
}

fn read_zip_string(archive: &mut ZipArchive<fs::File>, name: &str) -> Result<String> {
    let mut file = archive
        .by_name(name)
        .with_context(|| format!("missing archive entry {name}"))?;
    let mut data = String::new();
    file.read_to_string(&mut data)
        .with_context(|| format!("failed to read archive entry {name}"))?;
    Ok(data)
}

fn read_zip_bytes(archive: &mut ZipArchive<fs::File>, name: &str) -> Result<Vec<u8>> {
    let mut file = archive
        .by_name(name)
        .with_context(|| format!("missing archive entry {name}"))?;
    let mut bytes = Vec::new();
    file.read_to_end(&mut bytes)
        .with_context(|| format!("failed to read archive entry {name}"))?;
    Ok(bytes)
}

fn normalize_zip_path(path: &Path) -> String {
    let mut components = Vec::new();
    for component in path.components() {
        match component {
            Component::Normal(value) => components.push(value.to_string_lossy().to_string()),
            Component::ParentDir => {
                components.pop();
            }
            Component::CurDir | Component::RootDir | Component::Prefix(_) => {}
        }
    }

    components.join("/")
}

fn chapter_title_from_path(index: usize, href: &str) -> String {
    PathBuf::from(href)
        .file_stem()
        .and_then(|value| value.to_str())
        .map(|value| value.replace(['_', '-'], " "))
        .filter(|value| !value.trim().is_empty())
        .unwrap_or_else(|| format!("Chapter {}", index + 1))
}

fn normalize_text(source: &str) -> String {
    static MULTI_BLANK_LINE_REGEX: OnceLock<Regex> = OnceLock::new();
    static SPACE_BEFORE_PUNCT_REGEX: OnceLock<Regex> = OnceLock::new();
    let normalized = source
        .replace('\u{00a0}', " ")
        .replace("\r\n", "\n")
        .replace('\r', "\n")
        .replace('\t', " ");

    let lines = normalized
        .lines()
        .map(|line| line.split_whitespace().collect::<Vec<_>>().join(" "))
        .collect::<Vec<_>>();

    let compacted = lines.join("\n").replace("\n \n", "\n\n");
    let no_extra_blank_lines = MULTI_BLANK_LINE_REGEX
        .get_or_init(|| Regex::new(r"\n{3,}").expect("valid blank-line regex"))
        .replace_all(&compacted, "\n\n")
        .into_owned();

    SPACE_BEFORE_PUNCT_REGEX
        .get_or_init(|| Regex::new(r"\s+([,.;:!?])").expect("valid punctuation regex"))
        .replace_all(&no_extra_blank_lines, "$1")
        .trim()
        .to_string()
}

fn fallback_title(path: &Path) -> String {
    let stem = path
        .file_stem()
        .and_then(|value| value.to_str())
        .unwrap_or("Untitled");

    static LEADING_TRACK_REGEX: OnceLock<Regex> = OnceLock::new();
    let track_re = LEADING_TRACK_REGEX.get_or_init(|| {
        Regex::new(r"^\s*\d+[\s._-]+").expect("valid track regex")
    });
    let cleaned = track_re.replace(stem, "");
    let title = cleaned.trim().replace(['_', '-'], " ");

    let normalized = title
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");

    if normalized.is_empty() {
        stem.to_string()
    } else {
        normalized
    }
}

pub fn collapse_spaced_words(text: &str) -> String {
    static SPACED_WORD_REGEX: OnceLock<Regex> = OnceLock::new();
    static MULTI_SPACE: OnceLock<Regex> = OnceLock::new();
    let re = SPACED_WORD_REGEX.get_or_init(|| {
        Regex::new(r"\b([A-Za-z])(?:\s+([A-Za-z])){2,}\b").expect("valid spaced word regex")
    });
    let ms = MULTI_SPACE.get_or_init(|| Regex::new(r"\s{2,}|\t+").expect("valid multi space regex"));

    let mut result = String::with_capacity(text.len());
    for line in text.lines() {
        if line.contains("  ") || line.contains('\t') {
            let mut new_line = String::new();
            let mut last = 0;
            for mat in ms.find_iter(line) {
                let segment = &line[last..mat.start()];
                let collapsed = re.replace_all(segment, |caps: &regex::Captures| {
                    caps[0].split_whitespace().collect::<String>()
                });
                new_line.push_str(&collapsed);
                new_line.push_str(mat.as_str());
                last = mat.end();
            }
            let tail = &line[last..];
            let collapsed = re.replace_all(tail, |caps: &regex::Captures| {
                caps[0].split_whitespace().collect::<String>()
            });
            new_line.push_str(&collapsed);
            result.push_str(&new_line);
        } else {
            let collapsed = re.replace_all(line, |caps: &regex::Captures| {
                caps[0].split_whitespace().collect::<String>()
            });
            result.push_str(&collapsed);
        }
        result.push('\n');
    }

    if !text.ends_with('\n') && result.ends_with('\n') {
        result.pop();
    }
    result
}

fn normalize_for_comparison(text: &str) -> String {
    static STRIP_PUNCT_NUM: OnceLock<Regex> = OnceLock::new();
    let re = STRIP_PUNCT_NUM.get_or_init(|| {
        Regex::new(r#"[\d•·|\-—/.,;:!?()\[\]{}"'\\]+"#).expect("valid punct regex")
    });
    re.replace_all(&text.to_lowercase(), " ")
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

static LOWER_WORDS_BUF: OnceLock<Box<str>> = OnceLock::new();
static WORD_SET: OnceLock<HashSet<&'static str>> = OnceLock::new();

fn get_word_set() -> &'static HashSet<&'static str> {
    WORD_SET.get_or_init(|| {
        let lower_buf = LOWER_WORDS_BUF.get_or_init(|| {
            include_str!("words.txt")
                .to_ascii_lowercase()
                .into_boxed_str()
        });
        lower_buf
            .lines()
            .map(str::trim)
            .filter(|line| !line.is_empty())
            .collect()
    })
}

pub fn fix_separated_words(text: &str) -> String {
    let word_set = get_word_set();
    let mut fixed_text = String::with_capacity(text.len());
    
    for line in text.lines() {
        let words: Vec<&str> = line.split_whitespace().collect();
        if words.is_empty() {
            fixed_text.push('\n');
            continue;
        }
        
        let mut i = 0;
        let mut new_words = Vec::new();
        
        while i < words.len() {
            if i + 1 < words.len() {
                let w1 = words[i];
                let w2 = words[i + 1];
                
                let clean_w1 = to_alpha_only(w1);
                let clean_w2 = to_alpha_only(w2);
                
                if !clean_w1.is_empty() && !clean_w2.is_empty() {
                    // Do not merge two single letters into two-letter words
                    if clean_w1.len() == 1 && clean_w2.len() == 1 {
                        new_words.push(words[i].to_string());
                        i += 1;
                        continue;
                    }

                    let joined = format!("{}{}", clean_w1, clean_w2);
                    let joined_lower = joined.to_lowercase();
                    let w1_lower = clean_w1.to_lowercase();
                    let w2_lower = clean_w2.to_lowercase();
                    
                    let is_w1_valid = is_word_valid(&w1_lower, word_set);
                    let is_w2_valid = is_word_valid(&w2_lower, word_set);
                    let is_joined_valid = word_set.contains(joined_lower.as_str()) 
                        || is_contraction(&joined_lower);
                    
                    if is_joined_valid && (!is_w1_valid || !is_w2_valid) {
                        let merged = format!("{}{}", w1, w2);
                        new_words.push(merged);
                        i += 2;
                        continue;
                    }
                }
            }
            new_words.push(words[i].to_string());
            i += 1;
        }
        
        fixed_text.push_str(&new_words.join(" "));
        fixed_text.push('\n');
    }
    
    if !text.ends_with('\n') && fixed_text.ends_with('\n') {
        fixed_text.pop();
    }
    
    fixed_text
}

fn to_alpha_only(word: &str) -> String {
    word.chars().filter(|c| c.is_alphanumeric()).collect()
}

fn is_word_valid(word: &str, word_set: &HashSet<&'static str>) -> bool {
    if word.len() == 1 {
        return word == "a" || word == "i" || word == "o";
    }
    word_set.contains(word)
}

fn is_contraction(word: &str) -> bool {
    matches!(
        word,
        "cant"
            | "didnt"
            | "couldnt"
            | "shouldnt"
            | "wouldnt"
            | "isnt"
            | "arent"
            | "wasnt"
            | "werent"
            | "hasnt"
            | "havent"
            | "hadnt"
            | "dont"
            | "doesnt"
            | "im"
            | "youre"
            | "hes"
            | "shes"
            | "its"
            | "were"
            | "theyre"
            | "ive"
            | "youve"
            | "weve"
            | "theyve"
            | "id"
            | "youd"
            | "hed"
            | "shed"
            | "wed"
            | "theyd"
            | "ill"
            | "youll"
            | "hell"
            | "shell"
            | "well"
            | "theyll"
    )
}

#[cfg(test)]
mod tests {
    use std::{
        fs,
        io::Write,
        path::PathBuf,
        time::{SystemTime, UNIX_EPOCH},
    };

    use zip::write::FileOptions;

    use super::{chapters_from_text, chunk_text, markdown_to_text, normalize_text, parse_file, fix_separated_words};

    #[test]
    fn test_fix_separated_words() {
        let text = "This is a hun g man. The co mputer is oi ly.";
        let fixed = fix_separated_words(text);
        assert_eq!(fixed, "This is a hung man. The computer is oily.");
    }

    #[test]
    fn markdown_blocks_preserve_paragraphs() {
        let rendered = markdown_to_text("# Heading\n\nThis is **bold** text.\n\n- One\n- Two");
        assert!(rendered.contains("Heading"));
        assert!(rendered.contains("This is bold text."));
    }

    #[test]
    fn chunks_are_emitted_for_large_text() {
        let text = (0..200)
            .map(|_| "Long paragraph")
            .collect::<Vec<_>>()
            .join("\n\n");
        let chunks = chunk_text(&text);
        assert!(chunks.len() > 1);
    }

    #[test]
    fn chapter_headings_in_text_override_single_blob_parsing() {
        let text =
            "Front matter\n\nChapter 1\n\nFirst chapter body.\n\nChapter 2\n\nSecond chapter body.";
        let chapters = chapters_from_text(text, "Fallback");
        assert_eq!(chapters.len(), 2);
        assert_eq!(chapters[0].title, "Chapter 1");
        assert!(chapters[1].text.contains("Second chapter body."));
    }

    #[test]
    fn normalize_text_compacts_whitespace() {
        let normalized = normalize_text("A   B\r\n\r\nC");
        assert_eq!(normalized, "A B\n\nC");
    }

    #[test]
    fn epub_parser_extracts_sanitized_text() {
        let base = unique_test_path("epub");
        let epub_path = base.join("sample.epub");
        let covers_dir = base.join("covers");
        fs::create_dir_all(&covers_dir).expect("create covers dir");

        let file = fs::File::create(&epub_path).expect("create epub");
        let mut zip = zip::ZipWriter::new(file);
        let options: FileOptions<'_, ()> = FileOptions::default();

        zip.start_file("META-INF/container.xml", options)
            .expect("container entry");
        zip.write_all(
            br#"<?xml version="1.0"?>
            <container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
              <rootfiles>
                <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
              </rootfiles>
            </container>"#,
        )
        .expect("write container");

        zip.start_file("OEBPS/content.opf", options)
            .expect("opf entry");
        zip.write_all(
            br#"<?xml version="1.0" encoding="UTF-8"?>
            <package version="3.0" xmlns="http://www.idpf.org/2007/opf">
              <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
                <dc:title>Fixture EPUB</dc:title>
                <dc:creator>Test Author</dc:creator>
              </metadata>
              <manifest>
                <item id="chapter1" href="chapter1.xhtml" media-type="application/xhtml+xml"/>
              </manifest>
              <spine>
                <itemref idref="chapter1"/>
              </spine>
            </package>"#,
        )
        .expect("write opf");

        zip.start_file("OEBPS/chapter1.xhtml", options)
            .expect("chapter entry");
        zip.write_all(
            br#"<?xml version="1.0" encoding="UTF-8"?>
            <html xmlns="http://www.w3.org/1999/xhtml">
              <body>
                <h1>Chapter Alpha</h1>
                <p>Hello <strong>world</strong>.</p>
                <table><tr><td>should disappear</td></tr></table>
                <img src="cover.png" alt="ignored" />
              </body>
            </html>"#,
        )
        .expect("write chapter");
        zip.finish().expect("finish epub");

        let parsed = parse_file(&epub_path, &covers_dir).expect("parse epub");
        assert_eq!(parsed.title, "Fixture EPUB");
        assert_eq!(parsed.author.as_deref(), Some("Test Author"));
        assert_eq!(parsed.chapters.len(), 1);
        assert!(parsed.chapters[0].text.contains("Hello world."));
        assert!(!parsed.chapters[0].text.contains("should disappear"));
    }

    #[test]
    fn epub_parser_resolves_parent_relative_manifest_paths() {
        let base = unique_test_path("epub-relative");
        let epub_path = base.join("relative.epub");
        let covers_dir = base.join("covers");
        fs::create_dir_all(&covers_dir).expect("create covers dir");

        let file = fs::File::create(&epub_path).expect("create epub");
        let mut zip = zip::ZipWriter::new(file);
        let options: FileOptions<'_, ()> = FileOptions::default();

        zip.start_file("META-INF/container.xml", options)
            .expect("container entry");
        zip.write_all(
            br#"<?xml version="1.0"?>
            <container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
              <rootfiles>
                <rootfile full-path="OPS/content.opf" media-type="application/oebps-package+xml"/>
              </rootfiles>
            </container>"#,
        )
        .expect("write container");

        zip.start_file("OPS/content.opf", options)
            .expect("opf entry");
        zip.write_all(
            br#"<?xml version="1.0" encoding="UTF-8"?>
            <package version="3.0" xmlns="http://www.idpf.org/2007/opf">
              <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
                <dc:title>Relative EPUB</dc:title>
              </metadata>
              <manifest>
                <item id="chapter1" href="../Text/chapter1.xhtml" media-type="application/xhtml+xml"/>
              </manifest>
              <spine>
                <itemref idref="chapter1"/>
              </spine>
            </package>"#,
        )
        .expect("write opf");

        zip.start_file("Text/chapter1.xhtml", options)
            .expect("chapter entry");
        zip.write_all(
            br#"<?xml version="1.0" encoding="UTF-8"?>
            <html xmlns="http://www.w3.org/1999/xhtml">
              <body>
                <h1>Chapter Beta</h1>
                <p>Resolved through a parent directory hop.</p>
              </body>
            </html>"#,
        )
        .expect("write chapter");
        zip.finish().expect("finish epub");

        let parsed = parse_file(&epub_path, &covers_dir).expect("parse epub");
        assert_eq!(parsed.title, "Relative EPUB");
        assert_eq!(parsed.chapters.len(), 1);
        assert!(parsed.chapters[0]
            .text
            .contains("Resolved through a parent directory hop."));
        assert_ne!(
            parsed.chapters[0].text,
            "This EPUB did not expose readable XHTML content."
        );
    }

    #[test]
    fn test_collapse_spaced_words() {
        use super::collapse_spaced_words;
        assert_eq!(collapse_spaced_words("C H A P T E R   01"), "CHAPTER   01");
        assert_eq!(
            collapse_spaced_words("D E S T I N Y   B E D T I M E   S T O R I E S"),
            "DESTINY   BEDTIME   STORIES"
        );
        assert_eq!(collapse_spaced_words("P R O L O G U E"), "PROLOGUE");
        assert_eq!(
            collapse_spaced_words("Normal text with a and I."),
            "Normal text with a and I."
        );
    }

    #[test]
    fn test_detect_chapter_heading_title() {
        use super::detect_chapter_heading_title;
        assert_eq!(
            detect_chapter_heading_title("CHAPTER 1\nA Guardian Rises").as_deref(),
            Some("CHAPTER 1 · A Guardian Rises")
        );
        assert_eq!(
            detect_chapter_heading_title("Chapter 02 • The Hive").as_deref(),
            Some("Chapter 02 • The Hive")
        );
        assert_eq!(
            detect_chapter_heading_title("# Chapter 3").as_deref(),
            Some("Chapter 3")
        );
        assert_eq!(
            detect_chapter_heading_title("Just a normal paragraph with sentences.").as_deref(),
            None
        );
    }

    #[test]
    fn extracted_json_roundtrip_preserves_pdf_chapters_and_utf16_offsets() {
        use super::{chapters_from_pdf_toc, clean_pdf_pages};
        let raw_pages = vec![
            "THE BLACK GARDEN • 1\nD E S T I N Y   S E R I E S\nC H A P T E R   01\nA Guardian Rises\n“Wait—what…” There are stories.".to_string(),
            "THE BLACK GARDEN • 2\nD E S T I N Y   S E R I E S\nC H A P T E R   02\nThe Hive\nSecond chapter body.".to_string(),
            "THE BLACK GARDEN • 3\nD E S T I N Y   S E R I E S\nC H A P T E R   03\nBlack Heart\nThird chapter body.".to_string(),
        ];
        let cleaned = clean_pdf_pages(&raw_pages, "The Black Garden");
        let toc = vec![
            ("Chapter 01 · A Guardian Rises".to_string(), 1),
            ("Chapter 02 · The Hive".to_string(), 2),
            ("Chapter 03 · Black Heart".to_string(), 3),
        ];
        let chapters = chapters_from_pdf_toc(&toc, &cleaned, raw_pages.len());
        assert_eq!(chapters.len(), 3);
        assert!(!chapters[0].text.contains("THE BLACK GARDEN •"));
        assert!(!chapters[0].text.contains("DESTINY"));
        assert_eq!(chapters[0].start, 0);
        assert_eq!(chapters[0].end, chapters[0].text.encode_utf16().count());
        assert_eq!(chapters[1].start, chapters[0].end);
        assert_eq!(chapters[2].start, chapters[1].end);

        let base = unique_test_path("json-cache");
        let json_path = base.join("extracted.json");
        let import = crate::models::ParsedImport {
            title: "The Black Garden".to_string(),
            author: None,
            format: "pdf".to_string(),
            cover_path: None,
            total_chars: chapters.last().unwrap().end as i64,
            chapters,
        };
        fs::write(&json_path, serde_json::to_string(&import).expect("serialize")).expect("write json");
        let reloaded = parse_file(&json_path, &base).expect("reload json");
        assert_eq!(reloaded.format, "pdf");
        assert_eq!(reloaded.title, "The Black Garden");
        assert_eq!(reloaded.chapters.len(), 3);
        assert_eq!(reloaded.chapters[0].title, "Chapter 01 · A Guardian Rises");
        assert_eq!(reloaded.total_chars, import.total_chars);
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn pdf_cleanup_preserves_drop_caps_prose_mentions_and_trailing_title_words() {
        use super::{chapters_from_pdf_toc, clean_pdf_pages};
        let raw_pages = vec![
            "THE BLACK GARDEN • 1\nCHAPTER I\nThe Hive\nWe thought the Hive had vanished into the garden.".to_string(),
            "THE BLACK GARDEN • 2\nCHAPTER II\nA Rising Storm\nT\nhere was silence across the black\ngarden.".to_string(),
        ];
        let cleaned = clean_pdf_pages(&raw_pages, "The Black Garden");
        assert!(cleaned[0].ends_with("into the garden."));
        assert!(cleaned[1].ends_with("garden."));

        let toc = vec![
            ("Chapter I · The Hive".to_string(), 1),
            ("Chapter II · A Rising Storm".to_string(), 2),
        ];
        let chapters = chapters_from_pdf_toc(&toc, &cleaned, raw_pages.len());
        assert_eq!(chapters.len(), 2);
        assert!(chapters[0].text.contains("We thought the Hive had vanished into the garden."));
        assert!(chapters[1].text.contains("T\n\nhere was silence"));
    }

    fn unique_test_path(label: &str) -> PathBuf {
        let suffix = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("time went backwards")
            .as_nanos();
        let base = std::env::temp_dir().join(format!("typeread-{label}-{suffix}"));
        fs::create_dir_all(&base).expect("create temp test dir");
        base
    }
}
