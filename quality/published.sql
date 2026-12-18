-- Read-only, full-table invariants for the published synchronized v2 release.
WITH measurements AS (
  SELECT experiment_id, epoch_ms, time_s, saffire_record_id, saffire_file_id, saffire_source_row,
    cygnus_file_id, cygnus_source_row, anchor_span_ms, validation_max_residual_ms, average_fan_speed,
    lag(time_s) OVER (PARTITION BY experiment_id ORDER BY epoch_ms) AS previous_time,
    min(epoch_ms) FILTER (WHERE saffire_file_id IS NOT NULL) OVER (PARTITION BY experiment_id) AS clock_zero
  FROM public.nasa_synchronized
), checks AS (
  SELECT 'measurement_count' AS name, count(*) = 226124 AS passed, count(*)::text AS observed FROM measurements
  UNION ALL SELECT 'unique_epoch_keys', count(*) = count(DISTINCT (experiment_id,epoch_ms)), count(*)::text FROM measurements
  UNION ALL SELECT 'unique_relative_times', count(*) = count(DISTINCT (experiment_id,time_s)), count(*)::text FROM measurements
  UNION ALL SELECT 'series_trial_count', count(DISTINCT experiment_id) = 13, count(DISTINCT experiment_id)::text FROM measurements
  UNION ALL SELECT 'calibrated_row_count', count(saffire_record_id) = 225300, count(saffire_record_id)::text FROM measurements
  UNION ALL SELECT 'telemetry_row_count', count(cygnus_file_id) = 846, count(cygnus_file_id)::text FROM measurements
  UNION ALL SELECT 'exact_clock_matches', count(*) FILTER (WHERE saffire_record_id IS NOT NULL AND cygnus_file_id IS NOT NULL) = 22,
    count(*) FILTER (WHERE saffire_record_id IS NOT NULL AND cygnus_file_id IS NOT NULL)::text FROM measurements
  UNION ALL SELECT 'valid_monotonic_time', count(*) FILTER (WHERE time_s IS NULL OR time_s < 0 OR
    time_s IN ('NaN'::float8,'Infinity'::float8,'-Infinity'::float8) OR time_s <= previous_time) = 0,
    count(*) FILTER (WHERE time_s IS NULL OR time_s < 0 OR time_s <= previous_time)::text FROM measurements
  UNION ALL SELECT 'epoch_relative_clock_agreement', max(abs(time_s-(epoch_ms-clock_zero)/1000.0)) <= 0.000000001,
    max(abs(time_s-(epoch_ms-clock_zero)/1000.0))::text FROM measurements
  UNION ALL SELECT 'telemetry_anchor_policy', count(*) FILTER (WHERE cygnus_file_id IS NOT NULL AND
    (anchor_span_ms IS NULL OR anchor_span_ms NOT BETWEEN 0 AND 2000 OR validation_max_residual_ms IS NULL OR
     validation_max_residual_ms NOT BETWEEN 0 AND 3)) = 0, '0-2000 ms anchor span, 0-3 ms validation residual' FROM measurements
  UNION ALL SELECT 'measurement_provenance', count(*) FILTER (WHERE
    (saffire_file_id IS NULL AND cygnus_file_id IS NULL) OR
    (saffire_file_id IS NOT NULL AND (saffire_source_row IS NULL OR saffire_source_row < 3)) OR
    (cygnus_file_id IS NOT NULL AND cygnus_source_row IS NULL)) = 0, 'file and source row' FROM measurements
  UNION ALL SELECT 'no_orphan_measurements', count(*) = 0, count(*)::text
    FROM measurements m LEFT JOIN combuslab.experiment_catalog e USING(experiment_id) WHERE e.experiment_id IS NULL
  UNION ALL SELECT 'catalog_count', count(*) = 263 AND count(DISTINCT experiment_id) = 263, count(*)::text FROM combuslab.experiment_catalog
  UNION ALL SELECT 'catalog_sources', count(*) FILTER (WHERE
    source_url IS DISTINCT FROM 'https://psi.nasa.gov/physci/repo/data/investigations/' || investigation_id OR
    source_doi IS NULL OR repository_version IS NULL) = 0, 'PSI landing URL, DOI and version' FROM combuslab.experiment_catalog
  UNION ALL SELECT 'condition_count', count(*) = 735, count(*)::text FROM combuslab.experiment_conditions
  UNION ALL SELECT 'condition_semantics', count(*) FILTER (WHERE
    investigation_id <> 'PSI-25' OR unit NOT IN ('%','ppm') OR unit IS NULL OR
    (status = 'bound' AND (value IS NOT NULL OR (lower_bound IS NULL AND upper_bound IS NULL))) OR
    (status = 'numeric' AND value IS NULL) OR status NOT IN ('numeric','bound') OR status IS NULL OR
    (lower_bound IS NOT NULL AND upper_bound IS NOT NULL AND lower_bound > upper_bound)) = 0,
    'documented BASS-II numeric readings and bounds' FROM combuslab.experiment_conditions
  UNION ALL SELECT 'no_orphan_conditions', count(*) = 0, count(*)::text
    FROM combuslab.experiment_conditions c LEFT JOIN combuslab.experiment_catalog e USING(experiment_id)
    WHERE e.experiment_id IS NULL OR c.investigation_id IS DISTINCT FROM e.investigation_id
  UNION ALL SELECT 'gas_units', count(*) = 26 AND count(DISTINCT (investigation_id,test,channel)) = 26
    AND bool_and(unit = '%'), count(*)::text FROM combuslab.saffire_channel_units WHERE channel IN ('o2','co2')
  UNION ALL SELECT 'masked_negative_fan_speed', count(*) FILTER (WHERE average_fan_speed < 0) = 0,
    count(*) FILTER (WHERE average_fan_speed < 0)::text FROM measurements
)
SELECT name, passed, observed FROM checks ORDER BY name;
