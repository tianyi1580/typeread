//! Keep pdf-extract's character decoding and spacing. Reorder only adjacent rows
//! with a repeated, wide gutter and aligned column starts on horizontal text.
use pdf_extract::{
    ConvertToFmt, Document, MediaBox, OutputDev, OutputError, PlainTextOutput, Transform,
};
use std::{cell::RefCell, fmt, ops::Range, rc::Rc};

#[derive(Clone, Default)]
struct TextBuffer(Rc<RefCell<String>>);

impl ConvertToFmt for TextBuffer {
    type Writer = Self;
    fn convert(self) -> Self {
        self
    }
}

impl fmt::Write for TextBuffer {
    fn write_str(&mut self, text: &str) -> fmt::Result {
        self.0.borrow_mut().push_str(text);
        Ok(())
    }
}

struct Run {
    text: Range<usize>,
    x: f64,
    end_x: f64,
    y: f64,
    em: f64,
}

fn column_row(runs: &[Run], width: f64) -> bool {
    let [left, right, ..] = runs else {
        return false;
    };
    let em = left.em.max(right.em);
    (left.y - right.y).abs() < em * 0.3
        && right.x - left.end_x >= (em * 2.).max(width * 0.05)
        && right.x - left.x >= width * 0.25
}

// Ambiguous single rows (e.g. a title and a page number) keep their paint order.
// Full-width headings and prose between column regions delimit independent groups.
fn reading_order(text: &str, runs: &[Run], width: f64) -> String {
    let mut result = String::new();
    let mut copied = 0;
    let mut i = 0;
    while i + 3 < runs.len() {
        if !column_row(&runs[i..], width) {
            i += 1;
            continue;
        }
        let mut end = i + 2;
        while column_row(&runs[end..], width) {
            let em = runs[i].em.max(runs[end].em);
            let dy = runs[end - 2].y - runs[end].y;
            if dy < em * 0.45
                || dy > em * 3.
                || (runs[end].x - runs[i].x).abs() > em * 1.5
                || (runs[end + 1].x - runs[i + 1].x).abs() > em * 1.5
            {
                break;
            }
            end += 2;
        }
        if end == i + 2 {
            i += 1;
            continue;
        }
        result.push_str(&text[copied..runs[i].text.start]);
        for column in 0..2 {
            for index in (i + column..end).step_by(2) {
                if index != i {
                    result.push('\n');
                }
                result.push_str(text[runs[index].text.clone()].trim());
            }
        }
        copied = runs[end - 1].text.end;
        i = end;
    }
    result.push_str(&text[copied..]);
    result
}

struct PageOutput {
    pages: Vec<String>,
    text: TextBuffer,
    plain: PlainTextOutput<TextBuffer>,
    runs: Vec<Run>,
    width: f64,
    horizontal: bool,
}

impl OutputDev for PageOutput {
    fn begin_page(
        &mut self,
        page: u32,
        bounds: &MediaBox,
        art: Option<(f64, f64, f64, f64)>,
    ) -> Result<(), OutputError> {
        self.width = bounds.urx - bounds.llx;
        self.horizontal = true;
        self.plain = PlainTextOutput::new(self.text.clone());
        self.plain.begin_page(page, bounds, art)
    }

    fn output_character(
        &mut self,
        trm: &Transform,
        width: f64,
        spacing: f64,
        size: f64,
        glyph: &str,
    ) -> Result<(), OutputError> {
        self.plain
            .output_character(trm, width, spacing, size, glyph)?;
        if glyph.is_empty() {
            return Ok(());
        }
        let end = self.text.0.borrow().len();
        let x = trm.m31;
        let y = trm.m32;
        let em = (size * trm.m22).abs();
        self.horizontal &=
            trm.m12.abs() < 0.001 && trm.m21.abs() < 0.001 && trm.m11 > 0. && em > 0.;
        if !self.horizontal {
            return Ok(());
        }
        let end_x = x + width * size * trm.m11;
        if let Some(last) = self.runs.last_mut() {
            if (last.y - y).abs() < em * 0.3 && (x - last.end_x).abs() < em * 2. {
                last.text.end = end;
                last.end_x = end_x;
                return Ok(());
            }
        }
        self.runs.push(Run {
            text: end - glyph.len()..end,
            x,
            end_x,
            y,
            em,
        });
        Ok(())
    }

    fn end_page(&mut self) -> Result<(), OutputError> {
        self.plain.end_page()?;
        let text = std::mem::take(&mut *self.text.0.borrow_mut());
        self.pages.push(if self.horizontal {
            reading_order(&text, &self.runs, self.width)
        } else {
            text
        });
        self.runs.clear();
        Ok(())
    }

    fn begin_word(&mut self) -> Result<(), OutputError> {
        self.plain.begin_word()
    }
    fn end_word(&mut self) -> Result<(), OutputError> {
        self.plain.end_word()
    }
    fn end_line(&mut self) -> Result<(), OutputError> {
        self.plain.end_line()
    }
}

pub(super) fn extract_pages(doc: &Document) -> Result<Vec<String>, OutputError> {
    let text = TextBuffer::default();
    let mut output = PageOutput {
        pages: Vec::new(),
        plain: PlainTextOutput::new(text.clone()),
        text,
        runs: Vec::new(),
        width: 0.,
        horizontal: false,
    };
    pdf_extract::output_doc(doc, &mut output)?;
    Ok(output.pages)
}
