-- Stage 2: Per-site/quiz/landing CRM routing & idempotent agent_id backfill on crm_deals

-- 1. Add per-site CRM routing configuration on public.landings
ALTER TABLE public.landings
  ADD COLUMN IF NOT EXISTS crm_config jsonb NOT NULL DEFAULT '{}'::jsonb;

-- 2. Idempotent, FK-safe backfill of crm_deals.agent_id
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'crm_deals'
      AND column_name = 'agent_id'
  ) THEN
    -- 2a. Backfill from conversations for deals linked by conversation_id
    UPDATE public.crm_deals d
    SET agent_id = c.agent_id
    FROM public.conversations c
    WHERE d.agent_id IS NULL
      AND d.conversation_id IS NOT NULL
      AND d.conversation_id = c.id
      AND d.user_id = c.user_id
      AND c.agent_id IS NOT NULL
      AND EXISTS (SELECT 1 FROM public.agents a WHERE a.id = c.agent_id);

    -- 2b. Backfill from site_submissions for deals linked by legacy_lead_id (if agent_id column exists)
    IF EXISTS (
      SELECT 1
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = 'site_submissions'
        AND column_name = 'agent_id'
    ) THEN
      UPDATE public.crm_deals d
      SET agent_id = s.agent_id
      FROM public.site_submissions s
      WHERE d.agent_id IS NULL
        AND d.legacy_lead_id IS NOT NULL
        AND d.legacy_lead_id = s.id
        AND d.user_id = s.user_id
        AND s.agent_id IS NOT NULL
        AND EXISTS (SELECT 1 FROM public.agents a WHERE a.id = s.agent_id);
    END IF;
  END IF;
END $$;
