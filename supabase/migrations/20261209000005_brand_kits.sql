-- Brand kits: what a user gives us once, so every video uses it exactly.
-- facts hold the locked details (name, address, phone, offer) typed by the user.
-- Reads are limited to the owner; all writes go through the service role (our API).

CREATE TABLE IF NOT EXISTS public.brand_kits (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120),
  -- Style pack id (food, tech, luxury, fitness, wellness, kids, default).
  category text NOT NULL DEFAULT 'default',
  accent_hex text NULL CHECK (accent_hex IS NULL OR accent_hex ~ '^[0-9A-Fa-f]{6}$'),
  facts jsonb NOT NULL DEFAULT '[]'::jsonb,
  logo_url text NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_brand_kits_user ON public.brand_kits (user_id);

CREATE TABLE IF NOT EXISTS public.brand_assets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kit_id uuid NOT NULL REFERENCES public.brand_kits(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('exterior','interior','dish','product','logo','other')),
  -- For a dish or product: its exact name as the user typed it.
  label text NULL CHECK (label IS NULL OR char_length(label) <= 160),
  url text NOT NULL,
  times_used integer NOT NULL DEFAULT 0 CHECK (times_used >= 0),
  last_used_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_brand_assets_kit ON public.brand_assets (kit_id, kind);

ALTER TABLE public.brand_kits ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.brand_assets ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS brand_kits_select_own ON public.brand_kits;
CREATE POLICY brand_kits_select_own ON public.brand_kits
  FOR SELECT TO authenticated USING (user_id = auth.uid());

DROP POLICY IF EXISTS brand_assets_select_own ON public.brand_assets;
CREATE POLICY brand_assets_select_own ON public.brand_assets
  FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.brand_kits k WHERE k.id = brand_assets.kit_id AND k.user_id = auth.uid()));

DROP TRIGGER IF EXISTS trg_brand_kits_touch ON public.brand_kits;
CREATE TRIGGER trg_brand_kits_touch BEFORE UPDATE ON public.brand_kits
  FOR EACH ROW EXECUTE FUNCTION public.touch_video_updated_at();
