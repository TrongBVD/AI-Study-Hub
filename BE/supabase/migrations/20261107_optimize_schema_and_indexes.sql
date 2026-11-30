-- ============================================================================
-- MIGRATION: 20261107_optimize_schema_and_indexes.sql
-- Purpose:
--   1. Add missing foreign key constraints on public.documents
--   2. Update documents_status_check to allow 'PENDING_RETRY'
--   3. Clean up orphaned document_chunks for soft-deleted documents
--   4. Create covering B-tree indexes for all foreign keys and hot query paths
--   5. Drop duplicate indexes (idx_profiles_email, idx_profiles_username)
--   6. Harden match_document_chunks (SET search_path = public, filter NULL embeddings)
--   7. Add RPCs: match_documents_chunks, transfer_workspace_ownership,
--      increment_daily_quota_usage, increment_ai_usage_log, get_ai_ready_document_ids
-- ============================================================================

-- 1. Add missing foreign keys on public.documents
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'documents_library_id_fkey'
  ) THEN
    ALTER TABLE public.documents
      ADD CONSTRAINT documents_library_id_fkey
      FOREIGN KEY (library_id) REFERENCES public.libraries(id) ON DELETE SET NULL;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'documents_workspace_id_fkey'
  ) THEN
    ALTER TABLE public.documents
      ADD CONSTRAINT documents_workspace_id_fkey
      FOREIGN KEY (workspace_id) REFERENCES public.workspaces(id) ON DELETE SET NULL;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'documents_reviewed_by_admin_id_fkey'
  ) THEN
    ALTER TABLE public.documents
      ADD CONSTRAINT documents_reviewed_by_admin_id_fkey
      FOREIGN KEY (reviewed_by_admin_id) REFERENCES public.profiles(id) ON DELETE SET NULL;
  END IF;
END $$;

-- 2. Sync documents_status_check constraint with backend PENDING_RETRY status
ALTER TABLE public.documents DROP CONSTRAINT IF EXISTS documents_status_check;
ALTER TABLE public.documents
  ADD CONSTRAINT documents_status_check
  CHECK (status::text = ANY (ARRAY['PENDING', 'APPROVED', 'REJECTED', 'FLAGGED', 'DELETED', 'PENDING_RETRY']::text[]));

-- 3. Remove orphaned document_chunks belonging to soft-deleted documents
DELETE FROM public.document_chunks dc
USING public.documents d
WHERE dc.document_id = d.id
  AND d.deleted_at IS NOT NULL;

-- 4. Drop duplicate indexes on profiles (already covered by UNIQUE constraints)
DROP INDEX IF EXISTS public.idx_profiles_email;
DROP INDEX IF EXISTS public.idx_profiles_username;

-- 5. Create covering B-tree & partial indexes for foreign keys and hot queries
CREATE INDEX IF NOT EXISTS idx_document_chunks_doc_chunk
  ON public.document_chunks (document_id, chunk_index);

CREATE INDEX IF NOT EXISTS idx_documents_uploader_created
  ON public.documents (uploader_id, created_at DESC)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_documents_library_created
  ON public.documents (library_id, created_at DESC)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_documents_workspace_created
  ON public.documents (workspace_id, status, created_at DESC)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_documents_reviewed_by_admin
  ON public.documents (reviewed_by_admin_id)
  WHERE reviewed_by_admin_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_libraries_user_created
  ON public.libraries (user_id, created_at DESC)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_libraries_public_created
  ON public.libraries (is_public, created_at DESC)
  WHERE deleted_at IS NULL AND is_public = true;

CREATE INDEX IF NOT EXISTS idx_chat_conversations_user_updated
  ON public.chat_conversations (user_id, updated_at DESC)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_chat_conversations_document_id
  ON public.chat_conversations (document_id)
  WHERE document_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_chat_messages_conversation_created
  ON public.chat_messages (conversation_id, created_at ASC);

CREATE INDEX IF NOT EXISTS idx_workspaces_created_by
  ON public.workspaces (created_by)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_workspace_members_user_joined
  ON public.workspace_members (user_id, joined_at DESC);

CREATE INDEX IF NOT EXISTS idx_workspace_messages_ws_created
  ON public.workspace_messages (workspace_id, created_at ASC)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_workspace_messages_sender_id
  ON public.workspace_messages (sender_id);

CREATE INDEX IF NOT EXISTS idx_activity_logs_user_created
  ON public.activity_logs (user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_activity_logs_admin_created
  ON public.activity_logs (admin_id, created_at DESC)
  WHERE admin_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_ai_usage_logs_user_date
  ON public.ai_usage_logs (user_id, usage_date);

CREATE INDEX IF NOT EXISTS idx_otp_tokens_email_expires
  ON public.otp_tokens (email, expires_at DESC);

CREATE INDEX IF NOT EXISTS idx_flashcard_sets_workspace_created
  ON public.flashcard_sets (workspace_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_ai_summaries_document_id
  ON public.ai_summaries (document_id);

CREATE INDEX IF NOT EXISTS idx_tags_parent_id
  ON public.tags (parent_id);

CREATE INDEX IF NOT EXISTS idx_issue_reports_reporter_created
  ON public.system_issue_reports (reporter_user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_issue_reports_handler_id
  ON public.system_issue_reports (handled_by_admin_id)
  WHERE handled_by_admin_id IS NOT NULL;

-- 6. Harden & Optimize RPC Functions
CREATE OR REPLACE FUNCTION public.match_document_chunks(
  match_document_id UUID,
  query_embedding vector(768),
  match_count INT DEFAULT 15
)
RETURNS TABLE (
  id UUID,
  document_id UUID,
  chunk_index INT,
  content TEXT,
  similarity FLOAT
)
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
BEGIN
  RETURN QUERY
  SELECT
    dc.id,
    dc.document_id,
    dc.chunk_index,
    dc.content,
    1 - (dc.embedding <=> query_embedding) AS similarity
  FROM public.document_chunks dc
  WHERE dc.document_id = match_document_id
    AND dc.embedding IS NOT NULL
  ORDER BY dc.embedding <=> query_embedding
  LIMIT match_count;
END;
$$;

CREATE OR REPLACE FUNCTION public.match_documents_chunks(
  match_document_ids UUID[],
  query_embedding vector(768),
  match_count INT DEFAULT 18
)
RETURNS TABLE (
  id UUID,
  document_id UUID,
  chunk_index INT,
  content TEXT,
  similarity FLOAT
)
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
BEGIN
  RETURN QUERY
  SELECT
    dc.id,
    dc.document_id,
    dc.chunk_index,
    dc.content,
    1 - (dc.embedding <=> query_embedding) AS similarity
  FROM public.document_chunks dc
  WHERE dc.document_id = ANY(match_document_ids)
    AND dc.embedding IS NOT NULL
  ORDER BY dc.embedding <=> query_embedding
  LIMIT match_count;
END;
$$;

CREATE OR REPLACE FUNCTION public.transfer_workspace_ownership(
  p_workspace_id UUID,
  p_current_owner_id UUID,
  p_new_owner_id UUID
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
BEGIN
  IF p_current_owner_id = p_new_owner_id THEN
    RAISE EXCEPTION 'CANNOT_TRANSFER_TO_SELF';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.workspace_members
    WHERE workspace_id = p_workspace_id
      AND user_id = p_current_owner_id
      AND role = 'owner'
    FOR UPDATE
  ) THEN
    RAISE EXCEPTION 'OWNER_REQUIRED';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.workspace_members
    WHERE workspace_id = p_workspace_id
      AND user_id = p_new_owner_id
    FOR UPDATE
  ) THEN
    RAISE EXCEPTION 'TARGET_MEMBER_NOT_FOUND';
  END IF;

  UPDATE public.workspace_members
  SET role = 'member'
  WHERE workspace_id = p_workspace_id AND user_id = p_current_owner_id;

  UPDATE public.workspace_members
  SET role = 'owner'
  WHERE workspace_id = p_workspace_id AND user_id = p_new_owner_id;

  UPDATE public.workspaces
  SET created_by = p_new_owner_id
  WHERE id = p_workspace_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.increment_daily_quota_usage(
  p_user_id UUID,
  p_usage_date DATE,
  p_bytes_uploaded BIGINT DEFAULT 0,
  p_bytes_downloaded BIGINT DEFAULT 0
)
RETURNS public.daily_quota_usage
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_row public.daily_quota_usage;
BEGIN
  INSERT INTO public.daily_quota_usage (
    user_id,
    usage_date,
    bytes_uploaded,
    bytes_downloaded
  )
  VALUES (
    p_user_id,
    p_usage_date,
    GREATEST(0, COALESCE(p_bytes_uploaded, 0)),
    GREATEST(0, COALESCE(p_bytes_downloaded, 0))
  )
  ON CONFLICT (user_id, usage_date) DO UPDATE
  SET
    bytes_uploaded = GREATEST(0, COALESCE(public.daily_quota_usage.bytes_uploaded, 0) + COALESCE(p_bytes_uploaded, 0)),
    bytes_downloaded = GREATEST(0, COALESCE(public.daily_quota_usage.bytes_downloaded, 0) + COALESCE(p_bytes_downloaded, 0)),
    updated_at = NOW()
  RETURNING * INTO v_row;

  RETURN v_row;
END;
$$;

CREATE OR REPLACE FUNCTION public.increment_ai_usage_log(
  p_user_id UUID,
  p_usage_date DATE,
  p_chat_delta INT DEFAULT 1,
  p_tokens_delta INT DEFAULT 0
)
RETURNS public.ai_usage_logs
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_row public.ai_usage_logs;
BEGIN
  INSERT INTO public.ai_usage_logs (
    user_id,
    usage_date,
    chat_count,
    tokens_consumed
  )
  VALUES (
    p_user_id,
    p_usage_date,
    GREATEST(0, COALESCE(p_chat_delta, 0)),
    GREATEST(0, COALESCE(p_tokens_delta, 0))
  )
  ON CONFLICT (user_id, usage_date) DO UPDATE
  SET
    chat_count = GREATEST(0, COALESCE(public.ai_usage_logs.chat_count, 0) + COALESCE(p_chat_delta, 0)),
    tokens_consumed = GREATEST(0, COALESCE(public.ai_usage_logs.tokens_consumed, 0) + COALESCE(p_tokens_delta, 0))
  RETURNING * INTO v_row;

  RETURN v_row;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_ai_ready_document_ids(p_document_ids UUID[])
RETURNS TABLE (document_id UUID)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  SELECT DISTINCT dc.document_id
  FROM public.document_chunks dc
  WHERE dc.document_id = ANY(p_document_ids);
$$;

GRANT EXECUTE ON FUNCTION public.match_document_chunks(UUID, vector, INT) TO service_role;
GRANT EXECUTE ON FUNCTION public.match_documents_chunks(UUID[], vector, INT) TO service_role;
GRANT EXECUTE ON FUNCTION public.transfer_workspace_ownership(UUID, UUID, UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.increment_daily_quota_usage(UUID, DATE, BIGINT, BIGINT) TO service_role;
GRANT EXECUTE ON FUNCTION public.increment_ai_usage_log(UUID, DATE, INT, INT) TO service_role;
GRANT EXECUTE ON FUNCTION public.get_ai_ready_document_ids(UUID[]) TO service_role;

NOTIFY pgrst, 'reload schema';
