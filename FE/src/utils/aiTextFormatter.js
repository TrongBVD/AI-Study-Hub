const SUPERSCRIPT_CHAR_MAP = {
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
  "=": "⁼",
  "(": "⁽",
  ")": "⁾",
  n: "ⁿ",
  i: "ⁱ",
};

const SUBSCRIPT_DIGIT_MAP = {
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
  "=": "₌",
  "(": "₍",
  ")": "₎",
};

const LATEX_SYMBOL_REPLACEMENTS = [
  [/\\varepsilon(?![A-Za-z])/g, "ε"],
  [/\\varphi(?![A-Za-z])/g, "φ"],
  [/\\vartheta(?![A-Za-z])/g, "θ"],
  [/\\alpha(?![A-Za-z])/g, "α"],
  [/\\beta(?![A-Za-z])/g, "β"],
  [/\\gamma(?![A-Za-z])/g, "γ"],
  [/\\Gamma(?![A-Za-z])/g, "Γ"],
  [/\\delta(?![A-Za-z])/g, "δ"],
  [/\\Delta(?![A-Za-z])/g, "Δ"],
  [/\\epsilon(?![A-Za-z])/g, "ε"],
  [/\\zeta(?![A-Za-z])/g, "ζ"],
  [/\\eta(?![A-Za-z])/g, "η"],
  [/\\theta(?![A-Za-z])/g, "θ"],
  [/\\Theta(?![A-Za-z])/g, "Θ"],
  [/\\iota(?![A-Za-z])/g, "ι"],
  [/\\kappa(?![A-Za-z])/g, "κ"],
  [/\\lambda(?![A-Za-z])/g, "λ"],
  [/\\Lambda(?![A-Za-z])/g, "Λ"],
  [/\\mu(?![A-Za-z])/g, "μ"],
  [/\\nu(?![A-Za-z])/g, "ν"],
  [/\\xi(?![A-Za-z])/g, "ξ"],
  [/\\Xi(?![A-Za-z])/g, "Ξ"],
  [/\\pi(?![A-Za-z])/g, "π"],
  [/\\Pi(?![A-Za-z])/g, "Π"],
  [/\\rho(?![A-Za-z])/g, "ρ"],
  [/\\sigma(?![A-Za-z])/g, "σ"],
  [/\\Sigma(?![A-Za-z])/g, "Σ"],
  [/\\tau(?![A-Za-z])/g, "τ"],
  [/\\upsilon(?![A-Za-z])/g, "υ"],
  [/\\phi(?![A-Za-z])/g, "φ"],
  [/\\Phi(?![A-Za-z])/g, "Φ"],
  [/\\chi(?![A-Za-z])/g, "χ"],
  [/\\psi(?![A-Za-z])/g, "ψ"],
  [/\\Psi(?![A-Za-z])/g, "Ψ"],
  [/\\omega(?![A-Za-z])/g, "ω"],
  [/\\Omega(?![A-Za-z])/g, "Ω"],
  [/\\(?:ge|geq)(?![A-Za-z])/g, "≥"],
  [/\\(?:le|leq)(?![A-Za-z])/g, "≤"],
  [/\\(?:ne|neq)(?![A-Za-z])/g, "≠"],
  [/\\approx(?![A-Za-z])/g, "≈"],
  [/\\equiv(?![A-Za-z])/g, "≡"],
  [/\\sim(?![A-Za-z])/g, "∼"],
  [/\\pm(?![A-Za-z])/g, "±"],
  [/\\mp(?![A-Za-z])/g, "∓"],
  [/\\times(?![A-Za-z])/g, "×"],
  [/\\cdot(?![A-Za-z])/g, "·"],
  [/\\div(?![A-Za-z])/g, "÷"],
  [/\\infty(?![A-Za-z])/g, "∞"],
  [/\\sum(?![A-Za-z])/g, "∑"],
  [/\\prod(?![A-Za-z])/g, "∏"],
  [/\\int(?![A-Za-z])/g, "∫"],
  [/\\partial(?![A-Za-z])/g, "∂"],
  [/\\nabla(?![A-Za-z])/g, "∇"],
  [/\\forall(?![A-Za-z])/g, "∀"],
  [/\\exists(?![A-Za-z])/g, "∃"],
  [/\\notin(?![A-Za-z])/g, "∉"],
  [/\\in(?![A-Za-z])/g, "∈"],
  [/\\subseteq(?![A-Za-z])/g, "⊆"],
  [/\\subset(?![A-Za-z])/g, "⊂"],
  [/\\supseteq(?![A-Za-z])/g, "⊇"],
  [/\\supset(?![A-Za-z])/g, "⊃"],
  [/\\cup(?![A-Za-z])/g, "∪"],
  [/\\cap(?![A-Za-z])/g, "∩"],
  [/\\Leftrightarrow(?![A-Za-z])/g, "⇔"],
  [/\\leftrightarrow(?![A-Za-z])/g, "↔"],
  [/\\Rightarrow(?![A-Za-z])/g, "⇒"],
  [/\\(?:rightarrow|to)(?![A-Za-z])/g, "→"],
  [/\\Leftarrow(?![A-Za-z])/g, "⇐"],
  [/\\leftarrow(?![A-Za-z])/g, "←"],
  [/\\propto(?![A-Za-z])/g, "∝"],
  [/\\perp(?![A-Za-z])/g, "⊥"],
  [/\\parallel(?![A-Za-z])/g, "∥"],
  [/\\angle(?![A-Za-z])/g, "∠"],
  [/\\circ(?![A-Za-z])/g, "°"],
  [
    /\\(?:sin|cos|tan|cot|sec|csc|arcsin|arccos|arctan|sinh|cosh|tanh|ln|log|exp|lim|min|max|sup|inf|det|dim|arg|deg|gcd|Pr)(?![A-Za-z])/g,
    (match) => match.slice(1),
  ],
  [/\\(?:left|right)(?![A-Za-z])/g, ""],
  [/\\(?:,|;|:|!|quad|qquad)(?![A-Za-z])/g, " "],
];

/**
 * Convert raw LaTeX math notation ($n$, \mu, \sigma^2, \bar{X}, \frac{a}{b}, etc.)
 * into clean, readable Unicode characters.
 */
export function cleanLatexMath(input) {
  let text = String(input || "")
    .replace(/[\uf0e0\uf0ae\uf0dc\uf0e8]/g, "→")
    .replace(/[\uf0b7\uf0a7\uf0fc\uf0d8\uf076\uf0a8]/g, "•")
    .replace(/[\uf000-\uf8ff]/g, " ");
  if (!text) return "";

  for (const [pattern, replacement] of LATEX_SYMBOL_REPLACEMENTS) {
    text = text.replace(pattern, replacement);
  }

  text = text.replace(
    /\\(?:text|mathrm|mathbf|mathit|mathsf|mathtt|mathcal|mathbb|operatorname)\{([^{}]*)\}/g,
    "$1",
  );

  text = text.replace(/_\{([0-9+-=()]+)\}/g, (_, digits) =>
    [...digits].map((ch) => SUBSCRIPT_DIGIT_MAP[ch] || ch).join(""),
  );
  text = text.replace(/_\{([^{}]+)\}/g, "_$1");
  text = text.replace(
    /([A-Za-zΑ-Ωα-ω0-9)\]])_([0-9])/g,
    (_, base, digit) => `${base}${SUBSCRIPT_DIGIT_MAP[digit] || `_${digit}`}`,
  );

  text = text.replace(/\^\{([0-9ni+-=()]+)\}/g, (_, chars) =>
    [...chars].map((ch) => SUPERSCRIPT_CHAR_MAP[ch] || ch).join(""),
  );
  text = text.replace(/\^\{([^{}]+)\}/g, "^($1)");
  text = text.replace(
    /([A-Za-zΑ-Ωα-ω0-9₀-₉)\]])\^([0-9ni])/g,
    (_, base, sup) => `${base}${SUPERSCRIPT_CHAR_MAP[sup] || `^${sup}`}`,
  );

  const applyCombiningAccent = (inner, combiningChar) => {
    const trimmed = String(inner || "").trim();
    if (!trimmed) return "";
    return `${trimmed[0]}${combiningChar}${trimmed.slice(1)}`;
  };
  text = text.replace(/\\(?:bar|overline)\{([^{}]+)\}/g, (_, inner) =>
    applyCombiningAccent(inner, "\u0304"),
  );
  text = text.replace(/\\(?:hat|widehat)\{([^{}]+)\}/g, (_, inner) =>
    applyCombiningAccent(inner, "\u0302"),
  );
  text = text.replace(/\\(?:tilde|widetilde)\{([^{}]+)\}/g, (_, inner) =>
    applyCombiningAccent(inner, "\u0303"),
  );
  text = text.replace(/\\vec\{([^{}]+)\}/g, (_, inner) =>
    applyCombiningAccent(inner, "\u20d7"),
  );

  for (let pass = 0; pass < 2; pass += 1) {
    text = text.replace(/\\frac\{([^{}]+)\}\{([^{}]+)\}/g, (_, num, den) => {
      const cleanNum = num.trim();
      const cleanDen = den.trim();
      const simpleToken = /^[^\s+\-*/=()[\]]+$/;
      const left = simpleToken.test(cleanNum) ? cleanNum : `(${cleanNum})`;
      const right = simpleToken.test(cleanDen) ? cleanDen : `(${cleanDen})`;
      return `${left}/${right}`;
    });
  }

  text = text.replace(/\\sqrt\{([^{}]+)\}/g, (_, inner) => {
    const cleanInner = inner.trim();
    return /^[A-Za-zΑ-Ωα-ω0-9₀-₉⁰-⁹]+$/.test(cleanInner)
      ? `√${cleanInner}`
      : `√(${cleanInner})`;
  });

  text = text.replace(/\$\$\s*([\s\S]*?)\s*\$\$/g, "$1");
  text = text.replace(/\\\[\s*([\s\S]*?)\s*\\\]/g, "$1");
  text = text.replace(/\\\(\s*([\s\S]*?)\s*\\\)/g, "$1");

  text = text.replace(/\$([^\n$]+?)\$/g, (fullMatch, inner) => {
    const trimmed = inner.trim();
    if (!trimmed) return fullMatch;
    if (/^\d+(?:[.,]\d+)?\s+[A-Za-zÀ-ỹ]/.test(trimmed)) {
      return fullMatch;
    }
    return trimmed;
  });

  return text;
}

/**
 * Clean AI message text for display and clipboard copy.
 */
export function formatAiMessageText(content) {
  const normalized = String(content || "")
    .replace(/\r\n?/g, "\n")
    .replace(/([^\n])\s+(#{1,6})\s+/g, "$1\n\n$2 ")
    .replace(/^\s*#{1,6}\s*/gm, "")
    .replace(/`([^`\n]+)`/g, "$1")
    .replace(/\*\*([^*\n]+)\*\*/g, "$1");

  return cleanLatexMath(normalized)
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * Split an AI message into its main answer body and structured verbatim evidence items.
 */
export function parseAiMessageAndEvidence(content) {
  const formatted = formatAiMessageText(content);
  if (!formatted) {
    return { bodyText: "", evidenceHeader: "", evidenceItems: [] };
  }

  const evidenceRegex =
    /\n*(?:---\n+)?(📖\s*(?:Chứng cứ trích dẫn từ tài liệu|Verbatim Evidence from Document)\s*:?)\n+([\s\S]+)$/i;
  const match = formatted.match(evidenceRegex);
  if (!match) {
    return { bodyText: formatted, evidenceHeader: "", evidenceItems: [] };
  }

  const bodyText = formatted.slice(0, match.index).trim();
  const evidenceHeader = match[1].trim();
  const rawEvidenceBlock = match[2].trim();

  const itemBlocks = rawEvidenceBlock
    .split(/\n+(?=•\s*\[)/)
    .map((b) => b.trim())
    .filter(Boolean);

  const evidenceItems = itemBlocks
    .map((block) => {
      const headerMatch = block.match(/^•\s*\[([^\]]+)\]\s*\n+([\s\S]+)$/);
      if (headerMatch) {
        const sourceLabel = headerMatch[1].trim();
        const excerpt = headerMatch[2]
          .trim()
          .replace(/^["“”]+|["“”]+$/g, "")
          .trim();
        return { sourceLabel, excerpt };
      }
      return {
        sourceLabel: "",
        excerpt: block.replace(/^["“”]+|["“”]+$/g, "").trim(),
      };
    })
    .filter((item) => item.excerpt.length > 0);

  return {
    bodyText,
    evidenceHeader,
    evidenceItems,
  };
}
