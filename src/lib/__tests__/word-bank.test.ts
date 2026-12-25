import { describe, expect, it } from "vitest";
import { easy, hard, medium, practiceWordBank, practiceWordBanks } from "../word-bank";

const PROHIBITED_WORDS = new Set([
  // Explicit / NSFW / slurs / offensive terms
  "anal",
  "erotic",
  "bondage",
  "hardcore",
  "sperm",
  "breasts",
  "breast",
  "ass",
  "babes",
  "intercourse",
  "sexually",
  "sexual",
  "sex",
  "sexes",
  "erect",
  "erected",
  "oral",
  "retarded",
  "retard",
  "homosexual",
  "homosexuality",
  "lesbian",
  "gay",
  "porn",
  "pornography",
  "nude",
  "naked",
  "fetish",
  "rape",
  "incest",
  "whore",
  "slut",
  "bitch",
  "fuck",
  "shit",
  "cunt",
  "dick",
  "cock",
  "pussy",
  // Graphic clinical / bodily-fluid / disease terms
  "fetus",
  "fetal",
  "uterus",
  "bowel",
  "vomiting",
  "vomit",
  "aids",
  "hiv",
  "cancer",
  "malignant",
  "hepatitis",
  "tuberculosis",
  "schizophrenia",
  "biopsy",
  "chemotherapy",
  // Violent / atrocity / drug terms
  "terrorist",
  "terrorism",
  "torture",
  "murdered",
  "murder",
  "holocaust",
  "nazi",
  "drug",
  "drugs",
  "cocaine",
  "heroin",
  "kill",
  "killer",
  "bombing",
  "bombs",
  "ammunition",
  "missile",
  "missiles",
  "suicide",
  // 2000s web-spam / gambling / acronyms / abbreviations
  "ringtones",
  "spam",
  "casino",
  "poker",
  "gambling",
  "perl",
  "asp",
  "php",
  "html",
  "xml",
  "url",
  "usb",
  "dvd",
  "fax",
  "vat",
  "inc",
  "ltd",
  "llc",
  "corp",
  "isbn",
  "issn",
  "http",
  "https",
  "pics",
  "ads",
  "forums",
  "forum",
  "admin",
  "login",
  "logout",
  "blog",
  "blogs",
  "gimmer",
]);

describe("practice word banks", () => {
  const tiers = [
    ["easy", easy],
    ["medium", medium],
    ["hard", hard],
  ] as const;

  it("preserves exported collection and default word bank shape", () => {
    expect(practiceWordBanks.easy).toBe(easy);
    expect(practiceWordBanks.medium).toBe(medium);
    expect(practiceWordBanks.hard).toBe(hard);
    expect(practiceWordBank).toBe(easy);
  });

  it("provides at least 200 words per tier", () => {
    for (const [tier, words] of tiers) {
      expect(words.length, `${tier} should have >= 200 words`).toBeGreaterThanOrEqual(200);
    }
  });

  it("contains zero duplicate words within each tier or across tiers", () => {
    const acrossTiers = new Set<string>();
    for (const [tier, words] of tiers) {
      const seenInTier = new Set<string>();
      for (const word of words) {
        expect(seenInTier.has(word), `duplicate "${word}" in ${tier}`).toBe(false);
        expect(acrossTiers.has(word), `cross-tier duplicate "${word}" in ${tier}`).toBe(false);
        seenInTier.add(word);
        acrossTiers.add(word);
      }
    }
  });

  it("contains only lowercase alphabetic tokens", () => {
    for (const [tier, words] of tiers) {
      const invalid = words.filter((word) => !/^[a-z]+$/.test(word));
      expect(invalid, `non-alphabetic tokens in ${tier}`).toEqual([]);
    }
  });

  it("excludes all prohibited explicit, violent, clinical, and spam words", () => {
    for (const [tier, words] of tiers) {
      const flagged = words.filter((word) => PROHIBITED_WORDS.has(word));
      expect(flagged, `prohibited words found in ${tier}`).toEqual([]);
    }
  });
});
