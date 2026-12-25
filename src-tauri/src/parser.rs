mod pdf_layout;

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
const MAX_TEXT_BYTES: u64 = 64 * 1024 * 1024;
const MAX_PDF_BYTES: u64 = 128 * 1024 * 1024;
const MAX_COVER_BYTES: u64 = 8 * 1024 * 1024;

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


/// Reads a plain-text source, honouring UTF-8/UTF-16 byte-order marks (the BOM is stripped so
/// it never becomes an invisible, untypeable first character) and falling back to
/// Windows-1252 for legacy files that are not valid UTF-8.
fn decode_text_bytes(bytes: Vec<u8>) -> String {
    if let Some((encoding, bom_len)) = encoding_rs::Encoding::for_bom(&bytes) {
        let (text, _) = encoding.decode_without_bom_handling(&bytes[bom_len..]);
        return text.into_owned();
    }
    match String::from_utf8(bytes) {
        Ok(text) => text,
        Err(err) => {
            let (text, _, _) = encoding_rs::WINDOWS_1252.decode(err.as_bytes());
            text.into_owned()
        }
    }
}

fn read_text_source(path: &Path) -> Result<String> {
    let meta = fs::metadata(path).with_context(|| format!("failed to inspect {}", path.display()))?;
    if meta.len() > MAX_TEXT_BYTES {
        bail!("Text file exceeds maximum supported size (64 MB).");
    }
    let bytes = fs::read(path).with_context(|| format!("failed to read {}", path.display()))?;
    Ok(decode_text_bytes(bytes))
}

fn parse_txt(path: &Path) -> Result<ParsedImport> {
    let source = read_text_source(path)?;
    let title = fallback_title(path);
    let chapters = chapters_from_text(&source, &title);
    if chapters.is_empty() {
        bail!("No readable text content found in file.");
    }
    Ok(ParsedImport {
        title,
        author: None,
        format: "txt".to_string(),
        cover_path: None,
        total_chars: total_utf16_chars(&chapters),
        chapters,
    })
}

fn fence_delimiter(line: &str) -> Option<(char, usize)> {
    let trimmed = line.trim_start();
    let leading_spaces = line.len().saturating_sub(trimmed.len());
    if leading_spaces > 3 {
        return None;
    }
    let first = trimmed.chars().next()?;
    if first != '`' && first != '~' {
        return None;
    }
    let count = trimmed.chars().take_while(|&c| c == first).count();
    if count < 3 {
        return None;
    }
    if first == '`' && trimmed[count..].contains('`') {
        return None;
    }
    Some((first, count))
}

fn is_closing_fence(line: &str, fence_char: char, fence_len: usize) -> bool {
    let trimmed = line.trim_start();
    let leading_spaces = line.len().saturating_sub(trimmed.len());
    if leading_spaces > 3 {
        return false;
    }
    let count = trimmed.chars().take_while(|&c| c == fence_char).count();
    count >= fence_len && trimmed[count..].trim().is_empty()
}

fn parse_markdown(path: &Path) -> Result<ParsedImport> {
    let raw_source = read_text_source(path)?;
    let source = raw_source.replace("\r\n", "\n").replace('\r', "\n");
    let fallback = fallback_title(path);
    let mut sections: Vec<(Option<String>, String)> = Vec::new();
    let mut current_title: Option<String> = None;
    let mut current_body = String::new();
    let mut active_fence: Option<(char, usize)> = None;

    for line in source.lines() {
        if let Some((fence_char, fence_len)) = active_fence {
            current_body.push_str(line);
            current_body.push('\n');
            if is_closing_fence(line, fence_char, fence_len) {
                active_fence = None;
            }
            continue;
        }

        if let Some(fence) = fence_delimiter(line) {
            active_fence = Some(fence);
            current_body.push_str(line);
            current_body.push('\n');
            continue;
        }

        if let Some(title) = line
            .strip_prefix("# ")
            .or_else(|| line.strip_prefix("## "))
            .or_else(|| line.strip_prefix("### "))
        {
            if !current_body.trim().is_empty() {
                sections.push((current_title.clone(), current_body.trim().to_string()));
                current_body.clear();
            }
            let plain_title = markdown_to_text(title.trim());
            let clean_title = plain_title.trim();
            if !clean_title.is_empty() {
                current_title = Some(clean_title.to_string());
            }
        } else {
            current_body.push_str(line);
            current_body.push('\n');
        }
    }

    if !current_body.trim().is_empty() {
        sections.push((current_title.clone(), current_body.trim().to_string()));
    }

    if sections.is_empty() {
        let rendered_source = markdown_to_text(&source);
        if !rendered_source.trim().is_empty() {
            sections.push((current_title.clone(), rendered_source));
        }
    }

    let chapters = if sections.len() > 1 {
        build_chapters(
            sections
                .into_iter()
                .enumerate()
                .filter_map(|(index, (explicit_title, body))| {
                    let text = markdown_to_text(&body);
                    if text.trim().is_empty() {
                        None
                    } else {
                        let chapter_title = explicit_title.clone().unwrap_or_else(|| fallback.clone());
                        let final_text = if let Some(heading) = explicit_title {
                            prepend_heading(&heading, &text)
                        } else {
                            text
                        };
                        Some((index, chapter_title, final_text))
                    }
                })
                .collect(),
        )
    } else if let Some((explicit_title, body)) = sections.into_iter().next() {
        let single_title = explicit_title.clone().unwrap_or_else(|| fallback.clone());
        let rendered = markdown_to_text(&body);
        if rendered.trim().is_empty() {
            Vec::new()
        } else if let Some(heading) = explicit_title {
            chapters_from_text(&prepend_heading(&heading, &rendered), &single_title)
        } else {
            chapters_from_text(&rendered, &single_title)
        }
    } else {
        Vec::new()
    };

    if chapters.is_empty() {
        bail!("No readable text content found in file.");
    }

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
    let meta = fs::metadata(path).with_context(|| format!("failed to inspect PDF {}", path.display()))?;
    if meta.len() > MAX_PDF_BYTES {
        bail!("PDF file exceeds maximum supported size (128 MB).");
    }
    let bytes = fs::read(path).with_context(|| format!("failed to read PDF {}", path.display()))?;
    let title = fallback_title(path);

    let mut document = pdf_extract::Document::load_mem(&bytes)
        .with_context(|| format!("failed to read PDF {}", path.display()))?;
    if document.is_encrypted() {
        document
            .decrypt("")
            .map_err(|_| anyhow!("This PDF is password-protected or encrypted and cannot be imported."))?;
    }
    let raw_pages = pdf_layout::extract_pages(&document)
        .with_context(|| format!("failed to extract text from PDF {}", path.display()))?;
    let cleaned_pages = clean_pdf_pages(&raw_pages, &title);

    let mut chapters = Vec::new();
    if let Ok(toc) = document.get_toc() {
        let toc_items: Vec<_> = toc.toc.into_iter().map(|item| (item.title, item.page)).collect();
        chapters = chapters_from_pdf_toc(&toc_items, &cleaned_pages, raw_pages.len());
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

    if chapters.is_empty() {
        if !raw_pages.is_empty() {
            bail!("No selectable text found in PDF (it appears to be a scanned image PDF without OCR).");
        }
        bail!("No readable text content found in file.");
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
        if fixed_body.trim().is_empty() {
            continue;
        }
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
    let mut remaining_archive_bytes = MAX_ARCHIVE_TOTAL_BYTES;
    let container_xml = read_zip_string_budgeted(
        &mut archive,
        "META-INF/container.xml",
        &mut remaining_archive_bytes,
    )?;
    let container = Document::parse(&container_xml).context("failed to parse container.xml")?;
    let rootfile_path = container
        .descendants()
        .find(|node| node.has_tag_name("rootfile"))
        .and_then(|node| node.attribute("full-path"))
        .ok_or_else(|| anyhow!("missing package rootfile in epub"))?;

    let opf_xml =
        read_zip_string_budgeted(&mut archive, rootfile_path, &mut remaining_archive_bytes)?;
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
            let clean_href = strip_href_query_fragment(href);
            let decoded_href = percent_decode(clean_href);
            manifest.insert(
                id.to_string(),
                (
                    normalize_zip_path(&package_dir.join(decoded_href)),
                    media_type.to_string(),
                    item.attribute("properties").map(str::to_string),
                ),
            );
        }
    }

    let epub2_cover_id = opf
        .descendants()
        .find(|node| {
            node.tag_name().name() == "meta"
                && node
                    .attribute("name")
                    .map(|n| n.eq_ignore_ascii_case("cover"))
                    .unwrap_or(false)
        })
        .and_then(|node| node.attribute("content"))
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_string);

    let cover_path = extract_cover(
        &mut archive,
        &manifest,
        epub2_cover_id.as_deref(),
        covers_dir,
        &title,
        path,
        &mut remaining_archive_bytes,
    )?;
    let mut seen_spine_paths: HashSet<String> = HashSet::new();
    let mut explicit_sections: Vec<(usize, String, String)> = Vec::new();
    let spine_items: Vec<(usize, String)> = opf
        .descendants()
        .filter(|node| node.tag_name().name() == "itemref")
        .filter_map(|itemref| itemref.attribute("idref"))
        .enumerate()
        .filter_map(|(index, idref)| manifest.get(idref).map(|entry| (index, entry)))
        .filter(|(_, (_, media_type, _))| media_type.contains("html"))
        .map(|(index, (href, _, _))| (index, href.clone()))
        .collect();

    for (index, href) in spine_items {
        let decoded_href = percent_decode(&href);
        if !seen_spine_paths.insert(decoded_href.clone()) {
            continue;
        }
        match read_zip_string_budgeted(&mut archive, &href, &mut remaining_archive_bytes) {
            Ok(html) => {
                let (detected_title, text) = html_to_text(&html);
                if !text.trim().is_empty() {
                    let chapter_title = detected_title
                        .unwrap_or_else(|| chapter_title_from_path(index, &decoded_href));
                    explicit_sections.push((index, chapter_title, text));
                }
            }
            Err(err) => {
                if is_archive_size_limit_error(&err) {
                    return Err(err);
                }
            }
        }
    }

    if explicit_sections.is_empty() {
        bail!("No readable text content found in EPUB. The file may be image-only or DRM-protected.");
    }
    let mut chapters = if explicit_sections.len() <= 2 {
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
    } else {
        build_chapters(explicit_sections)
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
    let len = utf16_len(&normalized);
    BookChapter {
        id: format!("chapter-{index}"),
        title: title.to_string(),
        start: 0,
        end: len,
        text: normalized,
        chunks: Vec::new(),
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

        if let Some((mut heading_title, trailing_body)) = split_chapter_heading_block(block) {
            // Check if the next block is a chapter subtitle/name (e.g., line 1: "CHAPTER 01", next block: "A Guardian Rises")
            if trailing_body.is_none()
                && i + 1 < blocks.len()
                && !heading_title.contains(':')
                && !heading_title.contains(" • ")
                && !heading_title.contains(" · ")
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
            if let Some(body) = trailing_body {
                current_blocks.push(body);
            }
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

    let paragraphs: Vec<&str> = normalized
        .split("\n\n")
        .map(str::trim)
        .filter(|paragraph| !paragraph.is_empty())
        .collect();

    let mut chunks = Vec::new();
    let mut current = String::new();

    for paragraph in paragraphs {
        let mut sentences = Vec::new();
        let mut last_end = 0;
        for mat in sentence_regex.find_iter(paragraph) {
            let trimmed = paragraph[last_end..mat.end()].trim();
            if !trimmed.is_empty() {
                sentences.push(trimmed.to_string());
            }
            last_end = mat.end();
        }
        let tail = paragraph[last_end..].trim();
        if !tail.is_empty() {
            sentences.push(tail.to_string());
        }
        if sentences.is_empty() {
            sentences.push(paragraph.to_string());
        }

        for (sentence_idx, sentence) in sentences.into_iter().enumerate() {
            let separator = if current.is_empty() {
                ""
            } else if sentence_idx == 0 {
                "\n\n"
            } else {
                " "
            };

            let candidate_len = current.len() + separator.len() + sentence.len();
            if candidate_len > target && !current.is_empty() {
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

            current.push_str(separator);
            current.push_str(&sentence);
        }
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

fn is_valid_roman_numeral(token: &str) -> bool {
    static ROMAN_REGEX: OnceLock<Regex> = OnceLock::new();
    let roman_re = ROMAN_REGEX.get_or_init(|| {
        Regex::new(
            r"(?i)^(?:m{1,4}(?:cm|cd|d?c{0,3})?(?:xc|xl|l?x{0,3})?(?:ix|iv|v?i{0,3})?|(?:cm|cd|d?c{1,3}|d)(?:xc|xl|l?x{0,3})?(?:ix|iv|v?i{0,3})?|(?:xc|xl|l?x{1,3}|l)(?:ix|iv|v?i{0,3})?|(?:ix|iv|v?i{1,3}|v))$",
        )
        .expect("valid roman numeral regex")
    });
    !token.is_empty() && roman_re.is_match(token)
}

fn is_number_word(token: &str) -> bool {
    let lower = token.to_ascii_lowercase();
    let parts: Vec<&str> = lower.split('-').collect();
    !parts.is_empty()
        && parts.iter().all(|part| {
            matches!(
                *part,
                "zero"
                    | "one"
                    | "two"
                    | "three"
                    | "four"
                    | "five"
                    | "six"
                    | "seven"
                    | "eight"
                    | "nine"
                    | "ten"
                    | "eleven"
                    | "twelve"
                    | "thirteen"
                    | "fourteen"
                    | "fifteen"
                    | "sixteen"
                    | "seventeen"
                    | "eighteen"
                    | "nineteen"
                    | "twenty"
                    | "thirty"
                    | "forty"
                    | "fifty"
                    | "sixty"
                    | "seventy"
                    | "eighty"
                    | "ninety"
                    | "hundred"
                    | "thousand"
                    | "first"
                    | "second"
                    | "third"
                    | "fourth"
                    | "fifth"
                    | "sixth"
                    | "seventh"
                    | "eighth"
                    | "ninth"
                    | "tenth"
                    | "eleventh"
                    | "twelfth"
            )
        })
}

fn is_chapter_numeral_token(token: &str) -> bool {
    let trimmed = token.trim_end_matches([':', '.', '-', '–', '—', '•', '·']);
    if trimmed.is_empty() {
        return false;
    }
    if trimmed.chars().all(|c| c.is_ascii_digit() || c == '.') && trimmed.chars().any(|c| c.is_ascii_digit()) {
        return true;
    }
    is_valid_roman_numeral(trimmed) || is_number_word(trimmed)
}

fn ends_with_sentence_punctuation(text: &str) -> bool {
    text.trim_end()
        .ends_with(['.', '?', '!', '"', '\'', '\u{201d}', '\u{2019}'])
}

fn matches_chapter_heading_line(first_line: &str) -> bool {
    static CHAPTER_PREFIX_REGEX: OnceLock<Regex> = OnceLock::new();
    static STRUCTURAL_PREFIX_REGEX: OnceLock<Regex> = OnceLock::new();
    static STANDALONE_REGEX: OnceLock<Regex> = OnceLock::new();

    let trimmed = first_line.trim();
    let has_sentence_end = ends_with_sentence_punctuation(trimmed);

    // Match "Chapter <numeral>[.]" or "Chapter <numeral><sep> <title>" or "Chapter <numeral> <Title>"
    let chapter_prefix = CHAPTER_PREFIX_REGEX.get_or_init(|| {
        Regex::new(r"(?i)^chapter\s+([^\s:–—•·]+)(.*)$")
            .expect("valid chapter prefix regex")
    });
    if let Some(caps) = chapter_prefix.captures(trimmed) {
        let token = caps.get(1).map(|m| m.as_str()).unwrap_or("");
        let rest = caps.get(2).map(|m| m.as_str()).unwrap_or("").trim_start();
        if is_chapter_numeral_token(token) {
            if rest.is_empty() {
                return true;
            }
            if rest.starts_with([':', '-', '–', '—', '•', '·'])
                || token.ends_with([':', '.', '-', '–', '—', '•', '·'])
            {
                return true;
            }
            return !has_sentence_end;
        }
    }

    let structural_prefix = STRUCTURAL_PREFIX_REGEX.get_or_init(|| {
        Regex::new(r"(?i)^(?:part|section|book|act|scene|volume|episode)\s+([^\s:–—•·]+)(.*)$")
            .expect("valid structural prefix regex")
    });
    if let Some(caps) = structural_prefix.captures(trimmed) {
        let token = caps.get(1).map(|m| m.as_str()).unwrap_or("");
        let rest = caps.get(2).map(|m| m.as_str()).unwrap_or("").trim_start();
        if is_chapter_numeral_token(token) {
            if rest.is_empty() {
                return true;
            }
            if rest.starts_with([':', '-', '–', '—', '•', '·'])
                || token.ends_with([':', '.', '-', '–', '—', '•', '·'])
            {
                return true;
            }
            return !has_sentence_end;
        }
    }

    let standalone = STANDALONE_REGEX.get_or_init(|| {
        Regex::new(r"(?i)^(?:prologue|epilogue|interlude|introduction|conclusion|preface|afterword)(.*)$")
            .expect("valid standalone heading regex")
    });
    if let Some(caps) = standalone.captures(trimmed) {
        let rest = caps.get(1).map(|m| m.as_str()).unwrap_or("");
        let rest_trimmed = rest.trim_start();
        if rest_trimmed.is_empty() || rest_trimmed == "." {
            return true;
        }
        if rest_trimmed.starts_with([':', '-', '–', '—', '•', '·']) {
            let after_sep = rest_trimmed
                .trim_start_matches([':', '-', '–', '—', '•', '·'])
                .trim();
            return !after_sep.is_empty();
        }
        // Only allow standalone keyword followed by whitespace + numeral (e.g., "Prologue 1", "Prologue II")
        if rest.starts_with(char::is_whitespace) {
            let mut tokens = rest_trimmed.split_whitespace();
            if let Some(num_token) = tokens.next() {
                if is_chapter_numeral_token(num_token) {
                    if let Some(next_tok) = tokens.next() {
                        return next_tok.starts_with([':', '-', '–', '—', '•', '·'])
                            || num_token.ends_with([':', '.', '-', '–', '—', '•', '·']);
                    }
                    return true;
                }
            }
        }
        return false;
    }

    false
}

fn split_chapter_heading_block(block: &str) -> Option<(String, Option<String>)> {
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
    if !matches_chapter_heading_line(first_line) {
        return None;
    }

    if lines.len() == 1 {
        return Some((first_line.to_string(), None));
    }
    if lines.len() == 2 && lines[1].len() <= 80 && !ends_with_sentence_punctuation(lines[1]) {
        return Some((format!("{} · {}", first_line, lines[1]), None));
    }
    if lines.len() == 3
        && lines[1].len() <= 80
        && !ends_with_sentence_punctuation(lines[1])
        && lines[2].len() <= 80
        && !ends_with_sentence_punctuation(lines[2])
    {
        return Some((format!("{} · {} {}", first_line, lines[1], lines[2]), None));
    }
    if lines.len() == 3 && lines[1].len() <= 80 && !ends_with_sentence_punctuation(lines[1]) {
        return Some((
            format!("{} · {}", first_line, lines[1]),
            Some(lines[2].to_string()),
        ));
    }

    Some((first_line.to_string(), Some(lines[1..].join("\n"))))
}

fn detect_chapter_heading_title(block: &str) -> Option<String> {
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
    if matches_chapter_heading_line(first_line) {
        if lines.len() == 1 {
            return Some(first_line.to_string());
        }
        // Two-line heading: Line 1 = "Chapter 1", Line 2 = "A Guardian Rises"
        if lines.len() == 2 && lines[1].len() <= 80 && !ends_with_sentence_punctuation(lines[1]) {
            return Some(format!("{} · {}", first_line, lines[1]));
        }
        if lines.len() == 3 && lines[1].len() <= 80 && lines[2].len() <= 80 && !ends_with_sentence_punctuation(lines[2]) {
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
            | Event::Start(pulldown_cmark::Tag::Paragraph)
            | Event::Start(pulldown_cmark::Tag::CodeBlock(_)) => {
                if !rendered.is_empty() && !rendered.ends_with('\n') {
                    rendered.push_str("\n\n");
                }
            }
            Event::End(pulldown_cmark::TagEnd::Heading { .. })
            | Event::End(pulldown_cmark::TagEnd::Paragraph)
            | Event::End(pulldown_cmark::TagEnd::CodeBlock) => {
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

const MAX_ZIP_ENTRY_BYTES: u64 = 64 * 1024 * 1024;
const MAX_ARCHIVE_TOTAL_BYTES: u64 = 256 * 1024 * 1024;
const MAX_HTML_DEPTH: usize = 256;

fn is_backlink_element(el: &scraper::node::Element) -> bool {
    if el.attr("role") == Some("doc-backlink") {
        return true;
    }
    el.attr("epub:type")
        .map(|val| val.split_whitespace().any(|tok| tok == "backlink"))
        .unwrap_or(false)
}

fn collect_inline_text(
    node: scraper::ElementRef<'_>,
    preserve_newlines: bool,
    depth: usize,
) -> String {
    if depth >= MAX_HTML_DEPTH {
        return String::new();
    }
    let mut out = String::new();
    for child in node.children() {
        match child.value() {
            scraper::Node::Text(text) => {
                if preserve_newlines {
                    out.push_str(text);
                } else {
                    for ch in text.chars() {
                        if ch == '\r' || ch == '\n' || ch == '\t' {
                            out.push(' ');
                        } else {
                            out.push(ch);
                        }
                    }
                }
            }
            scraper::Node::Element(el) => {
                let tag = el.name();
                if matches!(
                    tag,
                    "script" | "style" | "svg" | "nav" | "footer" | "header" | "img"
                ) || is_backlink_element(el)
                {
                    continue;
                }
                if tag == "br" {
                    out.push('\n');
                } else if let Some(child_ref) = scraper::ElementRef::wrap(child) {
                    out.push_str(&collect_inline_text(
                        child_ref,
                        preserve_newlines || tag == "pre",
                        depth + 1,
                    ));
                }
            }
            _ => {}
        }
    }
    out
}

fn flush_html_inline(inline_buf: &mut String, blocks: &mut Vec<String>) {
    let normalized = normalize_text(inline_buf);
    if !normalized.is_empty() {
        blocks.push(normalized);
    }
    inline_buf.clear();
}

fn walk_html_element(
    element: scraper::ElementRef<'_>,
    inline_buf: &mut String,
    blocks: &mut Vec<String>,
    in_pre: bool,
    depth: usize,
) {
    if depth >= MAX_HTML_DEPTH {
        return;
    }
    let tag = element.value().name();
    if matches!(
        tag,
        "head"
            | "script"
            | "style"
            | "svg"
            | "nav"
            | "footer"
            | "header"
            | "noscript"
            | "template"
            | "img"
    ) || is_backlink_element(element.value())
    {
        return;
    }
    if tag == "br" {
        inline_buf.push('\n');
        return;
    }
    if tag == "hr" {
        flush_html_inline(inline_buf, blocks);
        return;
    }

    let is_block = matches!(
        tag,
        "h1" | "h2"
            | "h3"
            | "h4"
            | "h5"
            | "h6"
            | "p"
            | "li"
            | "blockquote"
            | "pre"
            | "div"
            | "section"
            | "article"
            | "aside"
            | "main"
            | "ul"
            | "ol"
            | "dl"
            | "dt"
            | "dd"
            | "figure"
            | "figcaption"
            | "table"
            | "caption"
            | "tr"
            | "address"
    );

    if is_block {
        flush_html_inline(inline_buf, blocks);
    }

    let next_pre = in_pre || tag == "pre";
    for child in element.children() {
        match child.value() {
            scraper::Node::Text(text) => {
                if next_pre {
                    inline_buf.push_str(text);
                } else {
                    for ch in text.chars() {
                        if ch == '\r' || ch == '\n' || ch == '\t' {
                            inline_buf.push(' ');
                        } else {
                            inline_buf.push(ch);
                        }
                    }
                }
            }
            scraper::Node::Element(_) => {
                if let Some(child_el) = scraper::ElementRef::wrap(child) {
                    walk_html_element(child_el, inline_buf, blocks, next_pre, depth + 1);
                }
            }
            _ => {}
        }
    }

    // Cells stay on one row and retain an explicit word boundary.
    if matches!(tag, "th" | "td") {
        inline_buf.push(' ');
    }
    if is_block {
        flush_html_inline(inline_buf, blocks);
    }
}

fn html_to_text(source: &str) -> (Option<String>, String) {
    static SELF_CLOSING_SKIP_REGEX: OnceLock<Regex> = OnceLock::new();
    let self_closing_pattern = SELF_CLOSING_SKIP_REGEX.get_or_init(|| {
        Regex::new(
            r#"(?is)<(?:script|style|svg|nav|footer|header|noscript|template)(?:\s(?:[^>"']|"[^"]*"|'[^']*')*)?/>"#,
        )
        .expect("valid self-closing tag sanitizing regex")
    });
    let sanitized = self_closing_pattern.replace_all(source, "");
    let document = Html::parse_document(&sanitized);
    let title_selector = Selector::parse("h1, h2, h3, title").expect("valid title selector");
    let body_selector = Selector::parse("body").expect("valid body selector");

    let title = document.select(&title_selector).find_map(|node| {
        let has_skipped_ancestor = node.ancestors().any(|ancestor| {
            ancestor
                .value()
                .as_element()
                .map(|el| {
                    matches!(
                        el.name(),
                        "script"
                            | "style"
                            | "svg"
                            | "nav"
                            | "footer"
                            | "header"
                            | "noscript"
                            | "template"
                    )
                })
                .unwrap_or(false)
        });
        if has_skipped_ancestor {
            return None;
        }
        let value = collect_inline_text(node, false, 0);
        let normalized = normalize_text(&value);
        if normalized.is_empty() {
            None
        } else {
            Some(normalized)
        }
    });

    let mut blocks = Vec::new();
    let mut inline_buf = String::new();
    if let Some(body) = document.select(&body_selector).next() {
        walk_html_element(body, &mut inline_buf, &mut blocks, false, 0);
    } else {
        walk_html_element(document.root_element(), &mut inline_buf, &mut blocks, false, 0);
    }
    flush_html_inline(&mut inline_buf, &mut blocks);

    (title, blocks.join("\n\n"))
}

fn extract_cover(
    archive: &mut ZipArchive<fs::File>,
    manifest: &HashMap<String, (String, String, Option<String>)>,
    epub2_cover_id: Option<&str>,
    covers_dir: &Path,
    title: &str,
    book_path: &Path,
    remaining_archive_bytes: &mut u64,
) -> Result<Option<String>> {
    let cover_item = manifest
        .values()
        .find(|(_, media_type, properties)| {
            media_type.starts_with("image/")
                && properties
                    .as_deref()
                    .map(|value| value.contains("cover-image"))
                    .unwrap_or(false)
        })
        .or_else(|| {
            epub2_cover_id.and_then(|cover_id| {
                manifest
                    .get(cover_id)
                    .filter(|(_, media_type, _)| media_type.starts_with("image/"))
            })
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
        .take(16)
        .collect::<String>();
    let extension = if clean_ext.is_empty() { "png" } else { &clean_ext };
    let mut safe_title: String = title
        .chars()
        .map(|character| {
            if character.is_ascii_alphanumeric() {
                character
            } else {
                '-'
            }
        })
        .take(64)
        .collect();
    if safe_title.is_empty() {
        safe_title.push_str("cover");
    }
    let hash = stable_path_hash(book_path);
    let destination = covers_dir.join(format!("{safe_title}_{hash:016x}.{extension}"));
    let mut cover_budget = (*remaining_archive_bytes).min(MAX_COVER_BYTES);
    let bytes = match read_zip_bytes_budgeted(archive, href, &mut cover_budget) {
        Ok(bytes) => {
            *remaining_archive_bytes = remaining_archive_bytes.saturating_sub(bytes.len() as u64);
            bytes
        }
        Err(err) if is_archive_size_limit_error(&err) => return Err(err),
        Err(_) => return Ok(None),
    };
    fs::write(&destination, bytes)
        .with_context(|| format!("failed to write {}", destination.display()))?;
    Ok(Some(destination.to_string_lossy().to_string()))
}

fn strip_href_query_fragment(href: &str) -> &str {
    href.split(['#', '?']).next().unwrap_or(href)
}

fn hex_val(byte: u8) -> Option<u8> {
    match byte {
        b'0'..=b'9' => Some(byte - b'0'),
        b'a'..=b'f' => Some(byte - b'a' + 10),
        b'A'..=b'F' => Some(byte - b'A' + 10),
        _ => None,
    }
}

fn percent_decode(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let (Some(hi), Some(lo)) = (hex_val(bytes[i + 1]), hex_val(bytes[i + 2])) {
                out.push((hi << 4) | lo);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8(out).unwrap_or_else(|err| String::from_utf8_lossy(err.as_bytes()).into_owned())
}

fn is_archive_size_limit_error(err: &anyhow::Error) -> bool {
    err.to_string().contains("exceeds maximum allowed size")
}

fn read_zip_bytes_exact(
    archive: &mut ZipArchive<fs::File>,
    name: &str,
    max_bytes: u64,
) -> Result<Vec<u8>> {
    let cap = max_bytes.min(MAX_ZIP_ENTRY_BYTES);
    let file = archive
        .by_name(name)
        .with_context(|| format!("missing archive entry {name}"))?;
    if file.size() > cap {
        bail!("archive entry {name} exceeds maximum allowed size ({cap} bytes)");
    }
    let mut bytes = Vec::new();
    file.take(cap.saturating_add(1))
        .read_to_end(&mut bytes)
        .with_context(|| format!("failed to read archive entry {name}"))?;
    if bytes.len() as u64 > cap {
        bail!("archive entry {name} exceeds maximum allowed size ({cap} bytes)");
    }
    Ok(bytes)
}

fn read_zip_bytes_budgeted(
    archive: &mut ZipArchive<fs::File>,
    name: &str,
    remaining_budget: &mut u64,
) -> Result<Vec<u8>> {
    let decoded = percent_decode(name);
    let candidate = if archive.by_name(name).is_ok() {
        name
    } else if decoded != name && archive.by_name(&decoded).is_ok() {
        decoded.as_str()
    } else {
        name
    };
    let bytes = read_zip_bytes_exact(archive, candidate, *remaining_budget)?;
    *remaining_budget = remaining_budget.saturating_sub(bytes.len() as u64);
    Ok(bytes)
}

fn read_zip_string_budgeted(
    archive: &mut ZipArchive<fs::File>,
    name: &str,
    remaining_budget: &mut u64,
) -> Result<String> {
    let bytes = read_zip_bytes_budgeted(archive, name, remaining_budget)?;
    Ok(decode_text_bytes(bytes))
}

#[cfg(test)]
fn read_zip_bytes(archive: &mut ZipArchive<fs::File>, name: &str) -> Result<Vec<u8>> {
    let mut budget = MAX_ARCHIVE_TOTAL_BYTES;
    read_zip_bytes_budgeted(archive, name, &mut budget)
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

fn is_invisible_or_control_char(ch: char) -> bool {
    matches!(
        ch,
        '\u{00AD}'
            | '\u{180E}'
            | '\u{200B}'
            | '\u{200E}'
            | '\u{200F}'
            | '\u{061C}'
            | '\u{202A}'..='\u{202E}'
            | '\u{2060}'..='\u{2064}'
            | '\u{2066}'..='\u{2069}'
            | '\u{FEFF}'
    ) || (ch.is_control() && !matches!(ch, '\n' | '\r' | '\t'))
}

fn normalize_text(source: &str) -> String {
    static MULTI_BLANK_LINE_REGEX: OnceLock<Regex> = OnceLock::new();
    static SPACE_BEFORE_PUNCT_REGEX: OnceLock<Regex> = OnceLock::new();
    let cleaned: String = source
        .chars()
        .filter(|ch| !is_invisible_or_control_char(*ch))
        .collect();
    let normalized = cleaned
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
                    
                    let can_merge_boundary = w1
                        .chars()
                        .last()
                        .map(|c| c.is_ascii_alphabetic())
                        .unwrap_or(false)
                        && w2
                            .chars()
                            .next()
                            .map(|c| c.is_ascii_alphabetic() && c.is_ascii_lowercase())
                            .unwrap_or(false);
                    if can_merge_boundary && is_joined_valid && (!is_w1_valid || !is_w2_valid) {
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

    use zip::write::SimpleFileOptions;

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
    fn typing_lab_import_preserves_navigation_and_probe_text() {
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../tests/books/Typing Lab.txt");
        let book = parse_file(&path, path.parent().unwrap()).expect("import typing lab");
        assert_eq!(book.chapters.len(), 11);
        for (index, chapter) in book.chapters.iter().enumerate() {
            assert!(chapter.title.starts_with(&format!("Chapter {}:", index + 1)));
            assert_eq!(chapter.end - chapter.start, chapter.text.encode_utf16().count());
        }
        assert!(book.chapters[4].text.contains("left right tab glue narrow thin wide"));
        assert!(book.chapters[6].text.contains("cafe\u{301}"));
        assert!(book.chapters[8].text.contains("👩‍💻"));
        assert!(book.chapters[9].text.contains("p40w30"));
        assert!(book.chapters[10].text.ends_with('Z'));
    }

    #[test]
    fn typing_lab_native_formats_retain_body_anchors() {
        let books = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../tests/books");
        for (file, anchors) in [
            ("Typing Lab Markdown.md", &["Opening before", "unbreakable", "still in code", "Last Markdown anchor."][..]),
            ("Typing Lab EPUB.epub", &["unbreakable", "Silver caption.", "Item Quantity", "Pears Three", "Copper footnote.", "Final amber anchor."][..]),
            ("Typing Lab PDF.pdf", &["Harbor figure caption.", "Orchard figure caption.", "Quarry figure caption."][..]),
        ] {
            let book = parse_file(&books.join(file), &books).expect(file);
            let text = book.chapters.iter().map(|chapter| chapter.text.as_str()).collect::<Vec<_>>().join("\n");
            let mut remaining = text.as_str();
            for anchor in anchors {
                remaining = remaining.split_once(anchor)
                    .unwrap_or_else(|| panic!("{file}: missing or out of order {anchor:?}"))
                    .1;
            }
        }
    }

    #[test]
    fn pdf_columns_read_down_each_column_before_captions() {
        let books = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../tests/books");
        let book = parse_file(&books.join("Typing Lab PDF.pdf"), &books).unwrap();
        assert_eq!(book.chapters.len(), 3);
        for (chapter, title) in book.chapters.iter().zip(["Harbor", "Orchard", "Quarry"]) {
            assert_eq!(chapter.title, title);
            assert_eq!(
                chapter.text.split_whitespace().collect::<Vec<_>>().join(" "),
                format!("{title} Left opening. Left conclusion. Right opening. Right conclusion. {title} figure caption. {title} footnote.")
            );
        }
    }

    /// Every importable fixture in tests/books has a golden JSON snapshot of the text the
    /// reader will ask the user to type. The frontend walkthrough test types through these
    /// snapshots, so parser and engine are exercised against the same strings.
    /// Regenerate after an intentional parser change with:
    ///   UPDATE_GOLDEN=1 cargo test typing_lab_golden
    #[test]
    fn typing_lab_golden_snapshots_match_parser_output() {
        let books = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../tests/books");
        let golden_dir = books.join("__golden__");
        let update = std::env::var("UPDATE_GOLDEN").is_ok();
        let fixtures = [
            "Typing Lab.txt",
            "Typing Lab Markdown.md",
            "Typing Lab EPUB.epub",
            "Typing Lab PDF.pdf",
            "import/Typing Lab Import Edge.txt",
            "import/01 - Typing_Lab-No-Headings.txt",
            "import/Typing Lab UTF-16.txt",
            "import/Typing Lab Windows-1252.txt",
        ];
        let covers = std::env::temp_dir().join("typeread-golden-covers");
        fs::create_dir_all(&covers).unwrap();
        let mut mismatches = Vec::new();
        for fixture in fixtures {
            let book = parse_file(&books.join(fixture), &covers).expect(fixture);
            let snapshot = serde_json::json!({
                "source": fixture,
                "title": book.title,
                "format": book.format,
                "chapters": book.chapters.iter().map(|chapter| serde_json::json!({
                    "title": chapter.title,
                    "text": chapter.text,
                })).collect::<Vec<_>>(),
            });
            let rendered = serde_json::to_string_pretty(&snapshot).unwrap() + "\n";
            let name = format!("{}.json", fixture.rsplit('/').next().unwrap());
            let golden_path = golden_dir.join(name);
            if update {
                fs::create_dir_all(&golden_dir).unwrap();
                fs::write(&golden_path, &rendered).unwrap();
                continue;
            }
            match fs::read_to_string(&golden_path) {
                Ok(existing) if existing.replace("\r\n", "\n") == rendered => {}
                _ => mismatches.push(fixture),
            }
        }
        assert!(
            mismatches.is_empty(),
            "golden snapshots out of date for {mismatches:?}; rerun with UPDATE_GOLDEN=1 if the change is intended"
        );
    }

    #[test]
    fn import_edge_txt_strips_bom_and_detects_heading_variants() {
        let path = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../tests/books/import/Typing Lab Import Edge.txt");
        let book = parse_file(&path, path.parent().unwrap()).expect("import edge fixture");
        let first = &book.chapters[0];
        assert!(
            first.text.starts_with("Front matter"),
            "first typeable character must not be a BOM: {:?}",
            first.text.chars().take(3).collect::<String>()
        );
        assert!(book.chapters.iter().all(|c| !c.text.contains('\u{feff}') && !c.text.contains('\r')));
        let titles: Vec<&str> = book.chapters.iter().map(|c| c.title.as_str()).collect();
        assert_eq!(titles.len(), 6, "{titles:?}");
        assert!(titles[0].starts_with("CHAPTER ONE"));
        assert_eq!(titles[1], "Chapter II");
        assert!(titles[2].starts_with("Chapter Three"));
        assert_eq!(titles[3], "PART 4");
        assert!(titles[4].starts_with("Prologue"));
        assert_eq!(titles[5], "Epilogue");
        assert!(book.chapters[3].text.contains("Chapter 5 is mentioned mid-sentence"));
        assert!(first.text.contains("vanish; one Enter remains.\n\nFour blank lines"));
        assert!(first.text.contains("not an invisible mark.\nTrailing"));
        assert!(book.chapters[5].text.ends_with("Final edge anchor."));
        for chapter in &book.chapters {
            assert_eq!(chapter.end - chapter.start, chapter.text.encode_utf16().count());
        }
    }

    #[test]
    fn headless_txt_uses_cleaned_filename_and_splits_into_parts() {
        let path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("../tests/books/import/01 - Typing_Lab-No-Headings.txt");
        let book = parse_file(&path, path.parent().unwrap()).expect("headless fixture");
        assert_eq!(book.title, "Typing Lab No Headings");
        assert!(book.chapters.len() >= 2);
        for (index, chapter) in book.chapters.iter().enumerate() {
            assert_eq!(chapter.title, format!("Typing Lab No Headings · Part {}", index + 1));
        }
        let joined = book.chapters.iter().map(|c| c.text.as_str()).collect::<Vec<_>>().join(" ");
        let mut remaining = joined.as_str();
        for n in 1..=60 {
            let anchor = format!("Sentence {n:03} of the headless book ends here.");
            remaining = remaining
                .split_once(anchor.as_str())
                .unwrap_or_else(|| panic!("missing or out of order {anchor:?}"))
                .1;
        }
        assert!(remaining.trim_end().ends_with("Headless final anchor."));
    }

    #[test]
    fn rejected_import_fixtures_fail_with_clear_messages() {
        let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../tests/books/import");
        for (file, needle) in [
            ("Typing Lab Empty.txt", "No readable text"),
            ("Typing Lab Corrupt.epub", ""),
            ("Typing Lab Blank.pdf", "No selectable text found in PDF"),
            ("Typing Lab Unsupported.rtf", "unsupported file type: rtf"),
        ] {
            let error = match parse_file(&dir.join(file), &dir) {
                Ok(book) => panic!("{file} should be rejected, got {} chapters", book.chapters.len()),
                Err(error) => format!("{error:#}"),
            };
            assert!(error.contains(needle), "{file}: {error}");
        }
    }

    #[test]
    fn legacy_encoded_txt_imports_without_losing_text() {
        let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../tests/books/import");
        let cp1252 = parse_file(&dir.join("Typing Lab Windows-1252.txt"), &dir).expect("windows-1252 txt");
        assert!(cp1252.chapters[0].text.contains("café “quoted” — dash … naïve £5"));
        let utf16 = parse_file(&dir.join("Typing Lab UTF-16.txt"), &dir).expect("utf-16 txt");
        assert!(utf16.chapters[0].text.starts_with("Chapter 1: Wide encoding"));
        assert!(utf16.chapters[0].text.contains("UTF-16 body anchor."));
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
        let options = SimpleFileOptions::default();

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
                <table><tr><td>table cell</td></tr></table>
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
        assert!(parsed.chapters[0].text.contains("table cell"));
    }

    #[test]
    fn epub_parser_resolves_parent_relative_manifest_paths() {
        let base = unique_test_path("epub-relative");
        let epub_path = base.join("relative.epub");
        let covers_dir = base.join("covers");
        fs::create_dir_all(&covers_dir).expect("create covers dir");

        let file = fs::File::create(&epub_path).expect("create epub");
        let mut zip = zip::ZipWriter::new(file);
        let options = SimpleFileOptions::default();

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

    #[test]
    fn welcome_book_content_parses_into_multiple_valid_chapters() {
        let base = unique_test_path("welcome");
        let md_path = base.join("Welcome to TypeRead.md");
        let covers_dir = base.join("covers");
        fs::create_dir_all(&covers_dir).expect("create covers dir");
        fs::write(&md_path, crate::welcome::WELCOME_BOOK_CONTENT).expect("write welcome");

        let parsed = parse_file(&md_path, &covers_dir).expect("parse welcome book");
        assert_eq!(parsed.format, "md");
        assert_eq!(parsed.chapters.len(), 4);
        assert_eq!(parsed.chapters[0].title, "Welcome to TypeRead");
        assert_eq!(parsed.chapters[0].start, 0);
        for pair in parsed.chapters.windows(2) {
            assert_eq!(pair[0].end, pair[1].start);
        }
        assert_eq!(
            parsed.total_chars,
            parsed.chapters.last().expect("last chapter").end as i64
        );
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn unicode_cjk_and_emoji_offsets_use_utf16_code_units() {
        let base = unique_test_path("utf16-emoji");
        let txt_path = base.join("unicode.txt");
        let covers_dir = base.join("covers");
        fs::create_dir_all(&covers_dir).expect("create covers dir");

        // Each 4-byte emoji is 2 UTF-16 code units; CJK/Latin accents are 1 UTF-16 code unit.
        let content = "Chapter 1\n\nHello 🌍🚀!\n\nChapter 2\n\nCafé 中文 日本語.";
        fs::write(&txt_path, content).expect("write unicode txt");

        let parsed = parse_file(&txt_path, &covers_dir).expect("parse unicode txt");
        assert_eq!(parsed.chapters.len(), 2);
        assert_eq!(parsed.chapters[0].start, 0);
        assert_eq!(
            parsed.chapters[0].end,
            parsed.chapters[0].text.encode_utf16().count()
        );
        assert_eq!(parsed.chapters[1].start, parsed.chapters[0].end);
        assert_eq!(
            parsed.chapters[1].end,
            parsed.chapters[1].start + parsed.chapters[1].text.encode_utf16().count()
        );
        assert_eq!(parsed.total_chars, parsed.chapters[1].end as i64);
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn epub_handles_missing_metadata_malformed_zips_and_cover_safety() {
        let base = unique_test_path("epub-safety");
        let covers_dir = base.join("covers");
        fs::create_dir_all(&covers_dir).expect("create covers dir");

        // 1. Unsupported / extensionless file rejected
        let no_ext = base.join("README");
        fs::write(&no_ext, "hello").expect("write no_ext");
        assert!(parse_file(&no_ext, &covers_dir).is_err());

        let bad_ext = base.join("book.docx");
        fs::write(&bad_ext, "hello").expect("write bad_ext");
        assert!(parse_file(&bad_ext, &covers_dir).is_err());

        // 2. Corrupt epub rejected
        let corrupt_epub = base.join("corrupt.epub");
        fs::write(&corrupt_epub, b"not a zip archive").expect("write corrupt");
        assert!(parse_file(&corrupt_epub, &covers_dir).is_err());

        // 3. Valid epub with traversal title, traversal zip entry, missing author, and cover-image
        let epub_path = base.join("01_my_book.epub");
        let file = fs::File::create(&epub_path).expect("create epub");
        let mut zip = zip::ZipWriter::new(file);
        let options = SimpleFileOptions::default();

        zip.start_file("META-INF/container.xml", options)
            .expect("container");
        zip.write_all(
            br#"<?xml version="1.0"?>
            <container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
              <rootfiles>
                <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
              </rootfiles>
            </container>"#,
        )
        .expect("write container");

        zip.start_file("OEBPS/content.opf", options).expect("opf");
        zip.write_all(
            br#"<?xml version="1.0" encoding="UTF-8"?>
            <package version="3.0" xmlns="http://www.idpf.org/2007/opf">
              <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
                <dc:title>../../etc/passwd</dc:title>
              </metadata>
              <manifest>
                <item id="cov" href="images/cover.png" media-type="image/png" properties="cover-image"/>
                <item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml"/>
              </manifest>
              <spine>
                <itemref idref="ch1"/>
              </spine>
            </package>"#,
        )
        .expect("write opf");

        zip.start_file("OEBPS/images/cover.png", options)
            .expect("cover");
        zip.write_all(&[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A])
            .expect("write cover");
        zip.start_file("../../evil.txt", options).expect("evil");
        zip.write_all(b"should never be extracted").expect("write evil");
        zip.start_file("OEBPS/ch1.xhtml", options).expect("ch1");
        zip.write_all(br#"<html><body><p>Safe body.</p></body></html>"#)
            .expect("write ch1");
        zip.finish().expect("finish");

        let parsed = parse_file(&epub_path, &covers_dir).expect("parse safe epub");
        assert_eq!(parsed.author, None);
        let cover_path = PathBuf::from(parsed.cover_path.expect("cover extracted"));
        assert!(cover_path.starts_with(&covers_dir));
        assert!(cover_path.exists());
        assert!(!base.join("evil.txt").exists());
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn empty_or_textless_txt_md_pdf_return_clear_error() {
        let base = unique_test_path("empty-inputs");
        let covers_dir = base.join("covers");
        fs::create_dir_all(&covers_dir).expect("create covers dir");

        let empty_txt = base.join("empty.txt");
        fs::write(&empty_txt, "   \n\n  \t ").expect("write empty txt");
        let txt_err = parse_file(&empty_txt, &covers_dir).expect_err("empty txt should fail");
        assert!(txt_err.to_string().contains("No readable text content found in file."));

        let empty_md = base.join("empty.md");
        fs::write(&empty_md, "   \n").expect("write empty md");
        let md_err = parse_file(&empty_md, &covers_dir).expect_err("empty md should fail");
        assert!(md_err.to_string().contains("No readable text content found in file."));

        let empty_pdf = base.join("empty.pdf");
        let mut pdf_bytes = b"%PDF-1.4\n".to_vec();
        let off1 = pdf_bytes.len();
        pdf_bytes.extend_from_slice(b"1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n");
        let off2 = pdf_bytes.len();
        pdf_bytes.extend_from_slice(b"2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n");
        let off3 = pdf_bytes.len();
        pdf_bytes.extend_from_slice(
            b"3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] >> endobj\n",
        );
        let xref_offset = pdf_bytes.len();
        let xref = format!(
            "xref\n0 4\n0000000000 65535 f \n{off1:010} 00000 n \n{off2:010} 00000 n \n{off3:010} 00000 n \ntrailer << /Size 4 /Root 1 0 R >>\nstartxref\n{xref_offset}\n%%EOF\n"
        );
        pdf_bytes.extend_from_slice(xref.as_bytes());
        fs::write(&empty_pdf, pdf_bytes).expect("write empty pdf");
        let pdf_err = parse_file(&empty_pdf, &covers_dir).expect_err("textless pdf should fail");
        assert!(
            pdf_err
                .to_string()
                .contains("No selectable text found in PDF"),
            "unexpected pdf error: {pdf_err:#}"
        );

        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn epub_resolves_encoded_fragment_hrefs_nested_blocks_inline_spans_and_long_epub2_cover() {
        let base = unique_test_path("epub-fixes");
        let epub_path = base.join("fixes.epub");
        let covers_dir = base.join("covers");
        fs::create_dir_all(&covers_dir).expect("create covers dir");

        let long_title = "A".repeat(300);
        let file = fs::File::create(&epub_path).expect("create epub");
        let mut zip = zip::ZipWriter::new(file);
        let options = SimpleFileOptions::default();

        zip.start_file("META-INF/container.xml", options).expect("container");
        zip.write_all(
            br#"<?xml version="1.0"?>
            <container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
              <rootfiles>
                <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
              </rootfiles>
            </container>"#,
        )
        .expect("write container");

        zip.start_file("OEBPS/content.opf", options).expect("opf");
        let opf = format!(
            r#"<?xml version="1.0" encoding="UTF-8"?>
            <package version="2.0" xmlns="http://www.idpf.org/2007/opf">
              <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
                <dc:title>{long_title}</dc:title>
                <meta name="cover" content="cover-img"/>
              </metadata>
              <manifest>
                <item id="cover-img" href="images/my%20cover.png?v=1" media-type="image/png"/>
                <item id="ch1" href="ch%201.xhtml#sec1" media-type="application/xhtml+xml"/>
                <item id="ch2" href="ch2.xhtml" media-type="application/xhtml+xml"/>
              </manifest>
              <spine>
                <itemref idref="ch1"/>
                <itemref idref="ch2"/>
              </spine>
            </package>"#
        );
        zip.write_all(opf.as_bytes()).expect("write opf");

        zip.start_file("OEBPS/images/my cover.png", options).expect("cover");
        zip.write_all(&[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A])
            .expect("write cover");

        zip.start_file("OEBPS/ch 1.xhtml", options).expect("ch1");
        zip.write_all(
            br#"<html><body><p>First encoded chapter.</p></body></html>"#,
        )
        .expect("write ch1");

        zip.start_file("OEBPS/ch2.xhtml", options).expect("ch2");
        zip.write_all(
            br#"<html><body>
                <blockquote><p>Nested quote.</p></blockquote>
                <ul><li><p>List item.</p></li></ul>
                <p><em>T</em>here was light.</p>
                <div>Direct div prose.</div>
            </body></html>"#,
        )
        .expect("write ch2");
        zip.finish().expect("finish");

        let parsed = parse_file(&epub_path, &covers_dir).expect("parse epub");
        let cover_path = PathBuf::from(parsed.cover_path.expect("epub2 cover extracted"));
        assert!(cover_path.exists());
        assert!(cover_path.file_name().unwrap().len() <= 100);

        assert_eq!(parsed.chapters.len(), 2);
        assert!(parsed.chapters[0].text.contains("First encoded chapter."));
        assert_eq!(parsed.chapters[0].title, "ch 1");

        let ch2_text = &parsed.chapters[1].text;
        assert_eq!(ch2_text.matches("Nested quote.").count(), 1);
        assert_eq!(ch2_text.matches("List item.").count(), 1);
        assert!(ch2_text.contains("There was light."));
        assert!(!ch2_text.contains("T here was light."));
        assert!(ch2_text.contains("Direct div prose."));

        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn epub_rejects_oversized_zip_entries() {
        use super::{read_zip_bytes, MAX_ZIP_ENTRY_BYTES};
        let base = unique_test_path("zip-bomb");
        let zip_path = base.join("bomb.epub");
        let file = fs::File::create(&zip_path).expect("create zip");
        let mut zip = zip::ZipWriter::new(file);
        let options = SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Deflated)
            .large_file(true);
        zip.start_file("OEBPS/huge.xhtml", options).expect("start huge");
        let chunk = vec![b'a'; 1024 * 1024];
        let count = (MAX_ZIP_ENTRY_BYTES / chunk.len() as u64) + 2;
        for _ in 0..count {
            zip.write_all(&chunk).expect("write chunk");
        }
        zip.finish().expect("finish");

        let file = fs::File::open(&zip_path).expect("open zip");
        let mut archive = zip::ZipArchive::new(file).expect("open archive");
        let err = read_zip_bytes(&mut archive, "OEBPS/huge.xhtml").expect_err("huge entry must fail");
        assert!(err.to_string().contains("exceeds maximum allowed size"));

        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn detect_chapter_heading_title_rejects_prose_sentences() {
        use super::detect_chapter_heading_title;

        // False-positive prose sentences must not split
        assert_eq!(
            detect_chapter_heading_title("Part of the plan was to stay quiet."),
            None
        );
        assert_eq!(
            detect_chapter_heading_title("Conclusion was obvious to everyone."),
            None
        );
        assert_eq!(
            detect_chapter_heading_title("Introduction to Rust programming."),
            None
        );
        assert_eq!(
            detect_chapter_heading_title("Chapter 1 was very long."),
            None
        );
        assert_eq!(
            detect_chapter_heading_title("Book a flight tomorrow"),
            None
        );
        assert_eq!(
            detect_chapter_heading_title("Conclusion was obvious"),
            None
        );

        // Legitimate headings still match (including classic trailing-period & separator titles)
        assert_eq!(detect_chapter_heading_title("CHAPTER I.").as_deref(), Some("CHAPTER I."));
        assert_eq!(detect_chapter_heading_title("CHAPTER 1.").as_deref(), Some("CHAPTER 1."));
        assert_eq!(detect_chapter_heading_title("Part II.").as_deref(), Some("Part II."));
        assert_eq!(detect_chapter_heading_title("PROLOGUE.").as_deref(), Some("PROLOGUE."));
        assert_eq!(
            detect_chapter_heading_title("Chapter 4: Who Goes There?").as_deref(),
            Some("Chapter 4: Who Goes There?")
        );
        assert_eq!(detect_chapter_heading_title("Part II").as_deref(), Some("Part II"));
        assert_eq!(
            detect_chapter_heading_title("Part Two: The Return").as_deref(),
            Some("Part Two: The Return")
        );
        assert_eq!(detect_chapter_heading_title("Prologue").as_deref(), Some("Prologue"));
        assert_eq!(
            detect_chapter_heading_title("Conclusion: Final Thoughts").as_deref(),
            Some("Conclusion: Final Thoughts")
        );
        assert_eq!(
            detect_chapter_heading_title("Introduction — Getting Started").as_deref(),
            Some("Introduction — Getting Started")
        );
    }

    #[test]
    fn parse_markdown_handles_code_fences_cr_endings_and_initial_heading() {
        let base = unique_test_path("md-fences");
        let covers_dir = base.join("covers");
        fs::create_dir_all(&covers_dir).expect("create covers dir");

        let md_fence = base.join("fenced.md");
        fs::write(
            &md_fence,
            "# Intro\n\n```bash\n# This is a bash comment\necho hi\n```\n\n~~~python\n# Another comment\n~~~\n\n# Empty Section\n\n",
        )
        .expect("write fenced md");
        let parsed = parse_file(&md_fence, &covers_dir).expect("parse fenced md");
        assert_eq!(parsed.chapters.len(), 1);
        assert_eq!(parsed.chapters[0].title, "Intro");
        assert!(parsed.chapters[0].text.contains("# This is a bash comment"));
        assert!(parsed.chapters[0].text.contains("# Another comment"));
        assert!(
            !parsed.chapters[0].text.contains("Empty Section"),
            "trailing empty heading must not leak into single-section chapter body"
        );

        let md_cr = base.join("cr.md");
        fs::write(&md_cr, "# Ch 1\rBody 1\r# Ch 2\rBody 2").expect("write cr md");
        let parsed_cr = parse_file(&md_cr, &covers_dir).expect("parse cr md");
        assert_eq!(parsed_cr.chapters.len(), 2);
        assert_eq!(parsed_cr.chapters[0].title, "Ch 1");
        assert_eq!(parsed_cr.chapters[1].title, "Ch 2");

        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn txt_and_chunking_preserve_paragraph_breaks() {
        let base = unique_test_path("para-breaks");
        let covers_dir = base.join("covers");
        fs::create_dir_all(&covers_dir).expect("create covers dir");

        let para_txt = base.join("para.txt");
        fs::write(&para_txt, "Hello world.\n\nGoodbye world.").expect("write para txt");
        let parsed = parse_file(&para_txt, &covers_dir).expect("parse para txt");
        assert_eq!(parsed.chapters.len(), 1);
        assert_eq!(parsed.chapters[0].text, "Hello world.\n\nGoodbye world.");

        let large_text = (0..200)
            .map(|i| format!("Paragraph number {i} has complete sentences."))
            .collect::<Vec<_>>()
            .join("\n\n");
        let chunks = chunk_text(&large_text);
        assert!(chunks.len() > 1);
        assert!(chunks[0].text.contains("\n\n"));

        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn detect_chapter_sections_preserves_trailing_prose_lines_without_subtitle_merge() {
        use super::{detect_chapter_sections, split_chapter_heading_block};

        assert_eq!(
            split_chapter_heading_block(
                "Chapter 1\nIt was a bright cold day in April, and the clocks were striking thirteen."
            ),
            Some((
                "Chapter 1".to_string(),
                Some("It was a bright cold day in April, and the clocks were striking thirteen.".to_string())
            ))
        );
        assert_eq!(
            split_chapter_heading_block("Chapter 1\nThe Beginning\nIt started at dawn."),
            Some((
                "Chapter 1 · The Beginning".to_string(),
                Some("It started at dawn.".to_string())
            ))
        );
        assert_eq!(
            split_chapter_heading_block("Chapter 1\nIt was dawn.\nThe sun rose"),
            Some((
                "Chapter 1".to_string(),
                Some("It was dawn.\nThe sun rose".to_string())
            ))
        );

        let two_line_source = "Chapter 1\nIt was a bright cold day in April, and the clocks were striking thirteen.\n\nShort follow-up\n\nChapter 2\nAnother opening sentence.";
        let two_line_sections = detect_chapter_sections(two_line_source);
        assert_eq!(two_line_sections.len(), 2);
        assert_eq!(two_line_sections[0].0, "Chapter 1");
        assert!(two_line_sections[0]
            .1
            .contains("It was a bright cold day in April, and the clocks were striking thirteen."));
        assert!(two_line_sections[0].1.contains("Short follow-up"));
        assert_eq!(two_line_sections[1].0, "Chapter 2");
        assert!(two_line_sections[1].1.contains("Another opening sentence."));

        let three_line_source = "Chapter 1\nThe Beginning\nIt started at dawn.\n\nShort follow-up";
        let three_line_sections = detect_chapter_sections(three_line_source);
        assert_eq!(three_line_sections.len(), 1);
        assert_eq!(three_line_sections[0].0, "Chapter 1 · The Beginning");
        assert!(three_line_sections[0].1.contains("It started at dawn."));
        assert!(three_line_sections[0].1.contains("Short follow-up"));

        let two_line_subtitle_source = "Chapter 1\nPart One\n\nShort follow-up";
        let two_line_subtitle_sections = detect_chapter_sections(two_line_subtitle_source);
        assert_eq!(two_line_subtitle_sections.len(), 1);
        assert_eq!(two_line_subtitle_sections[0].0, "Chapter 1 · Part One");
        assert!(two_line_subtitle_sections[0].1.contains("Short follow-up"));
    }

    #[test]
    fn html_to_text_preserves_prose_after_self_closing_skipped_tags() {
        use super::html_to_text;

        let svg_html = r#"<html><head><title>Story</title></head><body><svg class="divider" /><p>Opening prose.</p><svg class="colophon"><title>Ignore SVG Title</title><rect /></svg></body></html>"#;
        let (svg_title, svg_text) = html_to_text(svg_html);
        assert_eq!(svg_title.as_deref(), Some("Story"));
        assert!(svg_text.contains("Opening prose."));
        assert!(!svg_text.contains("Ignore SVG Title"));

        let script_html = r#"<html><body><script src="x.js" /><p>More prose.</p><script>bad()</script><nav /><footer>Footer note</footer><p>Final line.</p></body></html>"#;
        let (_script_title, script_text) = html_to_text(script_html);
        assert!(script_text.contains("More prose."));
        assert!(script_text.contains("Final line."));
        assert!(!script_text.contains("bad()"));
        assert!(!script_text.contains("Footer note"));
    }
}
