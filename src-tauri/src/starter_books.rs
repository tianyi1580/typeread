/// Bundled public-domain starter books included with every TypeRead download.
///
/// Source texts and translations for the U.S. edition:
/// - *The Great Gatsby* — F. Scott Fitzgerald (1925, d. 1940)
/// - *The Adventures of Sherlock Holmes* — Arthur Conan Doyle (1892, d. 1930)
/// - *The Time Machine* — H. G. Wells (1895, d. 1946)
/// - *Meditations* — Marcus Aurelius, trans. George W. Chrystal (1902, d. 1944)
pub struct StarterBookAsset {
    pub file_name: &'static str,
    pub bytes: &'static [u8],
}

/// Ordered oldest-to-newest so `ORDER BY added_at DESC` presents the library in
/// curated display order (Welcome guide, Gatsby, Sherlock Holmes, Time Machine, Meditations).
pub const STARTER_BOOKS: &[StarterBookAsset] = &[
    StarterBookAsset {
        file_name: "meditations.epub",
        bytes: include_bytes!("../assets/starter_books/meditations.epub"),
    },
    StarterBookAsset {
        file_name: "the-time-machine.epub",
        bytes: include_bytes!("../assets/starter_books/the-time-machine.epub"),
    },
    StarterBookAsset {
        file_name: "the-adventures-of-sherlock-holmes.epub",
        bytes: include_bytes!("../assets/starter_books/the-adventures-of-sherlock-holmes.epub"),
    },
    StarterBookAsset {
        file_name: "the-great-gatsby.epub",
        bytes: include_bytes!("../assets/starter_books/the-great-gatsby.epub"),
    },
];
