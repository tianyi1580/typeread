#!/usr/bin/env python3
"""
Build and verify the TypeRead curated public-domain EPUB catalog.

Usage:
  python3 scripts/build_catalog.py --build [--cache-dir <dir>] [--workers 4]
  python3 scripts/build_catalog.py --sanitize-existing
  python3 scripts/build_catalog.py --sync-from-rust <stats.tsv>
  python3 scripts/build_catalog.py --verify-only
"""

from __future__ import annotations

import argparse
import concurrent.futures
import datetime
import hashlib
import json
import os
import posixpath
import re
import subprocess
import sys
import tarfile
import tempfile
import time
import xml.etree.ElementTree as ET
import zipfile
from dataclasses import dataclass
from html.parser import HTMLParser
from pathlib import Path
from typing import Dict, List, Optional, Set, Tuple

REPO_ROOT = Path(__file__).resolve().parent.parent
CATALOG_DIR = REPO_ROOT / "catalog"
BOOKS_DIR = CATALOG_DIR / "books"
CATALOG_JSON = CATALOG_DIR / "catalog.json"

MAX_BOOK_BYTES = 5 * 1024 * 1024  # 5 MiB per EPUB
MAX_TOTAL_BYTES = 80 * 1024 * 1024  # 80 MiB total
MIN_BOOKS = 95
MAX_BOOKS = 105
MIN_CHARS = 2000

VALID_FORMS = (
    "Novel",
    "Short Stories",
    "Poetry",
    "Drama",
    "Biography & Memoir",
    "Essays & Philosophy",
)

CATALOG_SOURCE = "Public Domain (adapted from Standard Ebooks)"
VALID_SOURCES = (CATALOG_SOURCE, "Public Domain")
SLUG_RE = re.compile(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")
SHA256_RE = re.compile(r"^[0-9a-f]{64}$")
SE_CITE_RE = re.compile(r"<cite>\s*—[\u2060\s]*Standard Ebooks\s*</cite>", re.IGNORECASE)

BOILERPLATE_SPINE_BASENAMES = {
    "imprint.xhtml",
    "colophon.xhtml",
    "uncopyright.xhtml",
    "titlepage.xhtml",
    "halftitlepage.xhtml",
}

EXCLUDED_ASSET_BASENAMES = {
    "logo.svg",
    "titlepage.svg",
    "onix.xml",
}

XHTML_NS = "http://www.w3.org/1999/xhtml"
EPUB_NS = "http://www.idpf.org/2007/ops"


def local_tag(tag: str) -> str:
    return tag.rsplit("}", 1)[-1] if "}" in tag else tag


def convert_drama_tables_in_xhtml(xhtml_bytes: bytes) -> bytes:
    """
    Standard Ebooks encodes plays, choruses, and philosophical dialogues in <table>
    elements (with epub:type="z3998:persona", "z3998:stage-direction", or
    "z3998:verse" inside z3998:drama documents). Convert those tables into semantic <div class="dialogue"><p>...</p></div>
    blocks preserving speakers, stage directions, and verse line breaks.
    """
    text_preview = xhtml_bytes.decode("utf-8", errors="replace")
    if "<table" not in text_preview:
        return xhtml_bytes
    is_drama_doc = "z3998:drama" in text_preview
    if (
        not is_drama_doc
        and "z3998:persona" not in text_preview
        and "z3998:stage-direction" not in text_preview
    ):
        return xhtml_bytes

    ET.register_namespace("", XHTML_NS)
    ET.register_namespace("epub", EPUB_NS)
    try:
        root = ET.fromstring(xhtml_bytes)
    except ET.ParseError:
        return xhtml_bytes

    def is_dialogue_table(table_elem: ET.Element) -> bool:
        if is_drama_doc:
            return True
        serialized = ET.tostring(table_elem, encoding="unicode")
        return (
            "z3998:persona" in serialized
            or "z3998:stage-direction" in serialized
            or "z3998:verse" in serialized
        )

    def transform_parent(parent: ET.Element) -> None:
        children = list(parent)
        idx = 0
        while idx < len(children):
            child = children[idx]
            if local_tag(child.tag) == "table" and is_dialogue_table(child):
                div = ET.Element(f"{{{XHTML_NS}}}div", {"class": "dialogue"})
                for tr in child.iter():
                    if local_tag(tr.tag) != "tr":
                        continue
                    tds = [c for c in list(tr) if local_tag(c.tag) == "td"]
                    if not tds:
                        continue
                    if len(tds) == 1:
                        speaker_text = ""
                        speech_td = tds[0]
                    else:
                        speaker_text = " ".join("".join(tds[0].itertext()).split())
                        speech_td = tds[1]

                    speech_children = list(speech_td)
                    has_block_p = any(local_tag(c.tag) in {"p", "blockquote", "div", "ul", "ol"} for c in speech_children)

                    if has_block_p:
                        first_handled = False
                        for sc in speech_children:
                            if not first_handled and speaker_text and local_tag(sc.tag) == "p":
                                b = ET.Element(f"{{{XHTML_NS}}}b")
                                b.text = f"{speaker_text}:"
                                br = ET.Element(f"{{{XHTML_NS}}}br")
                                old_text = sc.text
                                sc.text = None
                                if old_text and old_text.strip():
                                    span = ET.Element(f"{{{XHTML_NS}}}span")
                                    span.text = old_text
                                    sc.insert(0, span)
                                    sc.insert(0, br)
                                    sc.insert(0, b)
                                else:
                                    sc.insert(0, br)
                                    sc.insert(0, b)
                                first_handled = True
                            elif not first_handled and speaker_text:
                                p_head = ET.Element(f"{{{XHTML_NS}}}p")
                                b = ET.SubElement(p_head, f"{{{XHTML_NS}}}b")
                                b.text = f"{speaker_text}:"
                                div.append(p_head)
                                first_handled = True
                            div.append(sc)
                        if not first_handled and speaker_text:
                            p_head = ET.Element(f"{{{XHTML_NS}}}p")
                            b = ET.SubElement(p_head, f"{{{XHTML_NS}}}b")
                            b.text = f"{speaker_text}:"
                            div.append(p_head)
                    else:
                        p = ET.Element(f"{{{XHTML_NS}}}p")
                        if speaker_text:
                            b = ET.SubElement(p, f"{{{XHTML_NS}}}b")
                            b.text = f"{speaker_text}:"
                            b.tail = " " + (speech_td.text or "").lstrip()
                        else:
                            p.text = speech_td.text
                        for sc in speech_children:
                            p.append(sc)
                        if "".join(p.itertext()).strip():
                            div.append(p)

                div.tail = child.tail
                pos = list(parent).index(child)
                parent.remove(child)
                parent.insert(pos, div)
            else:
                transform_parent(child)
            idx += 1

    transform_parent(root)
    return ET.tostring(root, encoding="utf-8", xml_declaration=True)


@dataclass(frozen=True)
class CuratedSpec:
    id: str
    repo: str
    form: str
    genre: str
    year: int
    description: str
    branch: str = "master"
    source: str = CATALOG_SOURCE


# 100 classic works selected for a U.S. audience (authors & translators died >= 70 years ago / pre-1928)
CURATED_BOOKS: List[CuratedSpec] = [
    # --- Novel (45) ---
    CuratedSpec("pride-and-prejudice", "jane-austen_pride-and-prejudice", "Novel", "Classics", 1813,
                "Elizabeth Bennet navigates society, family expectations, and pride in Regency England."),
    CuratedSpec("sense-and-sensibility", "jane-austen_sense-and-sensibility", "Novel", "Classics", 1811,
                "The Dashwood sisters balance reason and passion while facing sudden financial uncertainty."),
    CuratedSpec("emma", "jane-austen_emma", "Novel", "Classics", 1815,
                "A spirited young woman meddles in the romantic affairs of her neighbors in Highbury."),
    CuratedSpec("persuasion", "jane-austen_persuasion", "Novel", "Classics", 1817,
                "Anne Elliot encounters a second chance at love with Captain Wentworth years after parting."),
    CuratedSpec("jane-eyre", "charlotte-bronte_jane-eyre", "Novel", "Classics", 1847,
                "An orphaned governess seeks independence and love at mysterious Thornfield Hall."),
    CuratedSpec("wuthering-heights", "emily-bronte_wuthering-heights", "Novel", "Gothic & Horror", 1847,
                "Passionate love and dark obsession haunt two families on the bleak Yorkshire moors."),
    CuratedSpec("frankenstein", "mary-shelley_frankenstein", "Novel", "Gothic & Horror", 1818,
                "A young scientist brings a creature to life, unleashing tragedy for creator and creation."),
    CuratedSpec("dracula", "bram-stoker_dracula", "Novel", "Gothic & Horror", 1897,
                "Count Dracula spreads terror from Transylvania to London in this epistolary Gothic classic."),
    CuratedSpec("great-expectations", "charles-dickens_great-expectations", "Novel", "Classics", 1861,
                "Young Pip rises from a blacksmith's forge to London society through a secret benefactor."),
    CuratedSpec("a-tale-of-two-cities", "charles-dickens_a-tale-of-two-cities", "Novel", "Classics", 1859,
                "Love, sacrifice, and upheaval intertwine across London and Paris during the French Revolution."),
    CuratedSpec("oliver-twist", "charles-dickens_oliver-twist", "Novel", "Classics", 1838,
                "An orphan boy escapes a harsh workhouse and falls among London pickpockets."),
    CuratedSpec("a-christmas-carol", "charles-dickens_a-christmas-carol", "Novel", "Classics", 1843,
                "Miserly Ebenezer Scrooge confronts his past, present, and future on Christmas Eve."),
    CuratedSpec("crime-and-punishment", "fyodor-dostoevsky_crime-and-punishment_constance-garnett", "Novel", "Classics", 1866,
                "A destitute student in Saint Petersburg grapples with guilt after committing murder."),
    CuratedSpec("notes-from-underground", "fyodor-dostoevsky_notes-from-underground_constance-garnett", "Novel", "Classics", 1864,
                "An alienated former civil servant delivers a fierce confession on free will and society."),
    CuratedSpec("anna-karenina", "leo-tolstoy_anna-karenina_constance-garnett", "Novel", "Classics", 1878,
                "Passion, marriage, and moral searching unfold across aristocratic nineteenth-century Russia."),
    CuratedSpec("don-quixote", "miguel-de-cervantes-saavedra_don-quixote_john-ormsby", "Novel", "Classics", 1605,
                "An imaginative gentleman rides across Spain with Sancho Panza to revive chivalry."),
    CuratedSpec("the-count-of-monte-cristo", "alexandre-dumas_the-count-of-monte-cristo_chapman-and-hall", "Novel", "Adventure", 1844,
                "Wrongfully imprisoned Edmond Dantes escapes to exact calculated revenge on his betrayers."),
    CuratedSpec("les-miserables", "victor-hugo_les-miserables_isabel-f-hapgood", "Novel", "Classics", 1862,
                "Ex-convict Jean Valjean seeks redemption amid justice, poverty, and revolution in France."),
    CuratedSpec("moby-dick", "herman-melville_moby-dick", "Novel", "Adventure", 1851,
                "Captain Ahab leads the whaler Pequod on an obsessive voyage after a great white whale."),
    CuratedSpec("the-scarlet-letter", "nathaniel-hawthorne_the-scarlet-letter", "Novel", "Classics", 1850,
                "Hester Prynne endures public shame and quiet resilience in seventeenth-century Boston."),
    CuratedSpec("the-adventures-of-huckleberry-finn", "mark-twain_the-adventures-of-huckleberry-finn", "Novel", "Adventure", 1884,
                "Huck and Jim raft down the Mississippi River in search of freedom and conscience."),
    CuratedSpec("the-adventures-of-tom-sawyer", "mark-twain_the-adventures-of-tom-sawyer", "Novel", "Adventure", 1876,
                "A mischievous boy finds adventure, treasure, and trouble along the Mississippi River."),
    CuratedSpec("little-women", "louisa-may-alcott_little-women", "Novel", "Classics", 1868,
                "The four March sisters grow from childhood to adulthood during the American Civil War."),
    CuratedSpec("anne-of-green-gables", "l-m-montgomery_anne-of-green-gables", "Novel", "Classics", 1908,
                "An imaginative orphan wins over a quiet Prince Edward Island farmstead and town."),
    CuratedSpec("the-secret-garden", "frances-hodgson-burnett_the-secret-garden", "Novel", "Classics", 1911,
                "A lonely girl discovers a locked Yorkshire garden that heals those around her."),
    CuratedSpec("alices-adventures-in-wonderland", "lewis-carroll_alices-adventures-in-wonderland_john-tenniel", "Novel", "Sci-Fi & Fantasy", 1865,
                "Alice tumbles down a rabbit hole into a whimsical world of riddles and logic."),
    CuratedSpec("treasure-island", "robert-louis-stevenson_treasure-island", "Novel", "Adventure", 1883,
                "Young Jim Hawkins joins a perilous sea voyage for buried pirate gold."),
    CuratedSpec("dr-jekyll-and-mr-hyde", "robert-louis-stevenson_the-strange-case-of-dr-jekyll-and-mr-hyde", "Novel", "Gothic & Horror", 1886,
                "A London physician unleashes his dark double through a transformative serum."),
    CuratedSpec("the-picture-of-dorian-gray", "oscar-wilde_the-picture-of-dorian-gray", "Novel", "Gothic & Horror", 1890,
                "A young man retains eternal beauty while his hidden portrait records every corruption."),
    CuratedSpec("the-time-machine", "h-g-wells_the-time-machine", "Novel", "Sci-Fi & Fantasy", 1895,
                "An inventor journeys hundreds of thousands of years into humanity's distant future."),
    CuratedSpec("the-war-of-the-worlds", "h-g-wells_the-war-of-the-worlds", "Novel", "Sci-Fi & Fantasy", 1898,
                "Martian tripods invade southern England in a landmark tale of alien invasion."),
    CuratedSpec("the-invisible-man", "h-g-wells_the-invisible-man", "Novel", "Sci-Fi & Fantasy", 1897,
                "A brilliant scientist turns himself invisible and descends into isolation and terror."),
    CuratedSpec("around-the-world-in-eighty-days", "jules-verne_around-the-world-in-eighty-days_george-makepeace-towle", "Novel", "Adventure", 1872,
                "Phileas Fogg wagers he can circle the globe in eighty days with Passepartout."),
    CuratedSpec("journey-to-the-center-of-the-earth", "jules-verne_journey-to-the-center-of-the-earth_f-a-malleson", "Novel", "Sci-Fi & Fantasy", 1864,
                "A professor and his nephew descend an Icelandic volcano toward a subterranean sea."),
    CuratedSpec("the-great-gatsby", "f-scott-fitzgerald_the-great-gatsby", "Novel", "Classics", 1925,
                "Nick Carraway witnesses Jay Gatsby's glittering pursuit of lost love in Jazz Age New York."),
    CuratedSpec("mrs-dalloway", "virginia-woolf_mrs-dalloway", "Novel", "Classics", 1925,
                "Clarissa Dalloway prepares for an evening party across a single London day of memory."),
    CuratedSpec("to-the-lighthouse", "virginia-woolf_to-the-lighthouse", "Novel", "Classics", 1927,
                "The Ramsay family and their guests grapple with time, art, and loss in the Hebrides."),
    CuratedSpec("tess-of-the-durbervilles", "thomas-hardy_tess-of-the-durbervilles", "Novel", "Classics", 1891,
                "Tess Durbeyfield confronts social hypocrisy and fate across rural Wessex."),
    CuratedSpec("lord-jim", "joseph-conrad_lord-jim", "Novel", "Adventure", 1900,
                "A young seaman seeks redemption in the Malay Archipelago after a moment of cowardice."),
    CuratedSpec("the-call-of-the-wild", "jack-london_the-call-of-the-wild", "Novel", "Adventure", 1903,
                "A domesticated dog named Buck awakens to primal instincts during the Klondike Gold Rush."),
    CuratedSpec("gullivers-travels", "jonathan-swift_gullivers-travels", "Novel", "Adventure", 1726,
                "Lemuel Gulliver voyages through fantastical lands that satirize human folly and politics."),
    CuratedSpec("robinson-crusoe", "daniel-defoe_the-life-and-adventures-of-robinson-crusoe", "Novel", "Adventure", 1719,
                "Shipwrecked on a remote island, Robinson Crusoe survives through ingenuity and perseverance."),
    CuratedSpec("madame-bovary", "gustave-flaubert_madame-bovary_eleanor-marx-aveling", "Novel", "Classics", 1856,
                "Emma Bovary chases romantic illusions beyond her provincial life in Normandy."),
    CuratedSpec("the-age-of-innocence", "edith-wharton_the-age-of-innocence", "Novel", "Classics", 1920,
                "Newland Archer is torn between duty and passion in Gilded Age New York society."),
    CuratedSpec("the-man-who-was-thursday", "g-k-chesterton_the-man-who-was-thursday", "Novel", "Mystery & Suspense", 1908,
                "A poet infiltrates a surreal council of anarchists named after the days of the week."),

    # --- Short Stories (13) ---
    CuratedSpec("the-adventures-of-sherlock-holmes", "arthur-conan-doyle_the-adventures-of-sherlock-holmes", "Short Stories", "Mystery & Suspense", 1892,
                "Twelve classic cases showcase Sherlock Holmes's deductive brilliance alongside Dr. Watson."),
    CuratedSpec("the-memoirs-of-sherlock-holmes", "arthur-conan-doyle_the-memoirs-of-sherlock-holmes", "Short Stories", "Mystery & Suspense", 1893,
                "Eleven celebrated investigations culminate in Holmes's confrontation with Moriarty."),
    CuratedSpec("dubliners", "james-joyce_dubliners", "Short Stories", "Short Fiction", 1914,
                "Fifteen luminous portraits capture everyday paralysis and epiphany in early-1900s Dublin."),
    CuratedSpec("chekhov-short-fiction", "anton-chekhov_short-fiction_constance-garnett", "Short Stories", "Short Fiction", 1904,
                "Masterful stories illuminate Russian life with quiet humor, pathos, and compassion."),
    CuratedSpec("poe-short-fiction", "edgar-allan-poe_short-fiction", "Short Stories", "Gothic & Horror", 1849,
                "Tales of suspense, macabre psychology, and detective fiction from a master of the form."),
    CuratedSpec("wells-short-fiction", "h-g-wells_short-fiction", "Short Stories", "Sci-Fi & Fantasy", 1911,
                "Speculative stories explore time anomalies, strange inventions, and human curiosity."),
    CuratedSpec("o-henry-short-fiction", "o-henry_short-fiction", "Short Stories", "Short Fiction", 1910,
                "Warm, witty American tales famous for crisp prose and clever twist endings."),
    CuratedSpec("kate-chopin-short-fiction", "kate-chopin_short-fiction", "Short Stories", "Short Fiction", 1897,
                "Nuanced stories of Creole and Louisiana life explore independence, desire, and identity."),
    CuratedSpec("the-jungle-book", "rudyard-kipling_the-jungle-book", "Short Stories", "Adventure", 1894,
                "Fables of Mowgli, Rikki-Tikki-Tavi, and animal law unfold in the Indian jungle."),
    CuratedSpec("just-so-stories", "rudyard-kipling_just-so-stories", "Short Stories", "Folklore & Myth", 1902,
                "Playful origin tales explain how the leopard got its spots and the elephant got its trunk."),
    CuratedSpec("grimms-household-tales", "jacob-grimm_wilhelm-grimm_household-tales_margaret-hunt", "Short Stories", "Folklore & Myth", 1812,
                "Classic German folk and fairy tales collected by the Brothers Grimm."),
    CuratedSpec("m-r-james-short-fiction", "m-r-james_short-fiction", "Short Stories", "Gothic & Horror", 1904,
                "Antiquarian ghost stories conjure creeping dread in quiet libraries and cathedrals."),
    CuratedSpec("saki-short-fiction", "saki_short-fiction", "Short Stories", "Short Fiction", 1914,
                "Razor-sharp Edwardian satires blend sparkling wit with macabre surprise."),

    # --- Poetry (11) ---
    CuratedSpec("the-odyssey", "homer_the-odyssey_william-cullen-bryant", "Poetry", "Poetry & Verse", -700,
                "Odysseus braves monsters, gods, and ten years at sea to return home to Ithaca."),
    CuratedSpec("the-iliad", "homer_the-iliad_william-cullen-bryant", "Poetry", "Poetry & Verse", -750,
                "Achilles's wrath and the heroic battles before the walls of Troy."),
    CuratedSpec("the-divine-comedy", "dante-alighieri_the-divine-comedy_henry-wadsworth-longfellow", "Poetry", "Poetry & Verse", 1320,
                "Dante journeys through Inferno, Purgatorio, and Paradiso in search of divine grace."),
    CuratedSpec("paradise-lost", "john-milton_paradise-lost", "Poetry", "Poetry & Verse", 1667,
                "Milton's blank-verse epic depicts Satan's rebellion and the fall of humanity."),
    CuratedSpec("the-aeneid", "virgil_the-aeneid_john-dryden", "Poetry", "Poetry & Verse", -19,
                "Trojan exile Aeneas journeys across the Mediterranean to found the Roman line."),
    CuratedSpec("leaves-of-grass", "walt-whitman_leaves-of-grass", "Poetry", "Poetry & Verse", 1855,
                "Walt Whitman celebrates democracy, nature, and the human spirit in free verse."),
    CuratedSpec("keats-poetry", "john-keats_poetry", "Poetry", "Poetry & Verse", 1820,
                "Odes, sonnets, and narrative verse meditating on beauty, mortality, and imagination."),
    CuratedSpec("lyrical-ballads", "william-wordsworth_samuel-taylor-coleridge_lyrical-ballads", "Poetry", "Poetry & Verse", 1798,
                "The landmark Romantic collection featuring Tintern Abbey and the Ancient Mariner."),
    CuratedSpec("yeats-poetry", "w-b-yeats_poetry", "Poetry", "Poetry & Verse", 1920,
                "Irish myth, lyric music, and modernist vision in the collected verse of W. B. Yeats."),
    CuratedSpec("gitanjali", "rabindranath-tagore_gitanjali", "Poetry", "Poetry & Verse", 1912,
                "Tagore's Nobel-winning prose-poems offer lyrical meditations on devotion and nature."),
    CuratedSpec("rubaiyat-of-omar-khayyam", "omar-khayyam_the-rubaiyat-of-omar-khayyam_edward-fitzgerald", "Poetry", "Poetry & Verse", 1120,
                "Philosophical quatrains on time, mortality, and savoring the fleeting present."),

    # --- Drama (9) ---
    CuratedSpec("hamlet", "william-shakespeare_hamlet", "Drama", "Drama & Plays", 1601,
                "Prince Hamlet wrestles with grief, doubt, and vengeance at the Danish court."),
    CuratedSpec("macbeth", "william-shakespeare_macbeth", "Drama", "Drama & Plays", 1606,
                "Prophecy and ruthless ambition drive a Scottish general to regicide and madness."),
    CuratedSpec("romeo-and-juliet", "william-shakespeare_romeo-and-juliet", "Drama", "Drama & Plays", 1597,
                "Two young lovers defy their feuding Verona houses in an enduring tragedy."),
    CuratedSpec("the-tempest", "william-shakespeare_the-tempest", "Drama", "Drama & Plays", 1611,
                "Exiled sorcerer Prospero raises a storm to reconcile past betrayals on an island."),
    CuratedSpec("the-importance-of-being-earnest", "oscar-wilde_the-importance-of-being-earnest", "Drama", "Drama & Plays", 1895,
                "Wilde's sparkling farce lampoons Victorian courtship, class, and double lives."),
    CuratedSpec("a-dolls-house", "henrik-ibsen_a-dolls-house_r-farquharson-sharp", "Drama", "Drama & Plays", 1879,
                "Nora Helmer confronts the hollow conventions of her marriage and claims autonomy."),
    CuratedSpec("the-cherry-orchard", "anton-chekhov_the-cherry-orchard_constance-garnett", "Drama", "Drama & Plays", 1904,
                "An aristocratic Russian family faces the loss of its ancestral estate with bittersweet humor."),
    CuratedSpec("doctor-faustus", "christopher-marlowe_the-tragical-history-of-doctor-faustus", "Drama", "Drama & Plays", 1592,
                "A restless scholar trades his soul for twenty-four years of forbidden knowledge."),
    CuratedSpec("oedipus-rex", "sophocles_oedipus-rex_francis-storr", "Drama", "Drama & Plays", -429,
                "King Oedipus uncovers a devastating truth while seeking the plague's cause in Thebes."),

    # --- Biography & Memoir (9) ---
    CuratedSpec("narrative-of-frederick-douglass", "frederick-douglass_narrative-of-the-life-of-frederick-douglass", "Biography & Memoir", "History & Memoir", 1845,
                "Frederick Douglass recounts his enslavement, literacy, and hard-won escape to freedom."),
    CuratedSpec("up-from-slavery", "booker-t-washington_up-from-slavery", "Biography & Memoir", "History & Memoir", 1901,
                "Booker T. Washington chronicles his rise from emancipation to founding Tuskegee."),
    CuratedSpec("autobiography-of-benjamin-franklin", "benjamin-franklin_the-autobiography-of-benjamin-franklin", "Biography & Memoir", "History & Memoir", 1791,
                "Benjamin Franklin shares witty lessons on self-improvement, printing, and civic life."),
    CuratedSpec("twelve-years-a-slave", "solomon-northup_twelve-years-a-slave", "Biography & Memoir", "History & Memoir", 1853,
                "A free New Yorker kidnapped into slavery records twelve years of endurance and survival."),
    CuratedSpec("incidents-in-the-life-of-a-slave-girl", "linda-brent_incidents-in-the-life-of-a-slave-girl", "Biography & Memoir", "History & Memoir", 1861,
                "Harriet Jacobs testifies to resistance, motherhood, and freedom under slavery."),
    CuratedSpec("interesting-narrative-of-olaudah-equiano", "olaudah-equiano_the-interesting-narrative-of-the-life-of-olaudah-equiano", "Biography & Memoir", "History & Memoir", 1789,
                "Equiano's firsthand account of the Middle Passage, seafaring, and abolition."),
    CuratedSpec("walden", "henry-david-thoreau_walden", "Biography & Memoir", "History & Memoir", 1854,
                "Thoreau reflects on simplicity, solitude, and nature during two years at Walden Pond."),
    CuratedSpec("confessions-of-an-english-opium-eater", "thomas-de-quincey_confessions-of-an-english-opium-eater", "Biography & Memoir", "History & Memoir", 1821,
                "De Quincey's vivid memoir explores memory, London nights, and opium-induced dreams."),
    CuratedSpec("the-voyage-of-the-beagle", "charles-darwin_the-voyage-of-the-beagle", "Biography & Memoir", "Essays & Science", 1839,
                "Charles Darwin's five-year scientific expedition journal around South America and the Galapagos."),

    # --- Essays & Philosophy (13) ---
    CuratedSpec("meditations", "marcus-aurelius_meditations_george-long", "Essays & Philosophy", "Philosophy", 180,
                "Emperor Marcus Aurelius's private Stoic reflections on virtue, duty, and equanimity."),
    CuratedSpec("plato-dialogues", "plato_dialogues_benjamin-jowett", "Essays & Philosophy", "Philosophy", -380,
                "Socrates examines justice, courage, knowledge, and the examined life in classic dialogues."),
    CuratedSpec("nicomachean-ethics", "aristotle_nicomachean-ethics_f-h-peters", "Essays & Philosophy", "Philosophy", -340,
                "Aristotle's foundational inquiry into virtue, friendship, and human flourishing."),
    CuratedSpec("epictetus-discourses", "epictetus_discourses_george-long", "Essays & Philosophy", "Philosophy", 108,
                "Practical Stoic teachings on inner freedom, resilience, and what lies within our control."),
    CuratedSpec("seneca-dialogues", "seneca_dialogues_aubrey-stewart", "Essays & Philosophy", "Philosophy", 65,
                "Seneca writes with lucidity on tranquility, anger, grief, and the shortness of life."),
    CuratedSpec("the-prince", "niccolo-machiavelli_the-prince_w-k-marriott", "Essays & Philosophy", "Philosophy", 1532,
                "Machiavelli's Renaissance treatise analyzes statecraft, power, and political fortune."),
    CuratedSpec("tao-te-ching", "laozi_tao-te-ching_james-legge", "Essays & Philosophy", "Philosophy", -400,
                "Ancient Daoist verses illuminate harmony, effortless action, and quiet wisdom."),
    CuratedSpec("descartes-philosophical-works", "rene-descartes_philosophical-works_john-veitch", "Essays & Philosophy", "Philosophy", 1641,
                "Descartes establishes systematic doubt and rational inquiry in his Meditations and Discourse."),
    CuratedSpec("enquiry-concerning-human-understanding", "david-hume_an-enquiry-concerning-human-understanding", "Essays & Philosophy", "Philosophy", 1748,
                "David Hume investigates causation, empiricism, and the limits of human reason."),
    CuratedSpec("on-liberty", "john-stuart-mill_on-liberty", "Essays & Philosophy", "Philosophy", 1859,
                "Mill's classic defense of free expression, individuality, and limits on social coercion."),
    CuratedSpec("vindication-of-the-rights-of-woman", "mary-wollstonecraft_a-vindication-of-the-rights-of-woman", "Essays & Philosophy", "Philosophy", 1792,
                "Wollstonecraft argues forcefully for equal education, reason, and civic dignity for women."),
    CuratedSpec("emerson-essays", "ralph-waldo-emerson_essays", "Essays & Philosophy", "Philosophy", 1841,
                "Emerson's transcendentalist essays champion self-reliance, nature, and moral courage."),
    CuratedSpec("the-origin-of-species", "charles-darwin_the-origin-of-species", "Essays & Philosophy", "Essays & Science", 1859,
                "Darwin presents the theory of evolution by natural selection across the living world."),
]


class PlainTextExtractor(HTMLParser):
    """Lightweight fallback HTML text extractor for offline verification."""

    SKIP_TAGS = {"script", "style", "svg", "nav", "footer", "header", "head"}
    BLOCK_TAGS = {
        "p", "div", "section", "h1", "h2", "h3", "h4", "h5", "h6",
        "li", "blockquote", "pre", "br", "hr", "article", "aside", "main", "table", "tr", "caption",
    }

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.skip_depth = 0
        self.chunks: List[str] = []

    def handle_starttag(self, tag: str, attrs) -> None:
        t = tag.lower()
        if t in self.SKIP_TAGS:
            self.skip_depth += 1
        elif self.skip_depth == 0 and t in self.BLOCK_TAGS:
            self.chunks.append("\n")

    def handle_endtag(self, tag: str) -> None:
        t = tag.lower()
        if t in self.SKIP_TAGS and self.skip_depth > 0:
            self.skip_depth -= 1
        elif self.skip_depth == 0 and t in self.BLOCK_TAGS:
            self.chunks.append("\n")
        elif self.skip_depth == 0 and t in {"td", "th"}:
            self.chunks.append(" ")

    def handle_data(self, data: str) -> None:
        if self.skip_depth == 0:
            self.chunks.append(data)

    def get_text(self) -> str:
        raw = "".join(self.chunks)
        lines = [" ".join(line.split()) for line in raw.splitlines()]
        text = "\n".join(line for line in lines if line)
        return text


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        while True:
            chunk = f.read(65536)
            if not chunk:
                break
            h.update(chunk)
    return h.hexdigest()


def curl_download(url: str, dest: Path, retries: int = 3) -> None:
    dest.parent.mkdir(parents=True, exist_ok=True)
    tmp = dest.with_suffix(dest.suffix + ".part")
    last_err: Optional[Exception] = None
    for attempt in range(1, retries + 1):
        try:
            subprocess.run(
                [
                    "/usr/bin/curl",
                    "-fsSL",
                    "--connect-timeout", "15",
                    "--max-time", "120",
                    "-A", "TypeRead-CatalogBuilder/1.0",
                    url,
                    "-o", str(tmp),
                ],
                check=True,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
            )
            tmp.replace(dest)
            return
        except subprocess.CalledProcessError as exc:
            last_err = exc
            if tmp.exists():
                tmp.unlink()
            if attempt < retries:
                time.sleep(1.0 * attempt)
    raise RuntimeError(f"Failed to download {url}: {last_err}")


def sanitize_xhtml_trademarks(xhtml_bytes: bytes) -> bytes:
    """Replace editorial Standard Ebooks citations in XHTML body text with neutral attribution."""
    if b"Standard Ebooks" not in xhtml_bytes and b"standard ebooks" not in xhtml_bytes.lower():
        return xhtml_bytes
    text = xhtml_bytes.decode("utf-8", errors="replace")
    updated = SE_CITE_RE.sub("<cite>—\u2060Editor</cite>", text)
    return updated.encode("utf-8")


def strip_boilerplate_from_opf(
    opf_bytes: bytes,
    book_id: str,
    description: str,
    strip_cover: bool = True,
    strip_illustrations: bool = False,
) -> Tuple[bytes, Set[str], str, str]:
    """
    Remove Standard Ebooks boilerplate spine items, trademarked cover/publisher metadata,
    and update OPF metadata so modified EPUBs are clearly identified as TypeRead adaptations
    of CC0 1.0 public-domain source files.
    Returns (updated_opf_bytes, excluded_hrefs_relative_to_opf, title, author).
    """
    ET.register_namespace("", "http://www.idpf.org/2007/opf")
    ET.register_namespace("dc", "http://purl.org/dc/elements/1.1/")
    root = ET.fromstring(opf_bytes)

    ns = {
        "opf": "http://www.idpf.org/2007/opf",
        "dc": "http://purl.org/dc/elements/1.1/",
    }

    title_el = root.find(".//dc:title", ns)
    author_el = root.find(".//dc:creator", ns)
    title = (title_el.text or "").strip() if title_el is not None else ""
    author = (author_el.text or "").strip() if author_el is not None else ""

    metadata = root.find("opf:metadata", ns)
    if metadata is not None:
        removed_ids: Set[str] = set()
        for child in list(metadata):
            tag = local_tag(child.tag)
            cid = child.attrib.get("id", "")
            prop = child.attrib.get("property", "")
            refines = child.attrib.get("refines", "")
            href = child.attrib.get("href", "")
            text_val = (child.text or "").strip()

            if tag == "identifier" and (cid == "uid" or "standardebooks.org" in text_val.lower()):
                child.text = f"urn:typeread:catalog:{book_id}"
                continue

            if tag == "publisher":
                child.text = "TypeRead"
                continue

            if tag == "rights":
                child.text = (
                    "The source text of this work is in the public domain. "
                    "This edition is adapted for TypeRead from CC0 1.0 public-domain source files."
                )
                continue

            if tag == "description" and description:
                child.text = description
                continue

            if tag == "meta" and prop == "file-as" and refines == "#publisher":
                child.text = "TypeRead"
                continue

            if tag == "link" and (
                "standardebooks" in href.lower()
                or refines in {"#publisher", "#vcs-repository"}
            ):
                metadata.remove(child)
                continue

            if tag == "meta" and (
                cid in {"conformance-statement", "long-description", "vcs-repository"}
                or prop in {"a11y:certifiedBy", "se:long-description"}
                or prop.startswith("se:url.")
                or refines == "#conformance-statement"
                or (strip_cover and child.attrib.get("name", "").lower() == "cover")
                or "standard ebooks" in text_val.lower()
                or "standardebooks.org" in text_val.lower()
            ):
                if cid:
                    removed_ids.add(f"#{cid}")
                metadata.remove(child)
                continue

        if removed_ids:
            for child in list(metadata):
                if child.attrib.get("refines", "") in removed_ids:
                    metadata.remove(child)

    manifest = root.find("opf:manifest", ns)
    spine = root.find("opf:spine", ns)
    guide = root.find("opf:guide", ns)

    excluded_ids: Set[str] = set()
    excluded_hrefs: Set[str] = set()

    if manifest is not None:
        for item in list(manifest):
            href = item.attrib.get("href", "")
            item_id = item.attrib.get("id", "")
            mtype = item.attrib.get("media-type", "")
            base = posixpath.basename(href).lower()
            props = item.attrib.get("properties", "")
            is_cover = "cover-image" in props or base.startswith("cover.")
            is_non_cover_image = mtype.startswith("image/") and not is_cover
            if (
                base in BOILERPLATE_SPINE_BASENAMES
                or base in EXCLUDED_ASSET_BASENAMES
                or (strip_cover and is_cover)
                or (strip_illustrations and is_non_cover_image)
            ):
                manifest.remove(item)
                if item_id:
                    excluded_ids.add(item_id)
                if href:
                    excluded_hrefs.add(href)

    if spine is not None:
        for itemref in list(spine):
            if itemref.attrib.get("idref", "") in excluded_ids:
                spine.remove(itemref)

    if guide is not None:
        for ref in list(guide):
            if ref.attrib.get("href", "") in excluded_hrefs:
                guide.remove(ref)

    updated = ET.tostring(root, encoding="utf-8", xml_declaration=True)
    return updated, excluded_hrefs, title, author


def build_epub_from_tarball(
    tar_path: Path,
    epub_out: Path,
    book_id: str,
    description: str,
    strip_cover: bool = True,
    strip_illustrations: bool = False,
) -> Tuple[str, str, int, int, int]:
    """
    Build a clean, trademark-sanitized EPUB from a Standard Ebooks GitHub source tarball.
    Returns (title, author, chapter_count, char_count, word_count).
    """
    src_files: Dict[str, bytes] = {}
    with tarfile.open(tar_path, "r:gz") as tf:
        for member in tf.getmembers():
            if not member.isfile():
                continue
            parts = member.name.split("/", 1)
            if len(parts) < 2:
                continue
            rel = parts[1]
            if not rel.startswith("src/"):
                continue
            inner = rel[len("src/"):]
            f = tf.extractfile(member)
            if f is None:
                continue
            src_files[inner] = f.read()

    if "META-INF/container.xml" not in src_files or "epub/content.opf" not in src_files:
        raise RuntimeError(f"Missing container.xml or content.opf in {tar_path}")

    opf_bytes, excluded_hrefs, title, author = strip_boilerplate_from_opf(
        src_files["epub/content.opf"],
        book_id=book_id,
        description=description,
        strip_cover=strip_cover,
        strip_illustrations=strip_illustrations,
    )
    src_files["epub/content.opf"] = opf_bytes

    excluded_paths = {posixpath.normpath(posixpath.join("epub", h)) for h in excluded_hrefs}

    # Check spine XHTML files for "Project Gutenberg" text and compute fallback stats
    ET.register_namespace("", "http://www.idpf.org/2007/opf")
    opf_root = ET.fromstring(opf_bytes)
    ns = {"opf": "http://www.idpf.org/2007/opf"}
    id_to_href: Dict[str, Tuple[str, str]] = {}
    for item in opf_root.findall(".//opf:manifest/opf:item", ns):
        id_to_href[item.attrib["id"]] = (item.attrib["href"], item.attrib.get("media-type", ""))

    chapter_count = 0
    char_count = 0
    word_count = 0
    for itemref in opf_root.findall(".//opf:spine/opf:itemref", ns):
        idref = itemref.attrib.get("idref", "")
        if idref not in id_to_href:
            continue
        href, mtype = id_to_href[idref]
        if "html" not in mtype:
            continue
        full_zip_path = posixpath.normpath(posixpath.join("epub", href))
        raw_html = src_files.get(full_zip_path)
        if raw_html is None:
            raise RuntimeError(f"Missing spine file {full_zip_path} in {tar_path}")
        raw_html = convert_drama_tables_in_xhtml(raw_html)
        raw_html = sanitize_xhtml_trademarks(raw_html)
        src_files[full_zip_path] = raw_html
        decoded = raw_html.decode("utf-8", errors="replace")
        if "project gutenberg" in decoded.lower():
            raise RuntimeError(f"Found Project Gutenberg reference in {full_zip_path} of {tar_path}")
        extractor = PlainTextExtractor()
        extractor.feed(decoded)
        txt = extractor.get_text()
        if txt.strip():
            chapter_count += 1
            char_count += len(txt.encode("utf-16-le")) // 2
            word_count += len(txt.split())

    if chapter_count == 0 or char_count < MIN_CHARS:
        raise RuntimeError(f"Insufficient readable text in {tar_path}: chapters={chapter_count}, chars={char_count}")

    epub_out.parent.mkdir(parents=True, exist_ok=True)
    tmp_epub = epub_out.with_suffix(".epub.tmp")
    with zipfile.ZipFile(tmp_epub, "w") as zf:
        # EPUB spec requires mimetype first and uncompressed
        zi_mime = zipfile.ZipInfo("mimetype")
        zi_mime.compress_type = zipfile.ZIP_STORED
        zf.writestr(zi_mime, b"application/epub+zip")

        for inner in sorted(src_files.keys()):
            norm = posixpath.normpath(inner)
            if norm == "mimetype" or norm in excluded_paths:
                continue
            base = posixpath.basename(norm).lower()
            if base in EXCLUDED_ASSET_BASENAMES or base == "toc.ncx":
                continue
            zi = zipfile.ZipInfo(norm)
            zi.compress_type = zipfile.ZIP_DEFLATED
            zf.writestr(zi, src_files[inner], compress_type=zipfile.ZIP_DEFLATED, compresslevel=9)

    tmp_epub.replace(epub_out)
    return title, author, chapter_count, char_count, word_count


def process_book(spec: CuratedSpec, cache_dir: Path, strip_cover: bool = True) -> Dict[str, object]:
    tar_path = cache_dir / f"{spec.repo}.tar.gz"
    if not tar_path.exists() or tar_path.stat().st_size == 0:
        url = f"https://github.com/standardebooks/{spec.repo}/archive/refs/heads/{spec.branch}.tar.gz"
        curl_download(url, tar_path)

    epub_path = BOOKS_DIR / f"{spec.id}.epub"
    title, author, chapter_count, char_count, word_count = build_epub_from_tarball(
        tar_path,
        epub_path,
        book_id=spec.id,
        description=spec.description,
        strip_cover=strip_cover,
        strip_illustrations=False,
    )
    size_bytes = epub_path.stat().st_size
    if size_bytes > 2 * 1024 * 1024:
        # Strip inline illustration binaries (TypeRead strips <img>/<svg> during parsing)
        title, author, chapter_count, char_count, word_count = build_epub_from_tarball(
            tar_path,
            epub_path,
            book_id=spec.id,
            description=spec.description,
            strip_cover=strip_cover,
            strip_illustrations=True,
        )
        size_bytes = epub_path.stat().st_size
    if size_bytes > MAX_BOOK_BYTES and not strip_cover:
        # Retry stripping oversized cover if single book still exceeds 5 MiB
        title, author, chapter_count, char_count, word_count = build_epub_from_tarball(
            tar_path,
            epub_path,
            book_id=spec.id,
            description=spec.description,
            strip_cover=True,
            strip_illustrations=True,
        )
        size_bytes = epub_path.stat().st_size

    return {
        "id": spec.id,
        "title": title,
        "author": author,
        "form": spec.form,
        "genre": spec.genre,
        "language": "en",
        "year": spec.year,
        "description": spec.description,
        "source": spec.source,
        "filename": f"{spec.id}.epub",
        "path": f"books/{spec.id}.epub",
        "sizeBytes": size_bytes,
        "sha256": sha256_file(epub_path),
        "wordCount": word_count,
        "charCount": char_count,
        "chapterCount": chapter_count,
    }


def cmd_build(args: argparse.Namespace) -> int:
    BOOKS_DIR.mkdir(parents=True, exist_ok=True)
    cache_dir = Path(args.cache_dir) if args.cache_dir else Path(tempfile.gettempdir()) / "typeread_se_cache"
    cache_dir.mkdir(parents=True, exist_ok=True)

    print(f"Building {len(CURATED_BOOKS)} curated EPUBs (cache: {cache_dir})...")
    entries: List[Dict[str, object]] = []
    errors: List[str] = []

    with concurrent.futures.ThreadPoolExecutor(max_workers=args.workers) as pool:
        fut_map = {
            pool.submit(process_book, spec, cache_dir, True): spec
            for spec in CURATED_BOOKS
        }
        for idx, fut in enumerate(concurrent.futures.as_completed(fut_map), 1):
            spec = fut_map[fut]
            try:
                entry = fut.result()
                entries.append(entry)
                if idx % 10 == 0 or idx == len(CURATED_BOOKS):
                    print(f"  [{idx}/{len(CURATED_BOOKS)}] built {spec.id} ({entry['sizeBytes']} bytes)")
            except Exception as exc:
                errors.append(f"{spec.id} ({spec.repo}): {exc}")

    if errors:
        print("Build errors:", file=sys.stderr)
        for e in errors:
            print(f"  - {e}", file=sys.stderr)
        return 1

    entries.sort(key=lambda e: str(e["id"]))
    total_bytes = sum(int(e["sizeBytes"]) for e in entries)
    print(f"Total EPUB size: {total_bytes / (1024 * 1024):.2f} MiB (limit {MAX_TOTAL_BYTES / (1024 * 1024):.0f} MiB)")

    manifest = {
        "version": 1,
        "generatedAt": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "books": entries,
    }
    CATALOG_JSON.write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"Wrote {CATALOG_JSON} with {len(entries)} books.")
    return 0


def cmd_sanitize_existing() -> int:
    """Sanitize existing catalog EPUBs in-place for trademark cleanliness and cover consistency."""
    if not CATALOG_JSON.exists():
        print(f"Missing {CATALOG_JSON}", file=sys.stderr)
        return 1

    manifest = json.loads(CATALOG_JSON.read_text(encoding="utf-8"))
    spec_by_id = {s.id: s for s in CURATED_BOOKS}

    for entry in manifest["books"]:
        book_id = str(entry["id"])
        epub_path = BOOKS_DIR / str(entry["filename"])
        if not epub_path.exists():
            print(f"Missing EPUB: {epub_path}", file=sys.stderr)
            return 1

        description = spec_by_id[book_id].description if book_id in spec_by_id else str(entry.get("description", ""))
        files: Dict[str, bytes] = {}
        with zipfile.ZipFile(epub_path, "r") as zf:
            for name in zf.namelist():
                files[name] = zf.read(name)

        if "epub/content.opf" not in files:
            print(f"Missing epub/content.opf in {epub_path}", file=sys.stderr)
            return 1

        opf_bytes, excluded_hrefs, _, _ = strip_boilerplate_from_opf(
            files["epub/content.opf"],
            book_id=book_id,
            description=description,
            strip_cover=True,
            strip_illustrations=False,
        )
        files["epub/content.opf"] = opf_bytes
        excluded_paths = {posixpath.normpath(posixpath.join("epub", h)) for h in excluded_hrefs}

        tmp_epub = epub_path.with_suffix(".epub.tmp")
        with zipfile.ZipFile(tmp_epub, "w") as zf:
            zi_mime = zipfile.ZipInfo("mimetype")
            zi_mime.compress_type = zipfile.ZIP_STORED
            zf.writestr(zi_mime, b"application/epub+zip")

            for inner in sorted(files.keys()):
                norm = posixpath.normpath(inner)
                if norm == "mimetype" or norm in excluded_paths:
                    continue
                base = posixpath.basename(norm).lower()
                if base in EXCLUDED_ASSET_BASENAMES or base == "toc.ncx" or base.startswith("cover."):
                    continue
                payload = files[inner]
                if norm.endswith(".xhtml"):
                    payload = sanitize_xhtml_trademarks(payload)
                zi = zipfile.ZipInfo(norm)
                zi.compress_type = zipfile.ZIP_DEFLATED
                zf.writestr(zi, payload, compress_type=zipfile.ZIP_DEFLATED, compresslevel=9)

        tmp_epub.replace(epub_path)
        entry["source"] = CATALOG_SOURCE
        entry["sizeBytes"] = epub_path.stat().st_size
        entry["sha256"] = sha256_file(epub_path)

    manifest["generatedAt"] = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    CATALOG_JSON.write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    total_bytes = sum(int(e["sizeBytes"]) for e in manifest["books"])
    print(f"Sanitized {len(manifest['books'])} EPUBs ({total_bytes / (1024 * 1024):.2f} MiB total).")
    return 0


def cmd_sync_from_rust(args: argparse.Namespace) -> int:
    stats_path = Path(args.sync_from_rust)
    if not stats_path.exists():
        print(f"Missing stats file: {stats_path}", file=sys.stderr)
        return 1
    manifest = json.loads(CATALOG_JSON.read_text(encoding="utf-8"))
    by_id: Dict[str, Dict[str, object]] = {b["id"]: b for b in manifest["books"]}

    raw = stats_path.read_text(encoding="utf-8")
    updated_count = 0
    for line in raw.splitlines():
        line = line.strip()
        if not line or line.startswith("#"):
            continue
        parts = line.split("\t")
        if len(parts) != 6:
            continue
        book_id, title, author, ch_cnt, char_cnt, word_cnt = parts
        if book_id not in by_id:
            continue
        entry = by_id[book_id]
        entry["title"] = title
        entry["author"] = author
        entry["chapterCount"] = int(ch_cnt)
        entry["charCount"] = int(char_cnt)
        entry["wordCount"] = int(word_cnt)
        epub_path = BOOKS_DIR / entry["filename"]
        entry["sizeBytes"] = epub_path.stat().st_size
        entry["sha256"] = sha256_file(epub_path)
        updated_count += 1

    manifest["generatedAt"] = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    CATALOG_JSON.write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"Synced exact Rust parser stats for {updated_count} books into {CATALOG_JSON}.")
    return 0


def verify_single_epub(epub_path: Path, expected_id: str, expected_size: int, expected_sha: str) -> List[str]:
    errs: List[str] = []
    if not epub_path.exists():
        return [f"{expected_id}: missing file {epub_path}"]
    actual_size = epub_path.stat().st_size
    if actual_size <= 0 or actual_size > MAX_BOOK_BYTES:
        errs.append(f"{expected_id}: sizeBytes {actual_size} out of bounds (1..{MAX_BOOK_BYTES})")
    if actual_size != expected_size:
        errs.append(f"{expected_id}: sizeBytes mismatch (manifest={expected_size}, disk={actual_size})")
    actual_sha = sha256_file(epub_path)
    if actual_sha != expected_sha:
        errs.append(f"{expected_id}: sha256 mismatch (manifest={expected_sha}, disk={actual_sha})")

    try:
        with zipfile.ZipFile(epub_path, "r") as zf:
            names = set(zf.namelist())
            if "META-INF/container.xml" not in names:
                errs.append(f"{expected_id}: missing META-INF/container.xml")
                return errs
            container = ET.fromstring(zf.read("META-INF/container.xml"))
            rootfile = None
            for elem in container.iter():
                if elem.tag.endswith("rootfile") and "full-path" in elem.attrib:
                    rootfile = elem.attrib["full-path"]
                    break
            if not rootfile or rootfile not in names:
                errs.append(f"{expected_id}: missing OPF rootfile {rootfile}")
                return errs
            opf_raw = zf.read(rootfile)
            opf_str = opf_raw.decode("utf-8", errors="replace")
            if "standard ebooks" in opf_str.lower() or "standardebooks" in opf_str.lower():
                errs.append(f"{expected_id}: OPF still contains Standard Ebooks branding/URLs")
            opf = ET.fromstring(opf_raw)
            opf_dir = posixpath.dirname(rootfile)

            title = ""
            author = ""
            publisher = ""
            for elem in opf.iter():
                if elem.tag.endswith("}title") or elem.tag == "title":
                    if elem.text and elem.text.strip():
                        title = elem.text.strip()
                elif elem.tag.endswith("}creator") or elem.tag == "creator":
                    if elem.text and elem.text.strip() and not author:
                        author = elem.text.strip()
                elif elem.tag.endswith("}publisher") or elem.tag == "publisher":
                    if elem.text and elem.text.strip() and not publisher:
                        publisher = elem.text.strip()
            if not title:
                errs.append(f"{expected_id}: missing <dc:title> in OPF")
            if not author:
                errs.append(f"{expected_id}: missing <dc:creator> in OPF")
            if publisher != "TypeRead":
                errs.append(f"{expected_id}: expected <dc:publisher>TypeRead</dc:publisher>, got {publisher!r}")
            if any(posixpath.basename(n).lower().startswith("cover.") for n in names):
                errs.append(f"{expected_id}: EPUB still contains a cover.* asset")

            manifest_items: Dict[str, Tuple[str, str]] = {}
            spine_refs: List[str] = []
            for elem in opf.iter():
                if elem.tag.endswith("}item") or elem.tag == "item":
                    iid = elem.attrib.get("id", "")
                    href = elem.attrib.get("href", "")
                    mtype = elem.attrib.get("media-type", "")
                    if iid and href:
                        manifest_items[iid] = (href, mtype)
                elif elem.tag.endswith("}itemref") or elem.tag == "itemref":
                    idref = elem.attrib.get("idref", "")
                    if idref:
                        spine_refs.append(idref)

            html_spine = 0
            combined_spine_text: List[str] = []
            for idref in spine_refs:
                if idref not in manifest_items:
                    errs.append(f"{expected_id}: missing manifest item for spine idref={idref}")
                    continue
                href, mtype = manifest_items[idref]
                if "html" not in mtype:
                    continue
                zip_entry = posixpath.normpath(posixpath.join(opf_dir, href)) if opf_dir else posixpath.normpath(href)
                if zip_entry not in names:
                    errs.append(f"{expected_id}: missing spine file {zip_entry}")
                    continue
                html_spine += 1
                body_str = zf.read(zip_entry).decode("utf-8", errors="replace")
                combined_spine_text.append(body_str)
                if "project gutenberg" in body_str.lower():
                    errs.append(f"{expected_id}: found 'Project Gutenberg' text in {zip_entry}")
                if "standard ebooks" in body_str.lower():
                    errs.append(f"{expected_id}: found 'Standard Ebooks' text in {zip_entry}")
                if "z3998:drama" in body_str and "<table" in body_str.lower():
                    errs.append(f"{expected_id}: z3998:drama file {zip_entry} still contains <table> markup")
            if expected_id == "romeo-and-juliet":
                if "Two households, both alike in dignity" not in "".join(combined_spine_text):
                    errs.append(f"{expected_id}: missing Prologue Chorus verse ('Two households, both alike in dignity')")
            if html_spine == 0:
                errs.append(f"{expected_id}: spine has 0 HTML items")
    except zipfile.BadZipFile:
        errs.append(f"{expected_id}: invalid ZIP/EPUB archive")
    except ET.ParseError as exc:
        errs.append(f"{expected_id}: XML parse error: {exc}")

    return errs


def cmd_verify_only() -> int:
    if not CATALOG_JSON.exists():
        print(f"FAIL: missing {CATALOG_JSON}", file=sys.stderr)
        return 1
    manifest = json.loads(CATALOG_JSON.read_text(encoding="utf-8"))
    errors: List[str] = []

    if manifest.get("version") != 1:
        errors.append(f"version must be 1, got {manifest.get('version')}")

    gen_at = manifest.get("generatedAt", "")
    if not isinstance(gen_at, str) or not re.match(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$", gen_at):
        errors.append(f"invalid generatedAt RFC3339 UTC string: {gen_at!r}")

    books = manifest.get("books")
    if not isinstance(books, list):
        print("FAIL: manifest.books must be an array", file=sys.stderr)
        return 1

    if not (MIN_BOOKS <= len(books) <= MAX_BOOKS):
        errors.append(f"book count {len(books)} outside [{MIN_BOOKS}, {MAX_BOOKS}]")

    seen_ids: Set[str] = set()
    form_counts: Dict[str, int] = {f: 0 for f in VALID_FORMS}
    total_bytes = 0
    expected_filenames: Set[str] = set()

    ids = [b.get("id", "") for b in books]
    if ids != sorted(ids):
        errors.append("books array is not deterministically sorted by id")

    for idx, b in enumerate(books):
        bid = b.get("id", "")
        if not isinstance(bid, str) or not SLUG_RE.match(bid):
            errors.append(f"books[{idx}]: invalid id {bid!r}")
            continue
        if bid in seen_ids:
            errors.append(f"duplicate id {bid!r}")
        seen_ids.add(bid)

        for req_str in ("title", "author", "genre", "description"):
            val = b.get(req_str, "")
            if not isinstance(val, str) or not val.strip():
                errors.append(f"{bid}: empty {req_str}")

        desc = b.get("description", "")
        if isinstance(desc, str) and len(desc) > 180:
            errors.append(f"{bid}: description exceeds 180 chars ({len(desc)})")

        form = b.get("form")
        if form not in VALID_FORMS:
            errors.append(f"{bid}: invalid form {form!r}")
        else:
            form_counts[form] += 1

        if b.get("language") != "en":
            errors.append(f"{bid}: language must be 'en', got {b.get('language')!r}")

        if not isinstance(b.get("year"), int):
            errors.append(f"{bid}: year must be an integer")

        if b.get("source") not in VALID_SOURCES:
            errors.append(f"{bid}: invalid source {b.get('source')!r}")

        expected_fn = f"{bid}.epub"
        if b.get("filename") != expected_fn:
            errors.append(f"{bid}: filename must be {expected_fn!r}, got {b.get('filename')!r}")
        if b.get("path") != f"books/{expected_fn}":
            errors.append(f"{bid}: path must be 'books/{expected_fn}', got {b.get('path')!r}")
        expected_filenames.add(expected_fn)

        sha = b.get("sha256", "")
        if not isinstance(sha, str) or not SHA256_RE.match(sha):
            errors.append(f"{bid}: invalid sha256 {sha!r}")

        size_bytes = b.get("sizeBytes", 0)
        if not isinstance(size_bytes, int) or size_bytes <= 0 or size_bytes > MAX_BOOK_BYTES:
            errors.append(f"{bid}: invalid sizeBytes {size_bytes}")
        else:
            total_bytes += size_bytes

        if not isinstance(b.get("wordCount"), int) or b["wordCount"] <= 0:
            errors.append(f"{bid}: wordCount must be > 0")
        if not isinstance(b.get("charCount"), int) or b["charCount"] < MIN_CHARS:
            errors.append(f"{bid}: charCount must be >= {MIN_CHARS}")
        if not isinstance(b.get("chapterCount"), int) or b["chapterCount"] <= 0:
            errors.append(f"{bid}: chapterCount must be > 0")

        errors.extend(verify_single_epub(BOOKS_DIR / expected_fn, bid, int(size_bytes), str(sha)))

    for form, cnt in form_counts.items():
        if cnt == 0:
            errors.append(f"form {form!r} has 0 books")

    if total_bytes > MAX_TOTAL_BYTES:
        errors.append(f"total size {total_bytes} exceeds limit {MAX_TOTAL_BYTES}")

    if BOOKS_DIR.exists():
        disk_epubs = {p.name for p in BOOKS_DIR.glob("*.epub")}
        stray = sorted(disk_epubs - expected_filenames)
        if stray:
            errors.append(f"stray unreferenced .epub files in catalog/books/: {stray}")

    if errors:
        print(f"Verification FAILED with {len(errors)} error(s):", file=sys.stderr)
        for err in errors[:50]:
            print(f"  - {err}", file=sys.stderr)
        return 1

    print(f"Verification PASSED: {len(books)} books, {total_bytes / (1024 * 1024):.2f} MiB total.")
    print("Counts by form:")
    for form in VALID_FORMS:
        print(f"  - {form}: {form_counts[form]}")
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description="Build and verify TypeRead curated EPUB catalog.")
    parser.add_argument("--build", action="store_true", help="Download sources and build EPUBs + catalog.json")
    parser.add_argument("--sanitize-existing", action="store_true", help="Sanitize existing catalog EPUBs in-place for trademark cleanliness")
    parser.add_argument("--verify-only", action="store_true", help="Verify existing catalog.json and EPUBs offline")
    parser.add_argument("--sync-from-rust", type=str, default=None, help="Sync exact parser stats from TSV")
    parser.add_argument("--cache-dir", type=str, default=None, help="Cache directory for downloaded source tarballs")
    parser.add_argument("--workers", type=int, default=4, help="Parallel build workers")
    args = parser.parse_args()

    if args.verify_only:
        return cmd_verify_only()
    if args.sanitize_existing:
        rc = cmd_sanitize_existing()
        if rc != 0:
            return rc
        return cmd_verify_only()
    if args.sync_from_rust:
        return cmd_sync_from_rust(args)
    if args.build:
        rc = cmd_build(args)
        if rc != 0:
            return rc
        return cmd_verify_only()

    parser.print_help()
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
