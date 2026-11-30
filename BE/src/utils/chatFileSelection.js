/**
 * Hybrid AI Chatbot File-Selection & Multi-Document Retrieval Scoring Utilities.
 *
 * Implements:
 * 1. Vietnamese diacritic folding & identifier-preserving tokenization
 * 2. Explicit filename / title / distinctive alias lock-on (Mode A)
 * 3. Comparative / multi-document intent detection
 * 4. Token-based BM25 lexical scoring over chunk bodies (excluding synthetic prefixes)
 * 5. Multi-signal document relevance scoring: D = 0.25*T + 0.20*H + 0.35*V + 0.20*L
 * 6. Adaptive document pruning vs balanced comparative/overview allocation
 */

const STOPWORDS = new Set([
  // Vietnamese
  "la", "gi", "cua", "va", "voi", "cho", "trong", "nay", "kia", "do", "cac",
  "nhung", "mot", "nhu", "the", "nao", "sao", "tai", "ve", "tu", "den", "hay",
  "hoac", "duoc", "khong", "co", "khac", "nhau", "giong", "giup", "toi", "minh",
  "ban", "file", "tep", "tai", "lieu", "van", "ban", "noi", "dung", "tom", "tat",
  "giai", "thich", "neu", "ke", "ten", "liet", "ke", "phan", "tich", "hoi", "dap",
  "thu", "xem", "bao", "nhieu", "may", "khi", "dau", "ai", "lam", "de", "boi",
  "vi", "ma", "thi", "cung", "rat", "nhieu", "it", "hon", "nhat", "vao", "ra",
  // English
  "the", "is", "are", "was", "were", "be", "been", "being", "have", "has", "had",
  "do", "does", "did", "will", "would", "should", "could", "can", "may", "might",
  "a", "an", "and", "or", "but", "if", "of", "at", "by", "for", "with", "about",
  "against", "between", "into", "through", "during", "before", "after", "above",
  "below", "to", "from", "up", "down", "in", "out", "on", "off", "over", "under",
  "what", "which", "who", "whom", "this", "that", "these", "those", "how", "why",
  "when", "where", "tell", "me", "explain", "summarize", "summary", "overview",
  "file", "files", "document", "documents", "doc", "docs", "source", "sources",
  "please", "give", "show", "list", "find",
]);

const GENERIC_SINGLE_MENTIONS = new Set([
  "pdf", "docx", "txt", "md", "file", "doc", "document", "tailieu", "baitap",
  "chapter", "bai", "phan", "chuong", "summary", "sample", "test", "answer",
  "notes", "note", "slide", "slides", "lecture", "week", "part", "assignment",
  "project", "report", "paper", "research", "cv", "resume", "readme", "license",
  "probability", "physics", "biology", "chemistry", "mathematics", "math",
  "history", "literature", "economics", "law", "medicine", "sinh", "ly", "hoa",
  "toan", "vat", "van", "su", "dia",
]);

// Curated Vietnamese <-> English bilingual domain aliases for 3-level tag matching
const BILINGUAL_TAG_ALIASES = [
  ["biology", ["sinh hoc", "sinh", "tien hoa", "di truyen", "te bao", "loai", "quan the", "alen", "cltn", "evolution", "evolutionary", "speciation", "genetics"]],
  ["physics", ["vat ly", "vat li", "quang hoc", "nhiet hoc", "co hoc", "dien tu", "phan xa", "khuc xa", "dong luong", "luc tu", "thermodynamics", "optics", "mechanics"]],
  ["mathematics", ["toan", "toan hoc", "xac suat", "thong ke", "giai tich", "dai so", "phan phoi", "kiem dinh", "khoang tin cay", "probability", "statistics", "calculus", "algebra", "bayes", "mas291"]],
  ["chemistry", ["hoa hoc", "hoa", "huu co", "vo co", "este", "axit", "phan ung", "organic chemistry"]],
  ["information technology", ["cong nghe thong tin", "cntt", "lap trinh", "phan mem", "thuat toan", "cau truc du lieu", "co so du lieu", "kiem thu", "tri tue nhan tao", "kien truc may tinh", "web", "css", "react", "sql", "schema", "software", "programming", "algorithm", "algorithms", "database", "testing", "requirements", "srs", "use case", "hallucination", "llm", "computer architecture"]],
  ["software engineering", ["ky thuat phan mem", "dac ta", "yeu cau", "kiem thu", "use case", "srs", "test plan", "swt301", "swr302"]],
  ["programming", ["lap trinh", "ngon ngu c", "code c", "vong lap", "con tro", "mang", "ham", "reactjs", "javascript"]],
  ["algorithms", ["thuat toan", "do phuc tap", "big o", "big-o", "greedy", "sap xep", "tim kiem", "mad101"]],
  ["computer architecture", ["kien truc may tinh", "cpu", "cache", "pipeline", "memory", "bo nho", "stallings"]],
  ["economics", ["kinh te", "vi mo", "vi mo", "cung cau", "macroeconomics", "microeconomics"]],
  ["law", ["phap luat", "luat", "dieu khoan", "hop dong"]],
  ["medicine", ["y hoc", "duoc", "lam sang", "benh", "khang sinh"]],
  ["history", ["lich su", "su"]],
  ["literature", ["ngu van", "van hoc"]],
];

const COMPARATIVE_OR_ALL_PATTERN =
  /\b(compare|comparison|versus|vs\.?|contrast|differ(?:ence|ences)?\s+between|similarit(?:y|ies)\s+between|across\s+all|all\s+(?:selected\s+)?(?:files|documents|sources)|both\s+(?:files|documents)|every\s+(?:file|document))\b|so\s*s[aá]nh|đ[oố]i\s*chi[eế]u|kh[aá]c\s*nhau|gi[oố]ng\s*nhau|t[aấ]t\s*c[aả]\s*(?:c[aá]c\s*)?(?:file|t[aà]i\s*li[eệ]u|ngu[oồ]n)|to[aà]n\s*b[oộ]\s*(?:c[aá]c\s*)?(?:file|t[aà]i\s*li[eệ]u)|c[aả]\s*(?:hai|2|ba|3)\s*(?:file|t[aà]i\s*li[eệ]u)|t[oổ]ng\s*h[oợ]p\s*(?:t[aấ]t\s*c[aả]|c[aá]c)\s*(?:file|t[aà]i\s*li[eệ]u)/iu;

const FILE_REFERENCE_FRAME_PATTERN =
  /(?:trong|ở|từ|theo|của|về|ở\s+trong|dựa\s+(?:vào|trên)|in|from|about|inside|of)\s+(?:file|tệp|tài\s*liệu|nguồn|bài|sách|giáo\s*trình|document|doc|pdf|docx|txt)\s+/giu;

/**
 * Fold Vietnamese & Unicode accents to lowercase ASCII-equivalent for matching
 * while preserving original text elsewhere for generation and citations.
 */
function foldVietnamese(input) {
  return String(input || "")
    .normalize("NFD")
    .replace(/\p{M}+/gu, "")
    .replace(/[đĐ]/g, "d")
    .toLowerCase();
}

/**
 * Strip synthetic "[Tài liệu: ...]" or "[Source: ...]" header before lexical scoring
 * so repeated headers do not inflate body BM25 scores.
 */
function stripSyntheticChunkHeader(content) {
  return String(content || "")
    .replace(/^\[(?:Tài liệu|Source):[^\]]+\]\s*\n?/i, "")
    .trim();
}

/**
 * Tokenize folded text while preserving technical identifiers like BR-08, UC-01,
 * MAS291, public.documents, c++, etc.
 */
function tokenizeFolded(input, { keepStopwords = false } = {}) {
  const folded = foldVietnamese(input);
  const rawTokens = folded.match(/[a-z0-9]+(?:[._-][a-z0-9]+)*/g) || [];
  const tokens = [];

  for (const token of rawTokens) {
    if (token.length < 2 && !/^[0-9c]$/.test(token)) continue;
    if (!keepStopwords && STOPWORDS.has(token)) continue;
    tokens.push(token);

    // Also emit sub-parts of compound identifiers (e.g. "public.documents" -> "documents", "br-08" -> "br", "08")
    if (/[._-]/.test(token)) {
      const parts = token.split(/[._-]+/).filter((p) => p.length >= 2);
      for (const part of parts) {
        if (!keepStopwords && STOPWORDS.has(part)) continue;
        tokens.push(part);
      }
    }
  }

  return tokens;
}

function escapeRegExp(str) {
  return String(str || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function hasWholePhraseMatch(haystackFolded, phraseFolded) {
  if (!haystackFolded || !phraseFolded) return false;
  const escaped = escapeRegExp(phraseFolded).replace(/\s+/g, "[\\s_\\-.]+");
  const pattern = new RegExp(`(?:^|[^a-z0-9])${escaped}(?:$|[^a-z0-9])`, "i");
  return pattern.test(haystackFolded);
}

/**
 * Build normalized filename/basename/distinctive alias descriptors for every candidate document.
 */
function buildDocumentReferenceDescriptors(documents) {
  const descriptors = documents.map((doc) => {
    const rawTitle = String(doc.title || "").trim();
    const foldedFull = foldVietnamese(rawTitle).replace(/\s+/g, " ").trim();
    const strippedBase = rawTitle
      .replace(/(?:\.(?:pdf|docx|txt|md))+$/i, "")
      .trim();
    const foldedBase = foldVietnamese(strippedBase)
      .replace(/[_\-]+/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    const compactBase = foldedBase.replace(/[^a-z0-9]/g, "");

    const titleTokens = tokenizeFolded(strippedBase, { keepStopwords: false });
    const allTitleTokens = tokenizeFolded(strippedBase, { keepStopwords: true });

    // Distinctive tokens: alphanumeric codes (MAS291, SWT301, VOV134, MADChap3) or long specific words (>=5 chars)
    const candidateAliases = new Set();
    for (const tok of allTitleTokens) {
      if (GENERIC_SINGLE_MENTIONS.has(tok)) continue;
      const isAlphaNumCode = /[a-z]/.test(tok) && /[0-9]/.test(tok) && tok.length >= 4;
      const isDistinctiveWord = tok.length >= 6 && !STOPWORDS.has(tok);
      if (isAlphaNumCode || isDistinctiveWord) {
        candidateAliases.add(tok);
      }
    }

    return {
      doc,
      rawTitle,
      foldedFull,
      foldedBase,
      compactBase,
      titleTokens: [...new Set(titleTokens)],
      candidateAliases,
    };
  });

  // Compute frequency of each candidate alias across the candidate set so only unique aliases hard-lock
  const aliasDocFreq = new Map();
  for (const desc of descriptors) {
    for (const alias of desc.candidateAliases) {
      aliasDocFreq.set(alias, (aliasDocFreq.get(alias) || 0) + 1);
    }
  }

  for (const desc of descriptors) {
    desc.uniqueAliases = [...desc.candidateAliases].filter(
      (alias) => aliasDocFreq.get(alias) === 1,
    );
  }

  return descriptors;
}

/**
 * Detect explicit document/file mentions in the user's question (Mode A).
 * Returns locked documents (union of all unambiguously named files) and a cleaned
 * topical query with resolved filename spans removed.
 */
function extractExplicitDocumentMentions(question, candidateDocuments = []) {
  if (!Array.isArray(candidateDocuments) || candidateDocuments.length === 0) {
    return {
      lockedDocuments: [],
      matchedSpans: [],
      topicalQuestion: String(question || "").trim(),
    };
  }

  const rawQuestion = String(question || "").trim();
  const foldedQuestion = foldVietnamese(rawQuestion)
    .replace(/['"`“”]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const compactQuestion = foldedQuestion.replace(/[^a-z0-9]/g, "");
  const hasFileFrame = FILE_REFERENCE_FRAME_PATTERN.test(rawQuestion);
  FILE_REFERENCE_FRAME_PATTERN.lastIndex = 0;

  const descriptors = buildDocumentReferenceDescriptors(candidateDocuments);
  const lockedMap = new Map();
  const matchedSpans = [];

  for (const desc of descriptors) {
    // 1. Exact full filename match (e.g. "SummaryMAS291.pdf")
    if (desc.foldedFull.length >= 4 && hasWholePhraseMatch(foldedQuestion, desc.foldedFull)) {
      lockedMap.set(String(desc.doc.id), desc.doc);
      matchedSpans.push(desc.foldedFull);
      continue;
    }

    // 2. Full basename match (e.g. "SummaryMAS291", "Chapter II Probability", "LOAI")
    const baseTokenCount = desc.foldedBase.split(/\s+/).filter(Boolean).length;
    const isDistinctiveBase =
      desc.foldedBase.length >= 5 &&
      !GENERIC_SINGLE_MENTIONS.has(desc.foldedBase) &&
      (baseTokenCount >= 2 ||
        (/[a-z]/.test(desc.foldedBase) && /[0-9]/.test(desc.foldedBase)) ||
        hasFileFrame);

    if (isDistinctiveBase && hasWholePhraseMatch(foldedQuestion, desc.foldedBase)) {
      lockedMap.set(String(desc.doc.id), desc.doc);
      matchedSpans.push(desc.foldedBase);
      continue;
    }

    // 3. Compact alphanumeric basename match (e.g. "Summary MAS291" vs "SummaryMAS291")
    if (
      desc.compactBase.length >= 7 &&
      !GENERIC_SINGLE_MENTIONS.has(desc.compactBase) &&
      compactQuestion.includes(desc.compactBase)
    ) {
      lockedMap.set(String(desc.doc.id), desc.doc);
      matchedSpans.push(desc.foldedBase);
      continue;
    }

    // 4. Unique alphanumeric course/document identifier alias (e.g. "MAS291", "SWT301", "Stallings", "VOV134")
    const matchedUniqueAlias = desc.uniqueAliases.find((alias) => {
      const isCode = /[a-z]/.test(alias) && /[0-9]/.test(alias);
      if (isCode) {
        return hasWholePhraseMatch(foldedQuestion, alias);
      }
      // Non-code single-word alias (e.g. "stallings") locks when explicitly framed or >= 7 chars unique proper noun
      return (
        (hasFileFrame || alias.length >= 7) &&
        hasWholePhraseMatch(foldedQuestion, alias)
      );
    });

    if (matchedUniqueAlias) {
      lockedMap.set(String(desc.doc.id), desc.doc);
      matchedSpans.push(matchedUniqueAlias);
      continue;
    }

    // 5. High-coverage multi-token title match when user frames it as a file reference
    // e.g. "trong file hoc thuyet tien hoa" or "file giao trinh c"
    if (hasFileFrame && desc.titleTokens.length >= 2) {
      const qTokens = new Set(tokenizeFolded(foldedQuestion));
      const overlap = desc.titleTokens.filter((t) => qTokens.has(t));
      const coverage = overlap.length / desc.titleTokens.length;
      if (overlap.length >= 2 && coverage >= 0.6) {
        lockedMap.set(String(desc.doc.id), desc.doc);
        matchedSpans.push(...overlap);
      }
    }
  }

  // Strip matched filename spans from topical query so vector/BM25 searches on the topic itself
  let topicalQuestion = rawQuestion;
  if (matchedSpans.length > 0) {
    const sortedSpans = [...new Set(matchedSpans)].sort((a, b) => b.length - a.length);
    let foldedTopical = foldedQuestion;
    for (const span of sortedSpans) {
      const rx = new RegExp(
        `(?:^|[^a-z0-9])${escapeRegExp(span).replace(/\s+/g, "[\\s_\\-.]+")}(?=$|[^a-z0-9])`,
        "gi",
      );
      foldedTopical = foldedTopical.replace(rx, " ");
    }
    const remainingTokens = tokenizeFolded(foldedTopical, { keepStopwords: false });
    if (remainingTokens.length >= 2) {
      topicalQuestion = remainingTokens.join(" ");
    }
  }

  return {
    lockedDocuments: [...lockedMap.values()],
    matchedSpans: [...new Set(matchedSpans)],
    topicalQuestion,
  };
}

function detectComparativeOrAllIntent(question) {
  return COMPARATIVE_OR_ALL_PATTERN.test(String(question || ""));
}

/**
 * Compute BM25 lexical scores for an array of chunks [{ content, ... }] against query tokens.
 */
function scoreChunksWithBm25(queryTokens, chunks) {
  if (!Array.isArray(chunks) || chunks.length === 0 || queryTokens.length === 0) {
    return chunks.map((chunk) => ({ chunk, bm25: 0, lexicalScore: 0 }));
  }

  const uniqueQueryTokens = [...new Set(queryTokens)];
  const tokenizedDocs = chunks.map((chunk) => {
    const body = stripSyntheticChunkHeader(chunk.content);
    const tokens = tokenizeFolded(body, { keepStopwords: false });
    const tf = new Map();
    for (const t of tokens) {
      tf.set(t, (tf.get(t) || 0) + 1);
    }
    return { chunk, tf, len: Math.max(1, tokens.length) };
  });

  const N = tokenizedDocs.length;
  const avgLen =
    tokenizedDocs.reduce((sum, item) => sum + item.len, 0) / Math.max(1, N);

  const df = new Map();
  for (const qTok of uniqueQueryTokens) {
    let count = 0;
    for (const item of tokenizedDocs) {
      if (item.tf.has(qTok)) count += 1;
    }
    df.set(qTok, count);
  }

  const k1 = 1.2;
  const b = 0.75;

  return tokenizedDocs.map(({ chunk, tf, len }) => {
    let bm25 = 0;
    for (const qTok of uniqueQueryTokens) {
      const freq = tf.get(qTok) || 0;
      if (freq === 0) continue;
      const docFreq = df.get(qTok) || 0;
      const idf = Math.log(1 + (N - docFreq + 0.5) / (docFreq + 0.5));
      const num = freq * (k1 + 1);
      const den = freq + k1 * (1 - b + b * (len / Math.max(1, avgLen)));
      bm25 += idf * (num / den);
    }
    const lexicalScore = bm25 > 0 ? bm25 / (bm25 + 4) : 0;
    return { chunk, bm25, lexicalScore };
  });
}

/**
 * Compute IDF-weighted title token coverage score T in [0, 1].
 */
function computeTitleCoverageScore(topicalTokens, docTitle, titleIdfMap) {
  if (!topicalTokens.length || !docTitle) return 0;
  const stripped = String(docTitle).replace(/(?:\.(?:pdf|docx|txt|md))+$/i, "");
  const docTitleTokens = new Set(tokenizeFolded(stripped, { keepStopwords: false }));
  if (docTitleTokens.size === 0) return 0;

  let matchedWeight = 0;
  let totalWeight = 0;
  const uniqueQuery = [...new Set(topicalTokens)];

  for (const qTok of uniqueQuery) {
    const idf = titleIdfMap.get(qTok) ?? 1;
    totalWeight += idf;
    if (docTitleTokens.has(qTok)) {
      matchedWeight += idf;
    }
  }

  return totalWeight > 0 ? Math.min(1, matchedWeight / totalWeight) : 0;
}

/**
 * Compute hierarchical 3-level tag match score H in [0, 1] using folded phrases
 * and curated Vietnamese <-> English academic aliases.
 */
function computeHierarchyTagScore(topicalFolded, topicalTokens, tags) {
  if (!tags || typeof tags !== "object") return 0;
  const levels = [
    { name: tags.level3, weight: 1.0 },
    { name: tags.level2, weight: 0.7 },
    { name: tags.level1, weight: 0.35 },
  ];

  const qTokenSet = new Set(topicalTokens);
  let best = 0;

  for (const { name, weight } of levels) {
    const raw = String(name || "").trim();
    if (!raw || raw.toLowerCase() === "other") continue;

    const foldedTag = foldVietnamese(raw);
    if (hasWholePhraseMatch(topicalFolded, foldedTag)) {
      best = Math.max(best, weight);
      continue;
    }

    const tagTokens = [...new Set(tokenizeFolded(raw, { keepStopwords: false }))];
    if (tagTokens.length > 0) {
      const hits = tagTokens.filter((t) => qTokenSet.has(t)).length;
      if (hits > 0) {
        best = Math.max(best, weight * (hits / tagTokens.length));
      }
    }

    // Check curated bilingual aliases
    for (const [domainKey, aliases] of BILINGUAL_TAG_ALIASES) {
      if (foldedTag.includes(domainKey)) {
        const aliasMatched = aliases.some((alias) =>
          hasWholePhraseMatch(topicalFolded, alias),
        );
        if (aliasMatched) {
          best = Math.max(best, weight * 0.9);
        }
      }
    }
  }

  return Math.min(1, best);
}

/**
 * Score candidate documents on comparable scales and select the winning document subset
 * according to explicit locks, comparative intent, and relevance gaps.
 *
 * Formula: D = 0.25*T + 0.20*H + 0.35*V + 0.20*L
 * (Renormalized over {T, H, L} when vector similarities are unavailable.)
 */
function scoreAndRouteDocuments({
  question,
  topicalQuestion,
  candidateDocuments,
  tagsByDocId = new Map(),
  vectorHitsByDocId = new Map(),
  lexicalHitsByDocId = new Map(),
  lockedDocuments = [],
  contentMode = "SEARCH",
  isExplicitSelection = true,
}) {
  const docs = Array.isArray(candidateDocuments) ? candidateDocuments : [];
  if (docs.length === 0) {
    return {
      selectedDocuments: [],
      rankedDocuments: [],
      routingMode: "EMPTY",
      isComparative: false,
    };
  }

  const effectiveTopical = String(topicalQuestion || question || "").trim();
  const topicalFolded = foldVietnamese(effectiveTopical);
  const topicalTokens = tokenizeFolded(effectiveTopical, { keepStopwords: false });
  const isComparative = detectComparativeOrAllIntent(question);

  // Build title IDF across candidate documents
  const titleIdfMap = new Map();
  const docTitleTokenSets = docs.map((doc) => {
    const stripped = String(doc.title || "").replace(/(?:\.(?:pdf|docx|txt|md))+$/i, "");
    return new Set(tokenizeFolded(stripped, { keepStopwords: false }));
  });
  for (const tok of new Set(topicalTokens)) {
    let df = 0;
    for (const set of docTitleTokenSets) {
      if (set.has(tok)) df += 1;
    }
    titleIdfMap.set(tok, Math.log(1 + (docs.length + 1) / (df + 1)));
  }

  const rankedDocuments = docs.map((doc) => {
    const docKey = String(doc.id);
    const T = computeTitleCoverageScore(topicalTokens, doc.title, titleIdfMap);
    const H = computeHierarchyTagScore(
      topicalFolded,
      topicalTokens,
      tagsByDocId.get(docKey),
    );

    const vecHits = (vectorHitsByDocId.get(docKey) || [])
      .map((c) => Math.max(0, Math.min(1, Number(c.vectorSimilarity ?? c.similarity ?? 0))))
      .sort((a, b) => b - a)
      .slice(0, 3);
    const hasDocVectors = vecHits.length > 0;
    const V = hasDocVectors
      ? vecHits.reduce((s, v) => s + v, 0) / vecHits.length
      : 0;

    const lexHits = (lexicalHitsByDocId.get(docKey) || [])
      .map((c) => Math.max(0, Math.min(1, Number(c.lexicalScore ?? 0))))
      .sort((a, b) => b - a)
      .slice(0, 3);
    const L = lexHits.length > 0
      ? lexHits.reduce((s, v) => s + v, 0) / lexHits.length
      : 0;

    let score;
    if (hasDocVectors) {
      score = 0.25 * T + 0.20 * H + 0.35 * V + 0.20 * L;
    } else {
      // Renormalize weights when vectors are unavailable
      score = (0.25 * T + 0.20 * H + 0.20 * L) / 0.65;
    }

    return {
      document: doc,
      score,
      breakdown: { T, H, V, L, hasDocVectors },
    };
  });

  rankedDocuments.sort((a, b) => b.score - a.score);

  const lockedIds = new Set(lockedDocuments.map((d) => String(d.id)));

  // Mode A: Explicit File Lock-on (bypasses pruning)
  if (lockedIds.size > 0) {
    // Special case: "compare X with other selected files" -> retain all explicit selected files
    const mentionsOtherSelected =
      isComparative &&
      /\b(other|all\s+selected)\b|c[aá]c\s+file\s+(?:kh[aá]c|c[oò]n\s+l[aạ]i|đ[aã]\s+ch[oọ]n)/iu.test(
        String(question || ""),
      );

    if (mentionsOtherSelected && isExplicitSelection) {
      return {
        selectedDocuments: rankedDocuments.map((r) => r.document),
        rankedDocuments,
        routingMode: "COMPARATIVE_EXPLICIT",
        isComparative: true,
      };
    }

    const lockedRanked = rankedDocuments.filter((r) =>
      lockedIds.has(String(r.document.id)),
    );
    return {
      selectedDocuments: lockedRanked.map((r) => r.document),
      rankedDocuments,
      routingMode: "EXPLICIT_LOCK",
      isComparative,
    };
  }

  // Comparative / all-files intent
  if (isComparative) {
    if (isExplicitSelection) {
      return {
        selectedDocuments: rankedDocuments.map((r) => r.document),
        rankedDocuments,
        routingMode: "COMPARATIVE_EXPLICIT",
        isComparative: true,
      };
    }

    const d1 = rankedDocuments[0]?.score || 0;
    const threshold = Math.max(0.18, 0.5 * d1);
    const qualified = rankedDocuments
      .filter((r) => r.score >= threshold)
      .slice(0, 6);
    const chosen = qualified.length >= 2 ? qualified : rankedDocuments.slice(0, Math.min(2, rankedDocuments.length));
    return {
      selectedDocuments: chosen.map((r) => r.document),
      rankedDocuments,
      routingMode: "COMPARATIVE_AUTO",
      isComparative: true,
    };
  }

  // Whole-scope overview without explicit filename lock
  if (contentMode === "OVERVIEW") {
    const selected = isExplicitSelection
      ? rankedDocuments.map((r) => r.document)
      : rankedDocuments.slice(0, 6).map((r) => r.document);
    return {
      selectedDocuments: selected,
      rankedDocuments,
      routingMode: isExplicitSelection ? "OVERVIEW_EXPLICIT" : "OVERVIEW_AUTO",
      isComparative: false,
    };
  }

  // Focused Search routing & noise pruning
  if (rankedDocuments.length === 1) {
    return {
      selectedDocuments: [rankedDocuments[0].document],
      rankedDocuments,
      routingMode: "SINGLE_CANDIDATE",
      isComparative: false,
    };
  }

  const d1 = rankedDocuments[0].score;
  const d2 = rankedDocuments[1]?.score || 0;

  // Strong single-document winner: lock onto #1 and prune unrelated noise files
  if (d1 >= 0.5 && d1 - d2 >= 0.15) {
    return {
      selectedDocuments: [rankedDocuments[0].document],
      rankedDocuments,
      routingMode: "FOCUSED_SINGLE_WINNER",
      isComparative: false,
    };
  }

  // Keep up to 4 relevant documents above dynamic threshold
  const threshold = Math.max(0.2, 0.65 * d1);
  const qualified = rankedDocuments
    .filter((r) => r.score >= threshold)
    .slice(0, 4);

  if (qualified.length > 0) {
    return {
      selectedDocuments: qualified.map((r) => r.document),
      rankedDocuments,
      routingMode: "FOCUSED_TOP_K",
      isComparative: false,
    };
  }

  // Fallback when all scores are modest: retain top 2 (or all if explicit small selection)
  const fallbackCount = isExplicitSelection
    ? Math.min(rankedDocuments.length, 4)
    : Math.min(rankedDocuments.length, 2);
  return {
    selectedDocuments: rankedDocuments.slice(0, fallbackCount).map((r) => r.document),
    rankedDocuments,
    routingMode: "FOCUSED_FALLBACK",
    isComparative: false,
  };
}

module.exports = {
  foldVietnamese,
  stripSyntheticChunkHeader,
  tokenizeFolded,
  extractExplicitDocumentMentions,
  detectComparativeOrAllIntent,
  scoreChunksWithBm25,
  computeTitleCoverageScore,
  computeHierarchyTagScore,
  scoreAndRouteDocuments,
};
