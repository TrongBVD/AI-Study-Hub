const {
  foldVietnamese,
  extractExplicitDocumentMentions,
  detectComparativeOrAllIntent,
  scoreChunksWithBm25,
  computeHierarchyTagScore,
  scoreAndRouteDocuments,
} = require("../../src/utils/chatFileSelection");

describe("AI Chatbot File-Selection & Multi-Doc Scoring Algorithm", () => {
  const sampleDocs = [
    { id: "doc-mas", title: "SummaryMAS291.pdf" },
    { id: "doc-prob", title: "Chapter II. Probability.pdf" },
    { id: "doc-bio26", title: "HỌC THUYẾT TIẾN HÓA TỔNG HỢP HIỆN ĐẠI.docx" },
    { id: "doc-bio-pdf", title: "Phần VI - Bài 24,25,26 - SH 12 - PTB Thúy.pdf" },
    { id: "doc-c", title: "Giao_Trinh_C_Can_Ban.pdf" },
    { id: "doc-stallings", title: "1-Computer Organization and Architecture 9ed(william stallings).pdf" },
    { id: "doc-cv", title: "CV_Bui_Vo_Duc_Trong_Software_Engineering.pdf.pdf" },
  ];

  test("folds Vietnamese diacritics and đ/Đ cleanly", () => {
    expect(foldVietnamese("Định luật Phản xạ Toàn phần")).toBe(
      "dinh luat phan xa toan phan",
    );
  });

  test("locks explicit single file by distinctive code alias (MAS291) and strips span from topical query", () => {
    const res = extractExplicitDocumentMentions(
      "Trong file SummaryMAS291 công thức khoảng tin cậy cho tỷ lệ là gì?",
      sampleDocs,
    );

    expect(res.lockedDocuments.map((d) => d.id)).toEqual(["doc-mas"]);
    expect(res.topicalQuestion).toContain("khoang tin cay");
    expect(res.topicalQuestion).not.toContain("summarymas291");
  });

  test("locks union of multiple named files for comparative query", () => {
    const res = extractExplicitDocumentMentions(
      "So sánh file SummaryMAS291 và sách Stallings về nội dung chính",
      sampleDocs,
    );

    expect(new Set(res.lockedDocuments.map((d) => d.id))).toEqual(
      new Set(["doc-mas", "doc-stallings"]),
    );
    expect(detectComparativeOrAllIntent("So sánh file SummaryMAS291 và sách Stallings")).toBe(
      true,
    );
  });

  test("computes bilingual Vietnamese -> English 3-level tag hierarchy score", () => {
    const bioScore = computeHierarchyTagScore(
      foldVietnamese("Tiến hóa nhỏ và chọn lọc tự nhiên trong sinh học"),
      ["tien", "hoa", "nho", "chon", "loc", "tu", "nhien", "sinh", "hoc"],
      {
        level1: "Biology",
        level2: "Evolutionary Biology",
        level3: "Modern Synthesis Theory",
      },
    );
    const unrelatedScore = computeHierarchyTagScore(
      foldVietnamese("Tiến hóa nhỏ và chọn lọc tự nhiên trong sinh học"),
      ["tien", "hoa", "nho", "chon", "loc", "tu", "nhien", "sinh", "hoc"],
      {
        level1: "Information Technology",
        level2: "Programming Languages",
        level3: "C Programming",
      },
    );

    expect(bioScore).toBeGreaterThan(0.5);
    expect(unrelatedScore).toBe(0);
  });

  test("scores chunk bodies with BM25 while preserving identifiers like BR-08 and ignoring synthetic header", () => {
    const chunks = [
      {
        chunk_index: 0,
        content:
          "[Tài liệu: SRS | Mục: Business Rules]\nBR-08 Users cannot change document hashtags after AI moderation.",
      },
      {
        chunk_index: 1,
        content:
          "[Tài liệu: SRS | Mục: Overview]\nGeneral introduction about the learning management platform.",
      },
    ];

    const scored = scoreChunksWithBm25(["br-08", "hashtags"], chunks);
    expect(scored[0].lexicalScore).toBeGreaterThan(scored[1].lexicalScore);
    expect(scored[0].lexicalScore).toBeGreaterThan(0.2);
  });

  test("prunes unrelated noise documents when one document clearly wins focused search", () => {
    const candidates = [sampleDocs[0], sampleDocs[2], sampleDocs[4]];
    const tagsByDocId = new Map([
      ["doc-mas", { level1: "Mathematics", level2: "Statistics", level3: "Confidence Intervals" }],
      ["doc-bio26", { level1: "Biology", level2: "Evolutionary Biology", level3: "Modern Synthesis" }],
      ["doc-c", { level1: "Information Technology", level2: "Programming", level3: "C Programming" }],
    ]);
    const vectorHitsByDocId = new Map([
      ["doc-mas", [{ similarity: 0.91 }, { similarity: 0.87 }]],
      ["doc-bio26", [{ similarity: 0.25 }]],
      ["doc-c", [{ similarity: 0.22 }]],
    ]);
    const lexicalHitsByDocId = new Map([
      ["doc-mas", [{ lexicalScore: 0.82 }]],
      ["doc-bio26", [{ lexicalScore: 0 }]],
      ["doc-c", [{ lexicalScore: 0 }]],
    ]);

    const routed = scoreAndRouteDocuments({
      question: "Công thức khoảng tin cậy xác suất thống kê là gì?",
      topicalQuestion: "Công thức khoảng tin cậy xác suất thống kê là gì?",
      candidateDocuments: candidates,
      tagsByDocId,
      vectorHitsByDocId,
      lexicalHitsByDocId,
      lockedDocuments: [],
      contentMode: "SEARCH",
      isExplicitSelection: true,
    });

    expect(routed.routingMode).toBe("FOCUSED_SINGLE_WINNER");
    expect(routed.selectedDocuments.map((d) => d.id)).toEqual(["doc-mas"]);
  });

  test("retains all explicitly selected files on comparative queries", () => {
    const candidates = [sampleDocs[2], sampleDocs[3]];
    const routed = scoreAndRouteDocuments({
      question: "So sánh nội dung tiến hóa giữa hai tài liệu đã chọn",
      topicalQuestion: "tiến hóa",
      candidateDocuments: candidates,
      lockedDocuments: [],
      contentMode: "SEARCH",
      isExplicitSelection: true,
    });

    expect(routed.routingMode).toBe("COMPARATIVE_EXPLICIT");
    expect(routed.selectedDocuments.map((d) => d.id)).toEqual([
      "doc-bio26",
      "doc-bio-pdf",
    ]);
  });
});
