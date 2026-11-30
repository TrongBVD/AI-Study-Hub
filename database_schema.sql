-- ============================================================================
-- MASTER DATABASE SCHEMA FOR AI STUDY-HUB (POSTGRESQL / SUPABASE)
-- Run this script ONCE in a clean Supabase SQL Editor to initialize the entire DB.
-- ============================================================================

-- 1. Enable Required PostgreSQL Extensions
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS vector;

-- 2. Create Core Domain Tables

-- Profiles / Users
CREATE TABLE IF NOT EXISTS public.profiles (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  email CHARACTER VARYING NOT NULL UNIQUE,
  username CHARACTER VARYING NOT NULL UNIQUE,
  password_hash CHARACTER VARYING NOT NULL,
  full_name CHARACTER VARYING,
  avatar_url TEXT,
  bio TEXT DEFAULT '',
  date_of_birth DATE,
  is_dob_public BOOLEAN DEFAULT FALSE,
  role CHARACTER VARYING NOT NULL DEFAULT 'USER',
  status CHARACTER VARYING NOT NULL DEFAULT 'ACTIVE',
  session_id UUID,
  notifications_read_at TIMESTAMPTZ,
  last_login_at TIMESTAMPTZ,
  last_name_change TIMESTAMPTZ DEFAULT NOW(),
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- OTP Tokens
CREATE TABLE IF NOT EXISTS public.otp_tokens (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  email CHARACTER VARYING NOT NULL,
  otp_code CHARACTER VARYING NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Libraries
CREATE TABLE IF NOT EXISTS public.libraries (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  name CHARACTER VARYING NOT NULL,
  description TEXT,
  is_public BOOLEAN DEFAULT FALSE,
  share_on_profile BOOLEAN DEFAULT FALSE,
  views_count INTEGER NOT NULL DEFAULT 0,
  stars_count INTEGER NOT NULL DEFAULT 0,
  downloads_count INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  deleted_at TIMESTAMPTZ
);

-- Workspaces
CREATE TABLE IF NOT EXISTS public.workspaces (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  name CHARACTER VARYING NOT NULL,
  description TEXT,
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Workspace Members
CREATE TABLE IF NOT EXISTS public.workspace_members (
  id UUID NOT NULL DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  role CHARACTER VARYING NOT NULL DEFAULT 'member',
  joined_at TIMESTAMPTZ DEFAULT NOW(),
  CONSTRAINT workspace_members_pkey PRIMARY KEY (workspace_id, user_id)
);

-- Documents
CREATE TABLE IF NOT EXISTS public.documents (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  uploader_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE,
  library_id UUID REFERENCES public.libraries(id) ON DELETE SET NULL,
  workspace_id UUID REFERENCES public.workspaces(id) ON DELETE SET NULL,
  title CHARACTER VARYING NOT NULL,
  file_url TEXT NOT NULL,
  file_size_bytes BIGINT DEFAULT 0,
  mime_type TEXT,
  is_public BOOLEAN DEFAULT FALSE,
  status CHARACTER VARYING DEFAULT 'APPROVED',
  ai_reject_reason JSONB,
  deleted_at TIMESTAMPTZ,
  reviewed_at TIMESTAMPTZ,
  reviewed_by_admin_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  admin_review_reason TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  tagging_error TEXT,
  tagging_status TEXT NOT NULL DEFAULT 'COMPLETED',
  tagging_updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  replacement_document_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  CONSTRAINT documents_status_check CHECK (
    status::text = ANY (ARRAY['PENDING', 'APPROVED', 'REJECTED', 'FLAGGED', 'DELETED', 'PENDING_RETRY']::text[])
  )
);

-- Document Chunks with Vector Embeddings (768 dimensions for Gemini embedding models)
CREATE TABLE IF NOT EXISTS public.document_chunks (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  document_id UUID NOT NULL REFERENCES public.documents(id) ON DELETE CASCADE,
  chunk_index INTEGER NOT NULL,
  content TEXT NOT NULL,
  embedding vector(768),
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- AI Summaries
CREATE TABLE IF NOT EXISTS public.ai_summaries (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  document_id UUID REFERENCES public.documents(id) ON DELETE CASCADE,
  summary_text TEXT NOT NULL,
  keywords TEXT[],
  generated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Chat Conversations & History
CREATE TABLE IF NOT EXISTS public.chat_conversations (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  document_id UUID REFERENCES public.documents(id) ON DELETE SET NULL,
  primary_document_id UUID REFERENCES public.documents(id) ON DELETE SET NULL,
  title TEXT NOT NULL DEFAULT 'New Conversation',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS public.chat_messages (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  conversation_id UUID NOT NULL REFERENCES public.chat_conversations(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'user',
  sender_type TEXT NOT NULL DEFAULT 'user',
  content TEXT NOT NULL,
  sources JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Workspace Messages
CREATE TABLE IF NOT EXISTS public.workspace_messages (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  workspace_id UUID REFERENCES public.workspaces(id) ON DELETE CASCADE,
  sender_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  content TEXT NOT NULL,
  is_edited BOOLEAN DEFAULT FALSE,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Flashcard Sets & Flashcards
CREATE TABLE IF NOT EXISTS public.flashcard_sets (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  document_id UUID REFERENCES public.documents(id) ON DELETE SET NULL,
  workspace_id UUID REFERENCES public.workspaces(id) ON DELETE SET NULL,
  creator_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  description TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.flashcards (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  set_id UUID NOT NULL REFERENCES public.flashcard_sets(id) ON DELETE CASCADE,
  document_id UUID REFERENCES public.documents(id) ON DELETE SET NULL,
  workspace_id UUID REFERENCES public.workspaces(id) ON DELETE SET NULL,
  creator_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  question TEXT NOT NULL,
  answer TEXT NOT NULL,
  order_index INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Tags & Hierarchical Document Tagging
CREATE TABLE IF NOT EXISTS public.tags (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  name TEXT NOT NULL,
  level INTEGER NOT NULL DEFAULT 1,
  parent_id UUID REFERENCES public.tags(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  CONSTRAINT tags_name_level_unique UNIQUE (name, level)
);

CREATE TABLE IF NOT EXISTS public.document_tags (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  document_id UUID NOT NULL REFERENCES public.documents(id) ON DELETE CASCADE,
  level_1_tag_id UUID REFERENCES public.tags(id) ON DELETE SET NULL,
  level_2_tag_id UUID REFERENCES public.tags(id) ON DELETE SET NULL,
  level_3_tag_id UUID REFERENCES public.tags(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  CONSTRAINT document_tags_document_id_key UNIQUE (document_id)
);

-- Admin Telemetry & Activity Logs
CREATE TABLE IF NOT EXISTS public.activity_logs (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  user_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  actor_user_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  admin_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  action_type CHARACTER VARYING NOT NULL,
  entity_type CHARACTER VARYING,
  entity_id UUID,
  old_data JSONB,
  new_data JSONB,
  details TEXT,
  risk_level TEXT NOT NULL DEFAULT 'INFO',
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.ai_usage_logs (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  user_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE,
  usage_date DATE NOT NULL DEFAULT CURRENT_DATE,
  tokens_consumed INTEGER DEFAULT 0,
  chat_count INTEGER DEFAULT 0,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  CONSTRAINT ai_usage_logs_user_date_key UNIQUE (user_id, usage_date)
);

CREATE TABLE IF NOT EXISTS public.daily_quota_usage (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  usage_date DATE NOT NULL DEFAULT CURRENT_DATE,
  tokens_consumed INTEGER DEFAULT 0,
  chat_count INTEGER DEFAULT 0,
  bytes_uploaded BIGINT NOT NULL DEFAULT 0,
  bytes_downloaded BIGINT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  CONSTRAINT daily_quota_usage_user_date_key UNIQUE (user_id, usage_date)
);

CREATE TABLE IF NOT EXISTS public.system_issue_reports (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  reporter_user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  title CHARACTER VARYING NOT NULL,
  description TEXT NOT NULL,
  screenshot_url TEXT,
  category TEXT NOT NULL DEFAULT 'OTHER',
  priority TEXT NOT NULL DEFAULT 'MEDIUM',
  status CHARACTER VARYING NOT NULL DEFAULT 'OPEN',
  attachments JSONB NOT NULL DEFAULT '[]'::jsonb,
  page_path TEXT,
  admin_note TEXT,
  admin_notes TEXT,
  handled_by_admin_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  handled_by_user_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  handled_at TIMESTAMPTZ,
  resolved_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Library Stars & Downloads
CREATE TABLE IF NOT EXISTS public.library_stars (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  library_id UUID NOT NULL REFERENCES public.libraries(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  CONSTRAINT library_stars_library_user_key UNIQUE (library_id, user_id)
);

CREATE TABLE IF NOT EXISTS public.library_downloads (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  library_id UUID NOT NULL REFERENCES public.libraries(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 3. Covering B-Tree & Partial Indexes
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

-- 4. Enable Row Level Security (RLS) & Restrict Direct PostgREST Access to service_role
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.otp_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.libraries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.document_chunks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_summaries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chat_conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chat_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.workspaces ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.workspace_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.workspace_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.activity_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_usage_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.daily_quota_usage ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.system_issue_reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.flashcards ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.flashcard_sets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tags ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.document_tags ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.library_stars ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.library_downloads ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon, authenticated;
GRANT ALL ON ALL TABLES IN SCHEMA public TO postgres, service_role;
GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO postgres, service_role;
GRANT ALL ON ALL ROUTINES IN SCHEMA public TO postgres, service_role;

-- 5. Stored RPC Functions

-- Vector Cosine Similarity Search Procedure (Single Document)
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

-- Vector Cosine Similarity Search Procedure (Multi-Document Batch)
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

-- Library Deletion Procedure
CREATE OR REPLACE FUNCTION public.delete_owned_library(
  p_library_id UUID,
  p_user_id UUID
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_owner_id UUID;
BEGIN
  SELECT user_id INTO v_owner_id
  FROM public.libraries
  WHERE id = p_library_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'LIBRARY_NOT_FOUND';
  END IF;
  IF v_owner_id <> p_user_id THEN
    RAISE EXCEPTION 'LIBRARY_OWNER_REQUIRED';
  END IF;

  DELETE FROM public.library_stars WHERE library_id = p_library_id;
  DELETE FROM public.library_downloads WHERE library_id = p_library_id;
  UPDATE public.documents
  SET library_id = NULL, is_public = FALSE
  WHERE library_id = p_library_id;
  DELETE FROM public.libraries WHERE id = p_library_id;
END;
$$;

-- Admin Hard Delete Workspace Procedure
CREATE OR REPLACE FUNCTION public.admin_hard_delete_workspace(p_workspace_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_workspace_name TEXT;
  v_deleted_at TIMESTAMPTZ;
  v_deleted_document_count INTEGER := 0;
  v_preserved_document_count INTEGER := 0;
BEGIN
  SELECT name, deleted_at INTO v_workspace_name, v_deleted_at
  FROM public.workspaces WHERE id = p_workspace_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'WORKSPACE_NOT_FOUND'; END IF;
  IF v_deleted_at IS NULL THEN RAISE EXCEPTION 'WORKSPACE_NOT_SOFT_DELETED'; END IF;

  SELECT count(*) INTO v_deleted_document_count FROM public.documents
  WHERE workspace_id = p_workspace_id AND library_id IS NULL;
  SELECT count(*) INTO v_preserved_document_count FROM public.documents
  WHERE workspace_id = p_workspace_id AND library_id IS NOT NULL;

  UPDATE public.documents SET workspace_id = NULL
  WHERE workspace_id = p_workspace_id AND library_id IS NOT NULL;
  DELETE FROM public.workspaces WHERE id = p_workspace_id;

  RETURN jsonb_build_object('workspaceId', p_workspace_id, 'workspaceName', v_workspace_name,
    'documentsDeleted', v_deleted_document_count, 'documentsPreserved', v_preserved_document_count);
END;
$$;

-- Transactional Workspace Ownership Transfer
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

-- Atomic Daily Quota Usage Increment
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

-- Atomic AI Usage Log Increment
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

-- Distinct AI-Ready Document Check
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

-- Grant EXECUTE Permissions on Functions to service_role
GRANT EXECUTE ON FUNCTION public.match_document_chunks(UUID, vector, INT) TO service_role;
GRANT EXECUTE ON FUNCTION public.match_documents_chunks(UUID[], vector, INT) TO service_role;
GRANT EXECUTE ON FUNCTION public.delete_owned_library(UUID, UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.admin_hard_delete_workspace(UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.transfer_workspace_ownership(UUID, UUID, UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.increment_daily_quota_usage(UUID, DATE, BIGINT, BIGINT) TO service_role;
GRANT EXECUTE ON FUNCTION public.increment_ai_usage_log(UUID, DATE, INT, INT) TO service_role;
GRANT EXECUTE ON FUNCTION public.get_ai_ready_document_ids(UUID[]) TO service_role;

-- 6. Seed Comprehensive Level 1 Subject Tags
INSERT INTO public.tags (name, level) VALUES
  ('Physics', 1),
  ('Chemistry', 1),
  ('Biology', 1),
  ('Mathematics', 1),
  ('Computer Science', 1),
  ('Literature', 1),
  ('History', 1),
  ('Economics', 1),
  ('Foreign Languages', 1),
  ('Geography', 1),
  ('Philosophy', 1),
  ('Medicine & Health', 1),
  ('Law & Legal Studies', 1),
  ('Psychology', 1),
  ('Marketing & Communications', 1),
  ('Architecture & Construction', 1),
  ('Mechanical Engineering', 1),
  ('Electrical Engineering', 1),
  ('Environmental Science', 1),
  ('Art & Design', 1)
ON CONFLICT (name, level) DO NOTHING;

-- 7. Force PostgREST Cache Reload
NOTIFY pgrst, 'reload schema';
