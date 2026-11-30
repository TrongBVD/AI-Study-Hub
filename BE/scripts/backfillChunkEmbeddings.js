const crypto = require("crypto");
const path = require("path");
require("dotenv").config({ path: path.join(__dirname, "..", ".env") });

const supabase = require("../src/config/supabase");
const { createBatchEmbeddings, toVectorLiteral } = require("../src/services/aiService");

const BATCH_SIZE = 25;
const PACE_DELAY_MS = 1800;

function sha256(str) {
  return crypto.createHash("sha256").update(String(str || "")).digest("hex");
}

function stripHeader(str) {
  return String(str || "").replace(/^\[(?:Tài liệu|Source):[^\]]+\]\s*\n?/i, "").trim();
}

async function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function run() {
  // Fetch ONLY active (non-deleted) document IDs so we never embed soft-deleted files!
  const { data: activeDocs, error: docsErr } = await supabase
    .from("documents")
    .select("id")
    .is("deleted_at", null);
  if (docsErr) throw docsErr;
  const activeDocIds = (activeDocs || []).map((d) => d.id);
  console.log(`Active non-deleted documents: ${activeDocIds.length}`);

  // Query ONLY chunks where embedding IS NULL (fast, avoids transferring thousands of existing 768-dim vectors)
  const missingRows = [];
  let from = 0;
  const pageSize = 500;
  while (true) {
    const { data, error } = await supabase
      .from("document_chunks")
      .select("id, document_id, chunk_index, content")
      .in("document_id", activeDocIds)
      .is("embedding", null)
      .range(from, from + pageSize - 1);
    if (error) throw error;
    if (!data || data.length === 0) break;
    for (const row of data) {
      missingRows.push({ ...row, bodyHash: sha256(stripHeader(row.content)) });
    }
    if (data.length < pageSize) break;
    from += pageSize;
  }

  console.log(`Missing active chunks to embed: ${missingRows.length}`);
  if (missingRows.length === 0) {
    console.log("All active document chunks already have embeddings!");
    return;
  }

  const copiedFromCache = 0;
  const stillMissing = missingRows;

  // Deduplicate remaining missing rows by bodyHash so each unique chunk is embedded ONLY ONCE
  const groupsByHash = new Map();
  for (const row of stillMissing) {
    const list = groupsByHash.get(row.bodyHash) || [];
    list.push(row);
    groupsByHash.set(row.bodyHash, list);
  }
  const uniqueGroups = [...groupsByHash.entries()];
  console.log(`Unique chunks to embed via Gemini: ${uniqueGroups.length}`);

  let updatedCount = 0;
  let failedGroups = 0;

  for (let i = 0; i < uniqueGroups.length; i += BATCH_SIZE) {
    const batch = uniqueGroups.slice(i, i + BATCH_SIZE);
    const texts = batch.map(([, rows]) => rows[0].content);

    let vectors = null;
    for (let attempt = 1; attempt <= 4; attempt += 1) {
      try {
        const res = await createBatchEmbeddings(texts, "document");
        const nonNull = res.filter((v) => Array.isArray(v)).length;
        if (nonNull === texts.length) {
          vectors = res;
          break;
        }
        // Hit 429 circuit inside createBatchEmbeddings -> wait for RPM/TPM window reset
        const waitMs = 20000 * attempt;
        console.log(
          `[Batch ${i + 1}-${i + batch.length}/${uniqueGroups.length}] Partial (${nonNull}/${texts.length}), waiting ${waitMs / 1000}s for Gemini window reset...`,
        );
        // Save any partial vectors already succeeded
        for (let k = 0; k < batch.length; k += 1) {
          if (Array.isArray(res[k])) {
            const vecLiteral = toVectorLiteral(res[k]);
            for (const row of batch[k][1]) {
              await supabase.from("document_chunks").update({ embedding: vecLiteral }).eq("id", row.id);
              updatedCount += 1;
            }
          }
        }
        await sleep(waitMs);
        // Retry only the missing ones next attempt
        const remainingBatch = batch.filter((_, idx) => !Array.isArray(res[idx]));
        if (remainingBatch.length === 0) {
          vectors = [];
          break;
        }
        batch.splice(0, batch.length, ...remainingBatch);
        texts.splice(0, texts.length, ...remainingBatch.map(([, rows]) => rows[0].content));
      } catch (err) {
        const waitMs = 20000 * attempt;
        console.warn(`Batch error (${err.message}), retrying in ${waitMs / 1000}s...`);
        await sleep(waitMs);
      }
    }

    if (Array.isArray(vectors) && vectors.length === batch.length) {
      for (let k = 0; k < batch.length; k += 1) {
        if (!Array.isArray(vectors[k])) continue;
        const vecLiteral = toVectorLiteral(vectors[k]);
        for (const row of batch[k][1]) {
          const { error: upErr } = await supabase
            .from("document_chunks")
            .update({ embedding: vecLiteral })
            .eq("id", row.id);
          if (!upErr) updatedCount += 1;
        }
      }
      console.log(
        `[OK] Embedded unique ${i + 1}-${Math.min(i + BATCH_SIZE, uniqueGroups.length)}/${uniqueGroups.length} (total DB rows updated: ${updatedCount})`,
      );
    } else if (!vectors) {
      failedGroups += batch.length;
    }

    if (i + BATCH_SIZE < uniqueGroups.length) {
      await sleep(PACE_DELAY_MS);
    }
  }

  console.log(
    `BACKFILL DONE | copied=${copiedFromCache}, freshlyUpdated=${updatedCount}, failedGroups=${failedGroups}`,
  );
}

run().catch((e) => {
  console.error("Backfill error:", e);
  process.exit(1);
});
