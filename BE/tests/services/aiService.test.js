const axios = require("axios");
const {
  removeChunkReferences,
  cleanLatexMath,
  extractGroundedEvidence,
  formatAnswerWithEvidence,
  generateText,
  createEmbedding,
  createBatchEmbeddings,
  generateFlashcardsFromChunks,
  analyzeDocumentForUpload,
} = require("../../src/services/aiService");
const {
  splitTextIntoChunks,
  cleanExtractedText,
  recoverTruncatedMathGlyphs,
  normalizePuaAndLegacyGlyphs,
  stripRepeatingPageFurniture,
} = require("../../src/services/textExtractService");

describe("AI answer formatting", () => {
  test("removes generated chunk support statements", () => {
    const answer = [
      "Based on the provided document, the key point is:",
      "",
      "The module contains only local utility logic.",
      "",
      "This answer is supported by **Chunk 1**.",
    ].join("\n");

    expect(removeChunkReferences(answer)).toBe(
      "Based on the provided document, the key point is:\n\nThe module contains only local utility logic.",
    );
  });

  test("removes inline chunk source labels", () => {
    expect(removeChunkReferences("The result is 42. [Chunk 2]")).toBe(
      "The result is 42.",
    );
  });

  test("removes Markdown asterisks from AI answers", () => {
    expect(
      removeChunkReferences("***authHelpers.js` contains **local utility logic.**"),
    ).toBe("authHelpers.js` contains local utility logic.");
  });

  test("converts raw LaTeX math symbols ($n$, \\mu, \\sigma^2, \\bar{X}, \\frac) into clean Unicode", () => {
    const raw =
      "Sample of size $n$ from population $N$ with mean ($\\mu$), variance ($\\sigma^2$), sample mean ($\\bar{X}$), slope ($\\hat{\\beta_1}$), and $\\sin(i_{gh}) = \\frac{n_2}{n_1}$ when $i \\ge i_{gh}$.";
    const cleaned = cleanLatexMath(raw);

    expect(cleaned).not.toContain("$");
    expect(cleaned).toContain("size n from population N");
    expect(cleaned).toContain("(μ)");
    expect(cleaned).toContain("(σ²)");
    expect(cleaned).toContain("(X̄)");
    expect(cleaned).toContain("(β̂₁)");
    expect(cleaned).toContain("sin(i_gh) = n₂/n₁");
    expect(cleaned).toContain("i ≥ i_gh");
  });

  test("extracts complete verbatim paragraph evidence from document chunks and appends to answer", () => {
    const chunkContent = [
      "[Tài liệu: OnTapQuangHocVatLy12 | Lĩnh vực: Physics > Optics | Mục: 2. Hiện tượng phản xạ toàn phần]",
      "1. Định luật khúc xạ ánh sáng:",
      "- Tỉ số giữa sin góc tới và sin góc khúc xạ là hằng số: n1 * sin(i) = n2 * sin(r).",
      "",
      "2. Hiện tượng phản xạ toàn phần:",
      "- Điều kiện cần và đủ để xảy ra phản xạ toàn phần: ánh sáng truyền từ môi trường chiết suất lớn sang môi trường chiết suất nhỏ hơn (n1 > n2) và góc tới i >= igh.",
      "- Ứng dụng thực tế: Cáp quang truyền dẫn internet, sợi nội soi y học.",
    ].join("\n");

    const chunks = [
      {
        document_id: "doc-optics-1",
        document_title: "OnTapQuangHocVatLy12.txt",
        chunk_index: 0,
        similarity: 0.92,
        content: chunkContent,
      },
    ];

    const question =
      "Hiện tượng phản xạ toàn phần là gì và điều kiện để xảy ra là gì?";
    const answer =
      "Phản xạ toàn phần xảy ra khi ánh sáng truyền từ môi trường chiết suất lớn sang nhỏ hơn và góc tới lớn hơn hoặc bằng góc giới hạn.";

    const evidence = extractGroundedEvidence(question, answer, chunks);
    expect(evidence.length).toBeGreaterThanOrEqual(1);
    expect(evidence[0].documentTitle).toBe("OnTapQuangHocVatLy12.txt");
    expect(evidence[0].excerpt).toContain("2. Hiện tượng phản xạ toàn phần:");
    expect(evidence[0].excerpt).toContain("Cáp quang truyền dẫn internet");

    const formatted = formatAnswerWithEvidence(answer, evidence, question);
    expect(formatted).toContain("📖 Chứng cứ trích dẫn từ tài liệu:");
    expect(formatted).toContain("OnTapQuangHocVatLy12.txt");
    expect(formatted).toContain("2. Hiện tượng phản xạ toàn phần:");
  });
});

describe("Multi-domain Structure-Aware & Contextual Chunking", () => {
  test("preserves paragraph breaks and rejoins hyphenated PDF line wraps", () => {
    const raw = "Inter-\nnational trade\r\n\r\n\r\nSecond   paragraph\u0000.";
    expect(cleanExtractedText(raw)).toBe("International trade\n\nSecond paragraph.");
  });

  test("tracks multi-domain headings (Chapter, Article, Section) and injects context header", () => {
    const legalAndMedicalDoc = [
      "Chương 1: Quy định chung về Dược lâm sàng",
      "",
      "Điều 1. Phạm vi điều chỉnh",
      "Tài liệu này hướng dẫn phác đồ sử dụng kháng sinh nhóm Beta-lactam trong điều trị nhiễm khuẩn bệnh viện.",
      "",
      "Điều 2. Liều lượng khuyến cáo",
      "Liều chuẩn cho người lớn là 500mg mỗi 8 giờ, hiệu chỉnh theo độ lọc cầu thận eGFR.",
    ].join("\n");

    const chunks = splitTextIntoChunks(legalAndMedicalDoc, {
      chunkSize: 260,
      overlap: 40,
      documentTitle: "PhacDoDuocLamSang.pdf",
      hierarchicalTags: {
        level1: "Medicine",
        level2: "Clinical Pharmacology",
        level3: "Antibiotics",
      },
    });

    expect(chunks.length).toBeGreaterThanOrEqual(2);
    expect(chunks[0]).toContain("Tài liệu: PhacDoDuocLamSang");
    expect(chunks[0]).toContain("Lĩnh vực: Medicine > Clinical Pharmacology > Antibiotics");
    expect(chunks[0]).toContain("Mục: Chương 1: Quy định chung về Dược lâm sàng");
  });

  test("splits long text on sentence boundaries without cutting words in half", () => {
    const sentence1 = "Định luật bảo toàn động lượng phát biểu rằng tổng động lượng của một hệ kín luôn không đổi.";
    const sentence2 = "Công thức tính động lượng là tích của khối lượng và vận tốc của vật thể trong không gian.";
    const sentence3 = "Ứng dụng quan trọng của định luật này bao gồm bài toán va chạm đàn hồi và chuyển động phản lực.";
    const text = `${sentence1} ${sentence2} ${sentence3}`;

    const chunks = splitTextIntoChunks(text, 200, 50);

    expect(chunks.length).toBeGreaterThanOrEqual(2);
    // Ensure chunks end cleanly with sentence punctuation instead of mid-word slices
    expect(chunks[0].trim()).toMatch(/\.$/);
    expect(chunks[1].trim()).toMatch(/\.$/);
  });

  test("recovers pdf.js 16-bit truncated astral math glyphs without touching genuine Korean text", () => {
    const damagedMath = "P(A ⋂ B) = 푃(퐴 ⋂ 퐵) and 휎² = V(x), 푐푒푖푙(퐿)";
    expect(cleanExtractedText(damagedMath)).toBe("P(A ⋂ B) = P(A ⋂ B) and σ² = V(x), ceil(L)");

    const genuineKorean = "안녕하세요. 확률과 통계 수업 자료입니다. 푃";
    expect(cleanExtractedText(genuineKorean)).toBe(genuineKorean);
    expect(recoverTruncatedMathGlyphs("푃", false)).toBe("푃");
  });

  test("repairs Adobe Symbol PUA glyphs and VNI CHƢƠNG without dropping contact text", () => {
    const raw = "CHƢƠNG I\nLực từ F = BIl sin\uf061 \uf0e0 \uf06c\n\uf095 0918262416";
    const cleaned = normalizePuaAndLegacyGlyphs(raw);
    expect(cleaned).toContain("CHƯƠNG I");
    expect(cleaned).toContain("sinα");
    expect(cleaned).toContain("→");
    expect(cleaned).toContain("λ");
    expect(cleaned).toContain("0918262416");
  });

  test("strips repeating page margin headers/footers across >= 3 pages while preserving body", () => {
    const pages = [
      "CHAPTER II. Probability\nBody page 1\nPham Thi Kim Thuy - 07/2021-Chapter II: Probability1",
      "CHAPTER II. Probability\nBody page 2\nPham Thi Kim Thuy - 07/2021-Chapter II: Probability2",
      "CHAPTER II. Probability\nBody page 3\nPham Thi Kim Thuy - 07/2021-Chapter II: Probability3",
    ];
    const stripped = stripRepeatingPageFurniture(pages);
    expect(stripped[0]).toContain("CHAPTER II. Probability"); // Page 1 title preserved
    expect(stripped[1]).not.toContain("Pham Thi Kim Thuy");
    expect(stripped[2]).not.toContain("Pham Thi Kim Thuy");
    expect(stripped[2]).toContain("Body page 3");
  });

  test("merges tiny trailing orphan chunk and keeps SQL CREATE TABLE statements intact", () => {
    const licenseLike = `${"Permission is hereby granted free of charge. ".repeat(24)}DEALINGS IN THE SOFTWARE.`;
    const licenseChunks = splitTextIntoChunks(licenseLike, {
      documentTitle: "LICENSE-MIT.txt",
    });
    expect(licenseChunks.length).toBe(1);
    expect(licenseChunks[0]).toContain("DEALINGS IN THE SOFTWARE.");

    const sqlText = [
      "CREATE TABLE public.profiles (",
      "  id uuid NOT NULL,",
      "  username text NOT NULL",
      ");",
      "CREATE TABLE public.documents (",
      "  id uuid NOT NULL,",
      "  title text NOT NULL",
      ");",
    ].join("\n");
    const sqlChunks = splitTextIntoChunks(sqlText, {
      documentTitle: "schema.txt",
    });
    expect(sqlChunks[0]).toContain("Mục: Table public.profiles");
    expect(sqlChunks[0]).toContain("CREATE TABLE public.profiles");
  });

  test("adaptively scales chunk size so a 1.7M-char textbook fits 100% within 500 chunks under 7000 chars", () => {
    const para =
      "Computer organization and architecture explores processor pipelining, cache hierarchy, and memory bus bandwidth in modern hardware systems. ";
    const bigBook = `${para.repeat(12000)}\n\nFINAL_CHAPTER_MARKER_EOF.`;
    const chunks = splitTextIntoChunks(bigBook, {
      documentTitle: "1-Computer Organization and Architecture 9ed(william stallings).pdf",
      hierarchicalTags: {
        level1: "Information Technology",
        level2: "Computer Architecture",
        level3: "Memory Systems",
      },
    });

    expect(chunks.length).toBeGreaterThan(200);
    expect(chunks.length).toBeLessThanOrEqual(500);
    expect(chunks[chunks.length - 1]).toContain("FINAL_CHAPTER_MARKER_EOF.");
    expect(Math.max(...chunks.map((c) => c.length))).toBeLessThanOrEqual(6950);
  });
});

describe("FreeModel (OpenAI-compatible) provider routing", () => {
  const ORIGINAL_ENV = { ...process.env };
  let postSpy;
  let warnSpy;

  beforeEach(() => {
    process.env = {
      ...ORIGINAL_ENV,
      AI_TEXT_PROVIDER: "freemodel",
      FREEMODEL_API_KEY: "fm_live_test_key",
      FREEMODEL_BASE_URL: "https://freemodel.in/v1",
      FREEMODEL_TEXT_MODEL: "gpt-6-luna",
      FREEMODEL_ANALYSIS_MODEL: "gpt-6-luna",
      FREEMODEL_TEXT_FALLBACK_MODELS: "claude-haiku-5.5,deepseek-v4.1-flash-1017",
    };
    delete process.env.GEMINI_API_KEY;
    postSpy = jest.spyOn(axios, "post");
    warnSpy = jest.spyOn(console, "warn").mockImplementation(() => {});
  });

  afterEach(() => {
    process.env = { ...ORIGINAL_ENV };
    jest.restoreAllMocks();
  });

  test("calls FreeModel /chat/completions with gpt-6-luna and json_object mode for object JSON", async () => {
    postSpy.mockResolvedValueOnce({
      data: {
        choices: [{ message: { content: '{"intent":"CONTENT"}' } }],
      },
    });

    const output = await generateText("Classify this", { json: true });

    expect(output).toBe('{"intent":"CONTENT"}');
    expect(postSpy).toHaveBeenCalledWith(
      "https://freemodel.in/v1/chat/completions",
      expect.objectContaining({
        model: "gpt-6-luna",
        response_format: { type: "json_object" },
        messages: [{ role: "user", content: "Classify this" }],
      }),
      expect.objectContaining({
        headers: expect.objectContaining({
          Authorization: "Bearer fm_live_test_key",
        }),
      }),
    );
  });

  test("omits json_object response_format for JSON array flashcard output and parses cards", async () => {
    postSpy.mockResolvedValueOnce({
      data: {
        choices: [
          {
            message: {
              content: JSON.stringify([
                { question: "Q1", answer: "A1" },
                { question: "Q2", answer: "A2" },
              ]),
            },
          },
        ],
      },
    });

    const cards = await generateFlashcardsFromChunks([
      { content: "Newton's second law states F = ma." },
    ]);

    expect(cards).toEqual([
      { question: "Q1", answer: "A1" },
      { question: "Q2", answer: "A2" },
    ]);
    const payload = postSpy.mock.calls[0][1];
    expect(payload.model).toBe("gpt-6-luna");
    expect(payload.response_format).toBeUndefined();
  });

  test("routes analyzeDocumentForUpload through FREEMODEL_ANALYSIS_MODEL", async () => {
    process.env.FREEMODEL_ANALYSIS_MODEL = "gpt-6-luna";
    postSpy.mockResolvedValueOnce({
      data: {
        choices: [
          {
            message: {
              content: JSON.stringify({
                tagValidations: [
                  {
                    tag: "#Physics",
                    isValid: true,
                    recommendedReplacement: "#Physics",
                    reason: "",
                  },
                ],
                aiRecommendedTags: ["#Physics", "#Mechanics", "#Momentum"],
                hierarchicalTags: {
                  level1: "Physics",
                  level2: "Mechanics",
                  level3: "Conservation of Momentum",
                },
                sensitivity: {
                  classification: "NONE",
                  word: null,
                  suspicious_text: null,
                },
              }),
            },
          },
        ],
      },
    });

    const result = await analyzeDocumentForUpload(
      "Unique momentum sample text for unit test " + Date.now(),
      "momentum_unit_test.pdf",
      ["#Physics"],
      { throwOnError: true },
    );

    expect(postSpy).toHaveBeenCalledWith(
      "https://freemodel.in/v1/chat/completions",
      expect.objectContaining({
        model: "gpt-6-luna",
        response_format: { type: "json_object" },
      }),
      expect.any(Object),
    );
    expect(result.isValid).toBe(true);
    expect(result.hierarchicalTags).toEqual({
      level1: "Physics",
      level2: "Mechanics",
      level3: "Conservation of Momentum",
    });
  });

  test("falls back to FREEMODEL_TEXT_FALLBACK_MODELS when primary model returns 503", async () => {
    postSpy
      .mockRejectedValueOnce({
        response: { status: 503, data: { error: { message: "Overloaded" } } },
      })
      .mockResolvedValueOnce({
        data: {
          choices: [{ message: { content: "Fallback reply" } }],
        },
      });

    const output = await generateText("Hello");

    expect(output).toBe("Fallback reply");
    expect(postSpy).toHaveBeenCalledTimes(2);
    expect(postSpy.mock.calls[0][1].model).toBe("gpt-6-luna");
    expect(postSpy.mock.calls[1][1].model).toBe("claude-haiku-5.5");
    expect(warnSpy).toHaveBeenCalled();
  });

  test("stops retrying FreeModel models immediately on HTTP 402 key cap error", async () => {
    postSpy.mockRejectedValueOnce({
      response: {
        status: 402,
        data: { error: { message: "API key token cap exceeded" } },
      },
    });

    await expect(generateText("Hello")).rejects.toMatchObject({
      status: 402,
      statusCode: 402,
      provider: "freemodel",
    });
    expect(postSpy).toHaveBeenCalledTimes(1);
  });
});

describe("OpenRouter embedding provider routing", () => {
  const ORIGINAL_ENV = { ...process.env };
  let postSpy;

  beforeEach(() => {
    process.env = {
      ...ORIGINAL_ENV,
      AI_EMBEDDING_PROVIDER: "openrouter",
      OPENROUTER_API_KEY: "sk-or-v1-test-key",
      OPENROUTER_BASE_URL: "https://openrouter.ai/api/v1",
      OPENROUTER_EMBEDDING_MODEL: "google/gemini-embedding-2",
    };
    delete process.env.GEMINI_API_KEY;
    postSpy = jest.spyOn(axios, "post");
  });

  afterEach(() => {
    process.env = { ...ORIGINAL_ENV };
    jest.restoreAllMocks();
  });

  test("creates single 768-dim query embedding via OpenRouter /embeddings", async () => {
    const fakeVec = Array(768).fill(0.05);
    postSpy.mockResolvedValueOnce({
      data: {
        data: [{ index: 0, embedding: fakeVec }],
      },
    });

    const result = await createEmbedding("unique openrouter query " + Date.now(), "query");

    expect(result).toHaveLength(768);
    expect(postSpy).toHaveBeenCalledWith(
      "https://openrouter.ai/api/v1/embeddings",
      expect.objectContaining({
        model: "google/gemini-embedding-2",
        dimensions: 768,
        input: [expect.stringContaining("Represent this question")],
      }),
      expect.objectContaining({
        headers: expect.objectContaining({
          Authorization: "Bearer sk-or-v1-test-key",
        }),
      }),
    );
  });

  test("creates native batch 768-dim document embeddings via OpenRouter sorted by index", async () => {
    const vec0 = Array(768).fill(0.1);
    const vec1 = Array(768).fill(0.2);
    postSpy.mockResolvedValueOnce({
      data: {
        // Deliberately reversed index order to verify index sorting
        data: [
          { index: 1, embedding: vec1 },
          { index: 0, embedding: vec0 },
        ],
      },
    });

    const results = await createBatchEmbeddings(["chunk A", "chunk B"], "document");

    expect(results).toHaveLength(2);
    expect(results[0][0]).toBe(0.1);
    expect(results[1][0]).toBe(0.2);
    expect(postSpy).toHaveBeenCalledTimes(1);
  });
});
