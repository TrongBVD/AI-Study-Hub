const crypto = require("crypto");
const path = require("path");
require("dotenv").config({ path: path.join(__dirname, "..", ".env") });

const supabase = require("../src/config/supabase");
const {
  extractTextFromFile,
  splitTextIntoChunks,
} = require("../src/services/textExtractService");
const {
  createBatchEmbeddings,
  toVectorLiteral,
} = require("../src/services/aiService");
const { getTagsForDocument } = require("../src/services/tagService");

const execute = process.argv.includes("--execute");
const onlyMissingEmbeddings = process.argv.includes("--only-missing-embeddings");
const limitArg = process.argv.find((arg) => arg.startsWith("--limit="));
const limit = limitArg ? Math.max(1, Number(limitArg.split("=")[1]) || 100) : 1000;
const bucketDefault = process.env.SUPABASE_DOCUMENT_BUCKET || "documents";

const INSERT_BATCH_SIZE = 100;

function inferMimeType(title) {
  const lower = String(title || "").toLowerCase();
  if (lower.endsWith(".pdf")) return "application/pdf";
  if (lower.endsWith(".docx")) {
    return "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
  }
  return "text/plain";
}

async function downloadDocumentFile(doc) {
  const bucket =
    String(doc.status || "").toUpperCase() === "FLAGGED"
      ? "document_waiting_admin"
      : bucketDefault;

  const { data, error } = await supabase.storage
    .from(bucket)
    .download(doc.file_url);
  if (error || !data) {
    throw new Error(error?.message || `Failed to download ${doc.file_url}`);
  }

  const arrayBuffer = await data.arrayBuffer();
  return {
    originalname: doc.title,
    mimetype: inferMimeType(doc.title),
    size: Number(doc.file_size_bytes) || arrayBuffer.byteLength,
    buffer: Buffer.from(arrayBuffer),
  };
}

function sha256(str) {
  return crypto.createHash("sha256").update(String(str || "")).digest("hex");
}

async function embedChunksWithCache(chunks, embeddingCache) {
  const results = new Array(chunks.length).fill(null);
  const missingIndexes = [];
  const missingTexts = [];
  const missingHashes = [];

  for (let i = 0; i < chunks.length; i += 1) {
    const hash = sha256(chunks[i]);
    if (embeddingCache.has(hash)) {
      results[i] = embeddingCache.get(hash);
    } else {
      missingIndexes.push(i);
      missingTexts.push(chunks[i]);
      missingHashes.push(hash);
    }
  }

  if (missingTexts.length > 0) {
    const freshEmbeddings = await createBatchEmbeddings(missingTexts, "document");
    for (let j = 0; j < missingIndexes.length; j += 1) {
      const vec = freshEmbeddings[j];
      if (Array.isArray(vec) && vec.length > 0) {
        results[missingIndexes[j]] = vec;
        embeddingCache.set(missingHashes[j], vec);
      }
    }
  }

  return results;
}

async function replaceDocumentChunks(documentId, chunkRows) {
  const { error: deleteErr } = await supabase
    .from("document_chunks")
    .delete()
    .eq("document_id", documentId);
  if (deleteErr) throw deleteErr;

  for (let i = 0; i < chunkRows.length; i += INSERT_BATCH_SIZE) {
    const batch = chunkRows.slice(i, i + INSERT_BATCH_SIZE);
    const { error: insertErr } = await supabase
      .from("document_chunks")
      .insert(batch);
    if (insertErr) throw insertErr;
  }
}

async function run() {
  const { data: docs, error: docsErr } = await supabase
    .from("documents")
    .select("id, title, status, file_url, file_size_bytes, created_at")
    .is("deleted_at", null)
    .in("status", ["APPROVED", "FLAGGED"])
    .order("created_at", { ascending: false })
    .limit(limit);

  if (docsErr) throw docsErr;

  const activeDocs = docs || [];
  console.log(
    `[${execute ? "EXECUTE" : "DRY-RUN"}] Found ${activeDocs.length} active document(s) to re-chunk.`,
  );

  // Cache extracted text by file_size_bytes + title + storage hash if identical bytes
  const extractedByBufferHash = new Map();
  const embeddingCache = new Map();

  let succeeded = 0;
  let failed = 0;
  let totalNewChunks = 0;
  let totalEmbedded = 0;
  const failures = [];

  for (let idx = 0; idx < activeDocs.length; idx += 1) {
    const doc = activeDocs[idx];
    const progressTag = `[${idx + 1}/${activeDocs.length}]`;
    try {
      if (!doc.file_url) {
        throw new Error("Missing file_url");
      }

      const file = await downloadDocumentFile(doc);
      const bufHash = crypto.createHash("sha256").update(file.buffer).digest("hex");

      let extractedText;
      if (extractedByBufferHash.has(bufHash)) {
        extractedText = extractedByBufferHash.get(bufHash);
      } else {
        extractedText = await extractTextFromFile(file);
        extractedByBufferHash.set(bufHash, extractedText);
      }

      if (!extractedText || extractedText.trim().length < 20) {
        throw new Error("Extracted text too short (< 20 chars)");
      }

      const hierarchicalTags = await getTagsForDocument(doc.id);
      const chunks = splitTextIntoChunks(extractedText, {
        documentTitle: doc.title,
        hierarchicalTags,
      });

      if (chunks.length === 0) {
        throw new Error("Splitter produced 0 chunks");
      }

      const maxLen = Math.max(...chunks.map((c) => c.length));
      const minLen = Math.min(...chunks.map((c) => c.length));
      if (maxLen > 6950) {
        throw new Error(`Chunk length ${maxLen} exceeds embedding input budget`);
      }

      totalNewChunks += chunks.length;

      if (!execute) {
        console.log(
          `${progressTag} [DRY] ${doc.title} -> ${chunks.length} chunks (min=${minLen}, max=${maxLen}, text=${extractedText.length}) | sample: ${chunks[0].slice(0, 140).replace(/\n/g, " ↵ ")}`,
        );
        succeeded += 1;
        continue;
      }

      const embeddings = await embedChunksWithCache(chunks, embeddingCache);
      const embeddedCount = embeddings.filter((e) => Array.isArray(e)).length;
      totalEmbedded += embeddedCount;

      const chunkRows = chunks.map((chunk, chunkIndex) => ({
        document_id: doc.id,
        chunk_index: chunkIndex,
        content: chunk,
        embedding: Array.isArray(embeddings[chunkIndex])
          ? toVectorLiteral(embeddings[chunkIndex])
          : null,
      }));

      await replaceDocumentChunks(doc.id, chunkRows);
      console.log(
        `${progressTag} [OK] ${doc.title} -> ${chunks.length} chunks (${embeddedCount}/${chunks.length} embedded, min=${minLen}, max=${maxLen})`,
      );
      succeeded += 1;
    } catch (err) {
      failed += 1;
      failures.push({ id: doc.id, title: doc.title, error: err.message });
      console.error(`${progressTag} [ERR] ${doc.title} (${doc.id}): ${err.message}`);
    }
  }

  console.log("\n=== SUMMARY ===");
  console.log(
    JSON.stringify(
      {
        mode: execute ? "EXECUTE" : "DRY-RUN",
        totalDocuments: activeDocs.length,
        succeeded,
        failed,
        totalNewChunks,
        totalEmbedded: execute ? totalEmbedded : "n/a (dry-run)",
        uniqueEmbeddingCacheSize: embeddingCache.size,
        failures,
      },
      null,
      2,
    ),
  );

  if (failed > 0) {
    process.exitCode = 1;
  }
}

run().catch((err) => {
  console.error("Re-chunk aborted:", err);
  process.exit(1);
});
