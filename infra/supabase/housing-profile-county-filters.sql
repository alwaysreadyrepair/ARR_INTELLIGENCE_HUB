BEGIN;
SET LOCAL lock_timeout = '3s';

CREATE OR REPLACE FUNCTION public.hub_housing_profile(p_territory text DEFAULT NULL, p_source text DEFAULT NULL)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER
SET search_path TO ''
AS $function$
  WITH scoped AS (
    SELECT h.year_built, h.sqft, h.heating_type, h.central_air, h.fact_updated_at
    FROM public.hub_service_property_snapshot h
    JOIN public.service_area_zips saz ON saz.zip = h.zip AND saz.active
    WHERE (p_territory IS NULL OR saz.territory_id = p_territory)
      AND CASE p_source
        WHEN 'dupage-assessor' THEN lower(h.county) = 'dupage'
        WHEN 'will-assessor' THEN lower(h.county) = 'will'
        ELSE p_source IS NULL OR h.fact_source = p_source
      END
  )
  SELECT jsonb_build_object(
    'territory', coalesce(p_territory, 'all'),
    'label', CASE WHEN p_territory IS NULL THEN CASE p_source
      WHEN 'dupage-assessor' THEN 'DuPage County'
      WHEN 'will-assessor' THEN 'Will County'
      ELSE 'All territories'
    END ELSE coalesce((
      SELECT max(saz.township) || ' Township'
      FROM public.service_area_zips saz
      WHERE saz.territory_id = p_territory AND saz.active
    ), p_territory) END,
    'homes', count(*),
    'medianYearBuilt', round(percentile_cont(0.5) WITHIN GROUP (ORDER BY year_built) FILTER (WHERE year_built IS NOT NULL))::int,
    'medianSqft', round(percentile_cont(0.5) WITHIN GROUP (ORDER BY sqft) FILTER (WHERE sqft IS NOT NULL))::int,
    'yearBuiltUnknown', count(*) FILTER (WHERE year_built IS NULL),
    'withHvacPermit', 0,
    'asOf', coalesce(to_char(max(fact_updated_at) AT TIME ZONE 'utc', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'), ''),
    'centralAir', jsonb_build_object(
      'yes', count(*) FILTER (WHERE central_air IS TRUE),
      'no', count(*) FILTER (WHERE central_air IS FALSE),
      'unknown', count(*) FILTER (WHERE central_air IS NULL)
    ),
    'byDecade', coalesce((
      SELECT jsonb_agg(jsonb_build_object('decade', d, 'homes', n) ORDER BY d)
      FROM (
        SELECT (floor(year_built / 10.0) * 10)::int d, count(*) n
        FROM scoped WHERE year_built IS NOT NULL GROUP BY 1
      ) x
    ), '[]'::jsonb),
    'bySqftBand', (
      SELECT jsonb_agg(jsonb_build_object('band', b.band, 'homes', coalesce(c.n, 0)) ORDER BY b.ord)
      FROM (VALUES (1, '< 1,200'), (2, '1,200–1,799'), (3, '1,800–2,499'), (4, '2,500–3,499'), (5, '3,500+')) b(ord, band)
      LEFT JOIN (
        SELECT CASE WHEN sqft < 1200 THEN '< 1,200' WHEN sqft < 1800 THEN '1,200–1,799'
          WHEN sqft < 2500 THEN '1,800–2,499' WHEN sqft < 3500 THEN '2,500–3,499' ELSE '3,500+' END band,
          count(*) n
        FROM scoped WHERE sqft IS NOT NULL GROUP BY 1
      ) c ON c.band = b.band
    ),
    'byHeatingType', coalesce((
      SELECT jsonb_agg(jsonb_build_object('type', heating_type, 'homes', n) ORDER BY array_position(
        ARRAY['forced-air-gas','boiler','heat-pump','electric','other','unknown']::text[], heating_type))
      FROM (SELECT heating_type, count(*) n FROM scoped GROUP BY 1) x
    ), '[]'::jsonb)
  )
  FROM scoped;
$function$;

COMMIT;
