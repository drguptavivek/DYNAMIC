-- Apply before deploying the all-site HDSS API. No reset, seed, or participant-data deletion.
BEGIN;
SELECT pg_advisory_xact_lock(hashtext('dynamic.blb_registry'));
ALTER TABLE public.blb_registry_individuals
    ADD COLUMN IF NOT EXISTS site_id integer NOT NULL DEFAULT 2;
-- Legacy rows retain their exact UID and source values, owned by Ballabhgarh (site 2).
ALTER TABLE public.blb_registry_individuals DROP CONSTRAINT IF EXISTS blb_registry_individuals_pkey;
ALTER TABLE public.blb_registry_individuals ADD CONSTRAINT blb_registry_individuals_pkey PRIMARY KEY (site_id, uid);
DROP INDEX IF EXISTS public.blb_registry_individuals_village_hh_family_ind_idx;
CREATE INDEX blb_registry_individuals_village_hh_family_ind_idx
    ON public.blb_registry_individuals (site_id, village_code, hh_list_no, family_no, ind_no);
-- Invalidate pre-site cursors, including central-admin cursors spanning all sites.
INSERT INTO public.blb_registry_snapshot (snapshot_key, generation, updated_at)
VALUES ('default', md5(clock_timestamp()::text || random()::text), now())
ON CONFLICT (snapshot_key) DO UPDATE SET generation=excluded.generation, updated_at=excluded.updated_at;
COMMIT;
