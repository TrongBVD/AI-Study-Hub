const pdfParse = require("pdf-parse");
const mammoth = require("mammoth");

const MAX_DOCUMENT_CHUNKS = 500;
const DEFAULT_CHUNK_SIZE = 1200;
const DEFAULT_CHUNK_OVERLAP = 180;
const MIN_SECTION_FLUSH_RATIO = 0.25;
const MIN_TAIL_CHUNK_CHARS = 200;
const MAX_CONTEXT_PREFIX_CHARS = 256;
const EMBEDDING_INPUT_MAX_CHARS = 7000;
const EMBEDDING_PROMPT_OVERHEAD = 55; // "Represent this study document chunk for retrieval: " = 51
const HARD_MAX_BODY_CHARS =
  EMBEDDING_INPUT_MAX_CHARS - EMBEDDING_PROMPT_OVERHEAD - MAX_CONTEXT_PREFIX_CHARS;

const PAGE_BREAK_SENTINEL = "\f";

const SUPERSCRIPT_MAP = {
  0: "⁰",
  1: "¹",
  2: "²",
  3: "³",
  4: "⁴",
  5: "⁵",
  6: "⁶",
  7: "⁷",
  8: "⁸",
  9: "⁹",
  "+": "⁺",
  "-": "⁻",
  n: "ⁿ",
  i: "ⁱ",
};

const SUBSCRIPT_MAP = {
  0: "₀",
  1: "₁",
  2: "₂",
  3: "₃",
  4: "₄",
  5: "₅",
  6: "₆",
  7: "₇",
  8: "₈",
  9: "₉",
  "+": "₊",
  "-": "₋",
  i: "ᵢ",
};

// Confirmed Adobe Symbol / Wingdings PUA codepoint mappings found in academic PDFs
const PUA_SYMBOL_MAP = {
  "\uf0e0": " → ",
  "\uf0ae": " → ",
  "\uf0dc": " → ",
  "\uf0e8": " → ",
  "\uf0de": " ⇒ ",
  "\uf0ac": " ← ",
  "\uf0ab": " ↔ ",
  "\uf0b7": "• ",
  "\uf0a7": "• ",
  "\uf0fc": "• ",
  "\uf0d8": "• ",
  "\uf076": "• ",
  "\uf0a8": "• ",
  "\uf0a1": "• ",
  "\uf061": "α",
  "\uf062": "β",
  "\uf067": "γ",
  "\uf064": "δ",
  "\uf044": "Δ",
  "\uf065": "ε",
  "\uf068": "η",
  "\uf071": "θ",
  "\uf06c": "λ",
  "\uf06d": "μ",
  "\uf070": "π",
  "\uf072": "ρ",
  "\uf073": "σ",
  "\uf053": "Σ",
  "\uf074": "τ",
  "\uf066": "φ",
  "\uf046": "Φ",
  "\uf077": "ω",
  "\uf057": "Ω",
  "\uf0b1": "±",
  "\uf0b4": "×",
  "\uf0b8": "÷",
  "\uf0a3": "≤",
  "\uf0b3": "≥",
  "\uf0b9": "≠",
  "\uf0bb": "≈",
  "\uf0a5": "∞",
  "\uf0d6": "√",
  "\uf0ce": "∈",
  "\uf0cf": "∉",
};

const KNOWN_UPPERCASE_HEADINGS = new Set([
  "ABSTRACT",
  "INTRODUCTION",
  "BACKGROUND",
  "METHODOLOGY",
  "METHODS",
  "RESULTS",
  "DISCUSSION",
  "CONCLUSION",
  "CONCLUSIONS",
  "REFERENCES",
  "BIBLIOGRAPHY",
  "APPENDIX",
  "PROFILE",
  "SUMMARY",
  "EDUCATION",
  "EXPERIENCE",
  "WORK EXPERIENCE",
  "PROJECTS",
  "KEY PROJECTS",
  "SKILLS",
  "TECHNICAL SKILLS",
  "CERTIFICATIONS",
  "AWARDS",
  "ACTIVITIES",
  "TABLE OF CONTENTS",
  "MỤC LỤC",
  "MUC LUC",
  "LỜI MỞ ĐẦU",
  "LỜI NÓI ĐẦU",
  "KẾT LUẬN",
  "TÀI LIỆU THAM KHẢO",
]);

// Heading patterns covering diverse academic, legal, medical, technical, SQL, exam, and CV domains
const MAJOR_HEADING_PATTERN =
  /^(?:#{1,2}\s+.+|(?:chương|phần|chapter|part|module|unit|lecture|chuyên\s+đề)\s+(?:[0-9ivxlcdm]+|một|hai|ba|bốn|năm|sáu|bảy|tám|chín|mười)(?:\s*[:.\-–—]\s*.*|\s+.+)?|(?:phần|chương)\s+[A-ZÀ-ỸĐ][A-ZÀ-ỸĐ\s,&\-–—]{2,80}|(?:\(\s*bài\s+\d+\s*\)\s*)?bài\s+\d+(?:\s*[:.\-–—]\s*.*|\s+.+)?)$/iu;

const SUB_HEADING_PATTERN =
  /^(?:#{3,6}\s+.+|(?:mục|điều|khoản|tiết|section|article|clause|appendix|phụ\s+lục|definition|theorem|lemma|corollary|proposition|properties|property|algorithm|example|ví\s+dụ|question|use\s+case)\s+[0-9ivxlcdm]+(?:\.[0-9]+)*(?:\s*[:.\-–—]\s*.*|\s+.+)?|Q\d{1,2}\s*(?:\([^)]{1,30}\))?\s*[:.]?(?:\s+.*)?|(?:[ivxlcdm]{1,6}\.|[0-9]{1,2}(?:\.[0-9]{1,2}){1,3}[.)]?|[0-9]{1,2}\))\s+\S.{1,110}|(?:BR|UC|FR|NFR)-\d{1,3}\b.*|\(\s*bài\s+\d+\s*\)\s*[ivxlcdm]+\.\s+\S.*)$/iu;

const SQL_CREATE_TABLE_PATTERN =
  /^CREATE\s+(?:OR\s+REPLACE\s+)?(?:TABLE|VIEW|FUNCTION|INDEX|TYPE)\s+(?:IF\s+NOT\s+EXISTS\s+)?([a-zA-Z0-9_."]+)/i;

const PROTECTED_CODE_LINE_PATTERN =
  /^(?:CREATE\s+(?:TABLE|VIEW|INDEX|FUNCTION|TYPE)|ALTER\s+TABLE|CONSTRAINT\s+|PRIMARY\s+KEY|FOREIGN\s+KEY|#include\b|#define\b|void\s+main\b|int\s+main\b|```|\s{2,}(?:if|for|while|return|printf|scanf|const|let|var|function|SELECT|INSERT|UPDATE|DELETE)\b)/i;

const STANDALONE_PAGE_FURNITURE_PATTERN =
  /^(?:\d{1,4}|\d{1,4}\s*\|\s*page|page\s+\d{1,4}(?:\s*(?:of|\/)\s*\d{1,4})?|trang\s+\d{1,4}(?:\s*\/\s*\d{1,4})?|\d{1,4}\s*\/\s*\d{1,4}|\.)$/i;

const DECORATIVE_RULE_PATTERN = /^[_\-=~*•·\.—–\s]{8,}$/;
const TOC_DOT_LEADER_PATTERN = /^(.{2,140}?)\s*(?:\.\s*){5,}(\d{1,4})\s*$/;

/**
 * Check whether text contains genuine Hangul syllables outside the PDF-truncated
 * astral math window (U+D400..U+D7FF). Real Korean text virtually always uses
 * common Hangul syllables in U+AC00..U+D3FF.
 */
function hasGenuineKoreanHangul(text) {
  return /[\uAC00-\uD3FF\u1100-\u11FF\u3130-\u318F]/.test(String(text || ""));
}

/**
 * Safely recover pdf.js v1.10 16-bit truncated Astral Math Alphanumeric Symbols
 * (U+1D400..U+1D7FF truncated to U+D400..U+D7FF, e.g. 푃 -> P, 휎 -> σ, 훼 -> α).
 * Only runs when the document has NO genuine Korean Hangul in U+AC00..U+D3FF.
 */
function recoverTruncatedMathGlyphs(str, allowMathRecovery) {
  if (!allowMathRecovery || !str) return str;
  if (!/[\uD400-\uD7FF]/.test(str)) return str;

  let out = "";
  for (let i = 0; i < str.length; i += 1) {
    const cp = str.charCodeAt(i);
    if (cp >= 0xd400 && cp <= 0xd7ff) {
      const astral = cp + 0x10000;
      const decoded = String.fromCodePoint(astral).normalize("NFKC");
      if (/^[A-Za-z0-9α-ωΑ-Ω∂∇ϵϑϰϕϱϖ]$/.test(decoded)) {
        out += decoded;
        continue;
      }
    }
    out += str[i];
  }
  return out;
}

/**
 * Normalize verified PUA symbols (Adobe Symbol/Wingdings) and FontAwesome icons
 * while preserving adjacent text, and repair legacy VNI "Ƣ" before "ơ/Ơ" vowels.
 */
function normalizePuaAndLegacyGlyphs(input) {
  let text = String(input || "");
  if (!text) return "";

  if (/[\uf000-\uf8ff]/.test(text)) {
    let out = "";
    for (let i = 0; i < text.length; i += 1) {
      const ch = text[i];
      const code = ch.charCodeAt(0);
      if (code >= 0xf000 && code <= 0xf8ff) {
        if (Object.prototype.hasOwnProperty.call(PUA_SYMBOL_MAP, ch)) {
          out += PUA_SYMBOL_MAP[ch];
        } else {
          // Drop decorative FontAwesome/Wingdings icons cleanly as a space
          out += " ";
        }
      } else {
        out += ch;
      }
    }
    text = out;
  }

  // Repair legacy VNI encoding where "Ư/ư" before "ơ/ờ/ớ/ở/ỡ/ợ" was extracted as "Ƣ/ƣ" (e.g. CHƢƠNG -> CHƯƠNG)
  text = text
    .replace(/Ƣ(?=[ƠơỜờỚớỞởỠỡỢợ])/g, "Ư")
    .replace(/ƣ(?=[ƠơỜờỚớỞởỠỡỢợ])/g, "ư");

  return text;
}

/**
 * Convert short numeric/variable superscripts or subscripts into clean Unicode when geometry confirms it.
 */
function formatGeometricScript(rawText, kind) {
  const trimmed = String(rawText || "").trim();
  if (!trimmed || trimmed.length > 3) return null;
  const map = kind === "sup" ? SUPERSCRIPT_MAP : SUBSCRIPT_MAP;
  const chars = [...trimmed];
  if (chars.every((ch) => Object.prototype.hasOwnProperty.call(map, ch))) {
    return chars.map((ch) => map[ch]).join("");
  }
  return null;
}

/**
 * Layout-aware pdf-parse pagerender that preserves real page breaks, inserts missing
 * horizontal spaces based on glyph geometry (fixing "LetHdenote"), and keeps inline
 * math subscripts/superscripts on the same line instead of fragmenting into 1-char lines.
 */
function createLayoutAwarePageRenderer(capturedPages) {
  return function renderPage(pageData) {
    const renderOptions = {
      normalizeWhitespace: false,
      disableCombineTextItems: false,
    };

    return pageData.getTextContent(renderOptions).then((textContent) => {
      const items = Array.isArray(textContent?.items) ? textContent.items : [];
      const lines = [];
      let currentLine = null;

      for (const item of items) {
        const str = String(item?.str || "");
        if (!str) continue;

        const transform = Array.isArray(item.transform) ? item.transform : [10, 0, 0, 10, 0, 0];
        const x = Number(transform[4]) || 0;
        const y = Number(transform[5]) || 0;
        const fontSize = Math.max(
          4,
          Math.abs(Number(transform[0])) ||
            Math.abs(Number(transform[3])) ||
            Number(item.height) ||
            10,
        );
        const width = Math.max(0, Number(item.width) || 0);
        const endX = x + width;

        if (!currentLine) {
          currentLine = {
            y,
            fontSize,
            endX,
            gapBefore: 0,
            text: str,
          };
          continue;
        }

        const yDiff = y - currentLine.y;
        const absYDiff = Math.abs(yDiff);
        const sameLineTolerance = Math.max(2.2, currentLine.fontSize * 0.48);
        const isInlineSubOrSup =
          absYDiff <= currentLine.fontSize * 0.72 &&
          fontSize <= currentLine.fontSize * 0.88 &&
          x >= currentLine.endX - currentLine.fontSize * 0.5 &&
          x <= currentLine.endX + currentLine.fontSize * 2.2 &&
          str.trim().length <= 4;

        if (absYDiff <= sameLineTolerance || isInlineSubOrSup) {
          const gap = x - currentLine.endX;
          if (isInlineSubOrSup && absYDiff > 1.8) {
            const scriptFormatted = formatGeometricScript(
              str,
              yDiff > 0 ? "sup" : "sub",
            );
            if (scriptFormatted) {
              currentLine.text += scriptFormatted;
              currentLine.endX = Math.max(currentLine.endX, endX);
              continue;
            }
          }

          const needsSpace =
            gap > Math.max(1.5, currentLine.fontSize * 0.16) &&
            !/\s$/.test(currentLine.text) &&
            !/^\s/.test(str);

          currentLine.text += needsSpace ? ` ${str}` : str;
          currentLine.endX = Math.max(currentLine.endX, endX);
        } else {
          lines.push(currentLine);
          const verticalDrop = currentLine.y - y;
          const isParagraphGap = verticalDrop > currentLine.fontSize * 1.75;
          currentLine = {
            y,
            fontSize,
            endX,
            gapBefore: isParagraphGap ? 2 : 1,
            text: str,
          };
        }
      }

      if (currentLine) {
        lines.push(currentLine);
      }

      let pageText = "";
      for (let idx = 0; idx < lines.length; idx += 1) {
        const line = lines[idx];
        const cleanedLine = line.text.replace(/[ \t]+/g, " ").trim();
        if (!cleanedLine) continue;
        if (pageText) {
          pageText += line.gapBefore >= 2 ? "\n\n" : "\n";
        }
        pageText += cleanedLine;
      }

      capturedPages.push(pageText);
      return `${pageText}${PAGE_BREAK_SENTINEL}`;
    });
  };
}

/**
 * Build a position-stable fingerprint for a candidate running header/footer line
 * by normalizing whitespace and masking page counters without touching emitted text.
 */
function fingerprintMarginLine(line) {
  const trimmed = String(line || "").trim();
  if (!trimmed || trimmed.length < 3 || trimmed.length > 140) return "";
  if (PROTECTED_CODE_LINE_PATTERN.test(trimmed)) return "";

  return trimmed
    .toLowerCase()
    .replace(/\btrang\s*\d+\b/gi, "trang #")
    .replace(/\bpage\s*\d+(?:\s*(?:of|\/)\s*\d+)?\b/gi, "page #")
    .replace(/\b\d+\s*\|\s*page\b/gi, "# | page")
    .replace(/\b\d+\s*\/\s*\d+\b/g, "# / #")
    .replace(/\bvolume\s*\d+\s*,\s*\d{4}\b/gi, "volume #, #")
    .replace(/\d+$/g, "#")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Conservatively strip repeating running headers/footers that occur in the same
 * top or bottom margin band on >= 3 distinct pages, plus isolated page counters.
 */
function stripRepeatingPageFurniture(pages) {
  if (!Array.isArray(pages) || pages.length < 3) {
    return Array.isArray(pages) ? pages : [];
  }

  const MARGIN_BAND = 3;
  const topCounts = new Map();
  const bottomCounts = new Map();

  const pageLinesList = pages.map((page) =>
    String(page || "")
      .replace(/\r\n?/g, "\n")
      .split("\n"),
  );

  for (const lines of pageLinesList) {
    const nonEmptyIndexes = [];
    lines.forEach((line, idx) => {
      if (line.trim()) nonEmptyIndexes.push(idx);
    });
    if (nonEmptyIndexes.length < 2) continue;

    const band = Math.min(MARGIN_BAND, Math.floor(nonEmptyIndexes.length / 2));

    const topSeen = new Set();
    for (const idx of nonEmptyIndexes.slice(0, band)) {
      const fp = fingerprintMarginLine(lines[idx]);
      if (fp && !topSeen.has(fp)) {
        topSeen.add(fp);
        topCounts.set(fp, (topCounts.get(fp) || 0) + 1);
      }
    }

    const bottomSeen = new Set();
    for (const idx of nonEmptyIndexes.slice(-band)) {
      const fp = fingerprintMarginLine(lines[idx]);
      if (fp && !bottomSeen.has(fp)) {
        bottomSeen.add(fp);
        bottomCounts.set(fp, (bottomCounts.get(fp) || 0) + 1);
      }
    }
  }

  const recurringTop = new Set(
    [...topCounts.entries()]
      .filter(([, count]) => count >= 3)
      .map(([fp]) => fp),
  );
  const recurringBottom = new Set(
    [...bottomCounts.entries()]
      .filter(([, count]) => count >= 3)
      .map(([fp]) => fp),
  );

  return pageLinesList.map((lines, pageIndex) => {
    const nonEmptyIndexes = [];
    lines.forEach((line, idx) => {
      if (line.trim()) nonEmptyIndexes.push(idx);
    });
    const band = Math.min(MARGIN_BAND, Math.floor(nonEmptyIndexes.length / 2));
    const topBandSet = new Set(band > 0 ? nonEmptyIndexes.slice(0, band) : []);
    const bottomBandSet = new Set(band > 0 ? nonEmptyIndexes.slice(-band) : []);

    const kept = [];
    for (let idx = 0; idx < lines.length; idx += 1) {
      const rawLine = lines[idx];
      const trimmed = rawLine.trim();
      if (!trimmed) {
        kept.push("");
        continue;
      }

      const inTop = topBandSet.has(idx);
      const inBottom = bottomBandSet.has(idx);

      if ((inTop || inBottom) && STANDALONE_PAGE_FURNITURE_PATTERN.test(trimmed)) {
        continue;
      }

      // Preserve page 1's opening title while stripping repeated margins on pages >= 2
      if (inTop && pageIndex > 0) {
        const fp = fingerprintMarginLine(trimmed);
        if (fp && recurringTop.has(fp)) continue;
      }
      if (inBottom) {
        const fp = fingerprintMarginLine(trimmed);
        if (fp && recurringBottom.has(fp)) continue;
      }

      kept.push(rawLine);
    }

    return kept.join("\n");
  });
}

/**
 * Clean extracted text while preserving paragraph, code, SQL, table, and formula
 * structure so section headings and semantic units remain intact.
 */
function cleanExtractedText(text, options = {}) {
  let working = String(text || "")
    .replace(/^\uFEFF/, "")
    .replace(/\u0000/g, "") // PostgreSQL rejects NUL bytes (22P05)
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n");

  const allowMathRecovery =
    options.allowMathRecovery !== false && !hasGenuineKoreanHangul(working);

  working = recoverTruncatedMathGlyphs(working, allowMathRecovery);
  working = normalizePuaAndLegacyGlyphs(working);
  working = working.normalize("NFC");

  // Rejoin hyphenated PDF line-wrapped words in prose (avoiding IDs like BR-08 / uppercase codes)
  working = working.replace(/([a-zà-ỹ]{2,})-\n([a-zà-ỹ]{2,})/gu, "$1$2");

  const rawLines = working.split("\n");
  const cleanedLines = [];
  let inCodeFence = false;
  let tocRunBuffer = [];

  const flushTocBuffer = () => {
    if (tocRunBuffer.length >= 3) {
      for (const entry of tocRunBuffer) {
        cleanedLines.push(`${entry.label} (p. ${entry.page})`);
      }
    } else {
      for (const entry of tocRunBuffer) {
        cleanedLines.push(entry.raw);
      }
    }
    tocRunBuffer = [];
  };

  for (const rawLine of rawLines) {
    const trimmed = rawLine.trim();

    if (/^```/.test(trimmed)) {
      flushTocBuffer();
      inCodeFence = !inCodeFence;
      cleanedLines.push(rawLine.replace(/[ \t]+$/g, ""));
      continue;
    }

    if (inCodeFence) {
      cleanedLines.push(rawLine.replace(/[ \t]+$/g, ""));
      continue;
    }

    if (!trimmed) {
      flushTocBuffer();
      cleanedLines.push("");
      continue;
    }

    if (DECORATIVE_RULE_PATTERN.test(trimmed)) {
      flushTocBuffer();
      continue;
    }

    if (STANDALONE_PAGE_FURNITURE_PATTERN.test(trimmed) && trimmed === ".") {
      continue;
    }

    const tocMatch = trimmed.match(TOC_DOT_LEADER_PATTERN);
    if (tocMatch) {
      tocRunBuffer.push({
        raw: trimmed,
        label: tocMatch[1].replace(/\s+/g, " ").trim(),
        page: tocMatch[2],
      });
      continue;
    }

    flushTocBuffer();
    const isCodeOrSql = PROTECTED_CODE_LINE_PATTERN.test(rawLine);
    if (isCodeOrSql) {
      cleanedLines.push(rawLine.replace(/[ \t]+$/g, ""));
    } else {
      cleanedLines.push(trimmed.replace(/[ \t]{2,}/g, " "));
    }
  }
  flushTocBuffer();

  return cleanedLines
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * Extract readable text from an uploaded file (Multer memoryStorage with file.buffer).
 */
async function extractTextFromFile(file) {
  if (!file) {
    throw new Error("Missing uploaded file.");
  }

  if (!file.buffer) {
    throw new Error(
      "Missing file buffer. Please make sure multer is using memoryStorage.",
    );
  }

  const mimeType = file.mimetype;
  const originalName = file.originalname || "";

  // PDF — use layout-aware pagerender so page boundaries & spacing are preserved
  if (
    mimeType === "application/pdf" ||
    originalName.toLowerCase().endsWith(".pdf")
  ) {
    const capturedPages = [];
    const result = await pdfParse(file.buffer, {
      pagerender: createLayoutAwarePageRenderer(capturedPages),
    });

    if (capturedPages.length > 0) {
      const cleanedPages = stripRepeatingPageFurniture(capturedPages);
      const joined = cleanedPages.join("\n\n");
      return cleanExtractedText(joined);
    }

    return cleanExtractedText(String(result.text || "").replace(/\f/g, "\n\n"));
  }

  // DOCX
  if (
    mimeType ===
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document" ||
    originalName.toLowerCase().endsWith(".docx")
  ) {
    const result = await mammoth.extractRawText({
      buffer: file.buffer,
    });

    return cleanExtractedText(result.value || "");
  }

  // TXT
  if (
    mimeType === "text/plain" ||
    originalName.toLowerCase().endsWith(".txt")
  ) {
    return cleanExtractedText(file.buffer.toString("utf-8"));
  }

  throw new Error(
    "Unsupported file type for text extraction. Only PDF, DOCX, and TXT are supported.",
  );
}

/**
 * Detect whether a single line represents a structural heading in multi-domain documents.
 */
function classifyHeadingLine(line) {
  const trimmed = String(line || "").trim();
  if (!trimmed || trimmed.length > 140) {
    return null;
  }

  // SQL DDL table/view/function heading
  const sqlMatch = trimmed.match(SQL_CREATE_TABLE_PATTERN);
  if (sqlMatch) {
    return {
      level: 2,
      text: `Table ${sqlMatch[1].replace(/"/g, "")}`,
      keepInlineWithBlock: true,
    };
  }

  const upper = trimmed.replace(/[:.\-–—]+$/, "").trim().toUpperCase();
  if (KNOWN_UPPERCASE_HEADINGS.has(upper)) {
    return {
      level: 1,
      text: trimmed.replace(/[:.\-–—]+$/, "").trim(),
    };
  }

  const endsWithSentencePunctuation = /[.!?;]$/.test(trimmed);
  const wordCount = trimmed.split(/\s+/).length;

  if (
    MAJOR_HEADING_PATTERN.test(trimmed) &&
    (!endsWithSentencePunctuation || wordCount <= 14)
  ) {
    return {
      level: 1,
      text: trimmed.replace(/^#{1,6}\s+/, "").replace(/\s+/g, " ").trim(),
    };
  }

  if (
    SUB_HEADING_PATTERN.test(trimmed) &&
    (!endsWithSentencePunctuation || wordCount <= 16)
  ) {
    return {
      level: 2,
      text: trimmed.replace(/^#{1,6}\s+/, "").replace(/\s+/g, " ").trim(),
    };
  }

  return null;
}

/**
 * Parse cleaned text line-by-line into cohesive structural blocks (headings,
 * SQL CREATE TABLE statements, code blocks, and regular paragraphs) so single-newline
 * PDFs/SQL/CVs get accurate section tracking and clean cut points.
 */
function parseStructuredBlocks(cleanText) {
  const lines = String(cleanText || "").split("\n");
  const blocks = [];

  let majorHeading = "";
  let subHeading = "";
  let pendingHeadings = [];
  let currentLines = [];
  let currentSectionPath = "";
  let currentIsMajorBreak = false;

  const getActivePath = () =>
    [majorHeading, subHeading].filter(Boolean).join(" > ");

  const flushParagraph = () => {
    if (currentLines.length === 0) return;
    const text = currentLines.join("\n").trim();
    if (text) {
      blocks.push({
        text,
        sectionPath: currentSectionPath,
        isMajorBreak: currentIsMajorBreak,
      });
    }
    currentLines = [];
    currentIsMajorBreak = false;
  };

  for (let i = 0; i < lines.length; i += 1) {
    const rawLine = lines[i];
    const trimmed = rawLine.trim();

    // Consume SQL CREATE TABLE ... ; as one cohesive structural block
    const sqlMatch = trimmed.match(SQL_CREATE_TABLE_PATTERN);
    if (sqlMatch) {
      flushParagraph();
      subHeading = `Table ${sqlMatch[1].replace(/"/g, "")}`;
      const sqlLines = [...pendingHeadings, rawLine];
      pendingHeadings = [];
      let parenDepth =
        (rawLine.match(/\(/g) || []).length - (rawLine.match(/\)/g) || []).length;
      while (i + 1 < lines.length && (!/;\s*$/.test(lines[i].trim()) || parenDepth > 0)) {
        i += 1;
        sqlLines.push(lines[i]);
        parenDepth +=
          (lines[i].match(/\(/g) || []).length - (lines[i].match(/\)/g) || []).length;
        if (/;\s*$/.test(lines[i].trim()) && parenDepth <= 0) break;
      }
      blocks.push({
        text: sqlLines.join("\n").trim(),
        sectionPath: getActivePath(),
        isMajorBreak: true,
      });
      continue;
    }

    if (!trimmed) {
      flushParagraph();
      continue;
    }

    const heading = classifyHeadingLine(trimmed);
    if (heading && !heading.keepInlineWithBlock) {
      flushParagraph();
      if (heading.level === 1) {
        majorHeading = heading.text;
        subHeading = "";
        currentIsMajorBreak = true;
      } else {
        subHeading = heading.text;
      }
      // Keep heading attached to its first following content block
      pendingHeadings.push(trimmed);
      currentSectionPath = getActivePath();
      continue;
    }

    if (currentLines.length === 0) {
      currentSectionPath = getActivePath();
      if (pendingHeadings.length > 0) {
        currentLines.push(...pendingHeadings);
        pendingHeadings = [];
      }
    }
    currentLines.push(rawLine);
  }

  flushParagraph();

  if (pendingHeadings.length > 0) {
    blocks.push({
      text: pendingHeadings.join("\n").trim(),
      sectionPath: getActivePath(),
      isMajorBreak: false,
    });
  }

  return blocks;
}

/**
 * Split a large text unit recursively using semantic boundaries:
 * Paragraphs (\n\n) -> Lines (\n) -> Sentences -> Clauses -> Words -> Characters.
 */
function recursiveSplitSegment(text, maxLen) {
  const trimmed = String(text || "").trim();
  if (!trimmed) return [];
  if (trimmed.length <= maxLen) return [trimmed];

  const separators = [
    { split: /\n\n+/, joiner: "\n\n" },
    { split: /\n+/, joiner: "\n" },
    { split: /(?<=[.!?。！？;])\s+/, joiner: " " },
    { split: /(?<=[,:])\s+/, joiner: " " },
    { split: /\s+/, joiner: " " },
  ];

  for (const { split, joiner } of separators) {
    const parts = trimmed.split(split).map((p) => p.trim()).filter(Boolean);
    if (parts.length <= 1) continue;

    const merged = [];
    let current = "";

    for (const part of parts) {
      if (!current) {
        if (part.length <= maxLen) {
          current = part;
        } else {
          merged.push(...recursiveSplitSegment(part, maxLen));
        }
        continue;
      }

      const candidate = `${current}${joiner}${part}`;
      if (candidate.length <= maxLen) {
        current = candidate;
      } else {
        merged.push(current);
        if (part.length <= maxLen) {
          current = part;
        } else {
          merged.push(...recursiveSplitSegment(part, maxLen));
          current = "";
        }
      }
    }

    if (current) {
      merged.push(current);
    }

    if (merged.length > 0) {
      return merged;
    }
  }

  // Ultimate fallback for uninterrupted strings without whitespace (e.g., long URLs/base64)
  const hardSlices = [];
  for (let i = 0; i < trimmed.length; i += maxLen) {
    let end = Math.min(trimmed.length, i + maxLen);
    // Avoid splitting UTF-16 surrogate pairs
    if (end < trimmed.length) {
      const code = trimmed.charCodeAt(end - 1);
      if (code >= 0xd800 && code <= 0xdbff) {
        end -= 1;
      }
    }
    hardSlices.push(trimmed.slice(i, end));
    i = end - maxLen;
  }
  return hardSlices;
}

/**
 * Build a clean overlap tail from the end of a chunk using whole sentences/lines/words
 * rather than cutting characters mid-word.
 */
function extractCleanOverlap(chunkText, targetOverlap) {
  if (!chunkText || targetOverlap <= 0) return "";

  const units = String(chunkText)
    .split(/(?<=[.!?。！？;\n])\s+/)
    .map((u) => u.trim())
    .filter(Boolean);

  if (units.length > 1) {
    const overlapUnits = [];
    let length = 0;

    for (let i = units.length - 1; i >= 1; i -= 1) {
      const unit = units[i];
      const addedLen = unit.length + (overlapUnits.length > 0 ? 1 : 0);
      if (length + addedLen > targetOverlap && overlapUnits.length > 0) {
        break;
      }
      if (unit.length <= targetOverlap * 1.5) {
        overlapUnits.unshift(unit);
        length += addedLen;
      } else {
        break;
      }
    }

    if (overlapUnits.length > 0) {
      return overlapUnits.join(" ");
    }
  }

  if (chunkText.length <= targetOverlap) return chunkText;
  const rawTail = chunkText.slice(chunkText.length - targetOverlap);
  const firstSpace = rawTail.indexOf(" ");
  return firstSpace > 0 ? rawTail.slice(firstSpace + 1).trim() : rawTail.trim();
}

/**
 * Format a compact contextual header (capped at MAX_CONTEXT_PREFIX_CHARS)
 * for multi-domain retrieval accuracy.
 */
function buildContextPrefix(options = {}, sectionPath = "") {
  const parts = [];

  if (options.documentTitle) {
    const cleanTitle = String(options.documentTitle)
      .replace(/(?:\.(?:pdf|docx|txt|md))+$/i, "")
      .replace(/[\r\n]+/g, " ")
      .trim()
      .slice(0, 80);
    if (cleanTitle) {
      parts.push(`Tài liệu: ${cleanTitle}`);
    }
  }

  const tags = options.hierarchicalTags;
  if (tags && typeof tags === "object") {
    const domainTrail = [tags.level1, tags.level2, tags.level3]
      .filter((level) => level && String(level).trim() && String(level).trim() !== "Other")
      .map((level) => String(level).trim());
    if (domainTrail.length > 0) {
      parts.push(`Lĩnh vực: ${domainTrail.join(" > ").slice(0, 75)}`);
    }
  }

  if (sectionPath) {
    parts.push(`Mục: ${String(sectionPath).replace(/[\r\n]+/g, " ").trim().slice(0, 80)}`);
  }

  if (parts.length === 0) return "";
  let header = `[${parts.join(" | ")}]\n`;
  if (header.length > MAX_CONTEXT_PREFIX_CHARS) {
    header = `[${parts.join(" | ").slice(0, MAX_CONTEXT_PREFIX_CHARS - 3)}]\n`;
  }
  return header;
}

function isSubstantiveBody(bodyText) {
  const alnum = String(bodyText || "").match(/[\p{L}\p{N}]/gu);
  return Array.isArray(alnum) && alnum.length >= 10;
}

/**
 * Pack structured blocks into body records [{ body, sectionPath }] with given
 * target size, overlap, and section-break policy.
 */
function packStructuredBlocks(
  structuredBlocks,
  options,
  targetChunkSize,
  effectiveOverlap,
  respectMajorBreaks = true,
) {
  const packed = [];
  let currentBuffer = "";
  let currentSectionPath = "";

  const pushBody = (bodyText, sectionPath) => {
    const trimmedBody = String(bodyText || "").trim();
    if (!trimmedBody) return;
    packed.push({
      body: trimmedBody,
      sectionPath: sectionPath || "",
    });
  };

  for (const block of structuredBlocks) {
    const prefixReserve = buildContextPrefix(options, block.sectionPath).length;
    const maxBodySize = Math.min(
      HARD_MAX_BODY_CHARS,
      Math.max(200, targetChunkSize - prefixReserve),
    );

    if (
      respectMajorBreaks &&
      block.isMajorBreak &&
      currentBuffer.length >= Math.floor(maxBodySize * MIN_SECTION_FLUSH_RATIO)
    ) {
      pushBody(currentBuffer, currentSectionPath);
      currentBuffer = "";
    }

    const segments = recursiveSplitSegment(block.text, maxBodySize);

    for (const segment of segments) {
      if (!currentBuffer) {
        currentBuffer = segment;
        currentSectionPath = block.sectionPath;
        continue;
      }

      const candidate = `${currentBuffer}\n\n${segment}`;
      if (candidate.length <= maxBodySize) {
        currentBuffer = candidate;
        if (!currentSectionPath && block.sectionPath) {
          currentSectionPath = block.sectionPath;
        }
      } else {
        pushBody(currentBuffer, currentSectionPath);

        const overlapTail =
          respectMajorBreaks && block.isMajorBreak
            ? ""
            : extractCleanOverlap(currentBuffer, effectiveOverlap);

        if (overlapTail && `${overlapTail}\n\n${segment}`.length <= maxBodySize) {
          currentBuffer = `${overlapTail}\n\n${segment}`;
        } else {
          currentBuffer = segment;
        }
        currentSectionPath = block.sectionPath;
      }
    }
  }

  if (currentBuffer) {
    pushBody(currentBuffer, currentSectionPath);
  }

  // Merge tiny trailing orphan chunk into predecessor when safe (proportional to targetChunkSize)
  const effectiveMinTail = Math.min(
    MIN_TAIL_CHUNK_CHARS,
    Math.floor(targetChunkSize * 0.25),
  );
  if (packed.length >= 2 && effectiveMinTail > 0) {
    const last = packed[packed.length - 1];
    const prev = packed[packed.length - 2];
    if (last.body.length < effectiveMinTail) {
      const mergedBody = `${prev.body}\n\n${last.body}`;
      const prevPrefixLen = buildContextPrefix(options, prev.sectionPath).length;
      const mergeLimit = Math.min(
        HARD_MAX_BODY_CHARS,
        targetChunkSize - prevPrefixLen + effectiveMinTail,
      );
      if (mergedBody.length <= mergeLimit && mergedBody.length <= HARD_MAX_BODY_CHARS) {
        prev.body = mergedBody;
        packed.pop();
      }
    }
  }

  // Filter out pure-noise chunks unless it's the only chunk in the document
  if (packed.length > 1) {
    const substantive = packed.filter((item) => isSubstantiveBody(item.body));
    if (substantive.length > 0) {
      return substantive;
    }
  }

  return packed;
}

/**
 * Structure-Aware Recursive & Contextual Chunking for multi-domain documents
 * with adaptive sizing so large textbooks achieve full coverage within MAX_DOCUMENT_CHUNKS
 * while staying safely under EMBEDDING_INPUT_MAX_CHARS.
 *
 * Backward-compatible signature:
 * - splitTextIntoChunks(text, chunkSize = 1200, overlap = 180, options = {})
 * - splitTextIntoChunks(text, optionsObject)
 */
function splitTextIntoChunks(
  text,
  chunkSizeOrOptions = DEFAULT_CHUNK_SIZE,
  overlap = DEFAULT_CHUNK_OVERLAP,
  maybeOptions = {},
) {
  let requestedChunkSize = DEFAULT_CHUNK_SIZE;
  let requestedOverlap = DEFAULT_CHUNK_OVERLAP;
  let options = {};

  if (chunkSizeOrOptions && typeof chunkSizeOrOptions === "object") {
    options = chunkSizeOrOptions;
    requestedChunkSize =
      Number(options.chunkSize) > 0 ? Number(options.chunkSize) : DEFAULT_CHUNK_SIZE;
    requestedOverlap =
      options.overlap !== undefined && Number(options.overlap) >= 0
        ? Number(options.overlap)
        : DEFAULT_CHUNK_OVERLAP;
  } else {
    requestedChunkSize =
      Number(chunkSizeOrOptions) > 0 ? Number(chunkSizeOrOptions) : DEFAULT_CHUNK_SIZE;
    requestedOverlap = Number(overlap) >= 0 ? Number(overlap) : DEFAULT_CHUNK_OVERLAP;
    options = maybeOptions && typeof maybeOptions === "object" ? maybeOptions : {};
  }

  const cleanText = cleanExtractedText(text);
  if (!cleanText) {
    return [];
  }

  const structuredBlocks = parseStructuredBlocks(cleanText);
  if (structuredBlocks.length === 0) {
    return [];
  }

  const basePrefixLen = buildContextPrefix(options, "").length;
  const maxTotalChunkSize = HARD_MAX_BODY_CHARS + basePrefixLen;
  const minAdaptiveSize =
    Math.ceil(cleanText.length / 460) + requestedOverlap + basePrefixLen;

  let currentChunkSize = Math.min(
    maxTotalChunkSize,
    Math.max(requestedChunkSize, minAdaptiveSize),
  );
  let effectiveOverlap = Math.min(
    requestedOverlap,
    Math.floor(currentChunkSize * 0.35),
  );

  // Dry-pack and adapt upward if a massive textbook exceeds MAX_DOCUMENT_CHUNKS (500)
  let packed = packStructuredBlocks(
    structuredBlocks,
    options,
    currentChunkSize,
    effectiveOverlap,
    true,
  );

  if (packed.length > MAX_DOCUMENT_CHUNKS) {
    const scaledSize = Math.min(
      maxTotalChunkSize,
      Math.ceil(cleanText.length / (MAX_DOCUMENT_CHUNKS - 25)) +
        effectiveOverlap +
        basePrefixLen,
    );
    packed = packStructuredBlocks(
      structuredBlocks,
      options,
      Math.max(currentChunkSize, scaledSize),
      Math.min(effectiveOverlap, 120),
      false,
    );
  }

  if (packed.length > MAX_DOCUMENT_CHUNKS) {
    packed = packStructuredBlocks(
      structuredBlocks,
      options,
      maxTotalChunkSize,
      0,
      false,
    );
  }

  return packed.slice(0, MAX_DOCUMENT_CHUNKS).map(({ body, sectionPath }) => {
    const prefix = buildContextPrefix(options, sectionPath);
    const maxAllowedBody = Math.max(
      200,
      EMBEDDING_INPUT_MAX_CHARS - EMBEDDING_PROMPT_OVERHEAD - prefix.length,
    );
    const safeBody =
      body.length > maxAllowedBody ? body.slice(0, maxAllowedBody).trim() : body;
    return prefix ? `${prefix}${safeBody}` : safeBody;
  });
}

module.exports = {
  extractTextFromFile,
  cleanExtractedText,
  splitTextIntoChunks,
  recoverTruncatedMathGlyphs,
  normalizePuaAndLegacyGlyphs,
  stripRepeatingPageFurniture,
};
