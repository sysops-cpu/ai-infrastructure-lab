-- SQLite: derive the rate gates without reading any precomputed summaries.
WITH raw AS (
  SELECT b.value ->> '$.rate' AS rate,
         r.value ->> '$.route' AS route,
         r.value ->> '$.decision_us' AS latency,
         r.value ->> '$.correct' AS correct,
         r.value ->> '$.attempts' AS attempts,
         r.value ->> '$.valid' AS valid
    FROM json_each(:input, '$.blocks') b, json_each(b.value, '$.rows') r
), ranked AS (
  SELECT *,
         (route = 'shown') AS visible,
         row_number() OVER (PARTITION BY rate ORDER BY latency) AS position,
         count(*) OVER (PARTITION BY rate) AS n,
         row_number() OVER (PARTITION BY rate, route ORDER BY latency) AS pos_route,
         count(*) OVER (PARTITION BY rate, route) AS n_route
    FROM raw
), totals AS (
  SELECT rate, count(*) AS arrivals,
         sum(attempts) AS attempts,
         sum(valid) AS valid,
         sum(visible) AS shown,
         sum(coalesce(correct, 0)) AS correct,
         sum(route NOT IN ('shown','disagreement','score')) AS infrastructure,
         min(latency) FILTER (WHERE position * 100 >= n * 95) AS p95_us,
         min(latency) FILTER (WHERE visible AND pos_route * 100 >= n_route * 95) AS shown_p95_us
    FROM ranked
   GROUP BY rate
), result AS (
  SELECT *,
         (shown * 100 >= 40 * arrivals AND correct * 100 >= shown * 90
          AND p95_us <= 2000000 AND infrastructure = 0) AS passed
    FROM totals
), drills AS (
  SELECT t.key AS name, r.key AS idx, r.value ->> '$.route' AS route,
         r.value ->> '$.decision_us' AS latency, r.value ->> '$.arrival_us' AS jitter,
         r.value ->> '$.valid' AS valid, r.value ->> '$.worker_us' AS finished
    FROM json_each(:input, '$.drills') t, json_each(t.value) r
), checked AS (
  SELECT count(*) = 11 AND sum(latency <= 2000000) = 11
     AND sum(name = 'stall' AND idx < 4 AND route = 'deadline' AND valid = 2 AND finished >= 2200000
         AND finished >= 2000000 + (SELECT jitter FROM drills WHERE name = 'stall' AND idx = 4)) = 4
     AND sum(name = 'stall' AND idx = 4 AND route = 'overload') = 1
     AND sum(name = 'loss' AND route IN ('transport','invalid') AND valid = 1) = 1
     AND sum(name = 'next' AND route = 'suspended') = 1
     AND sum(name = 'recovery' AND route IN ('shown','score','disagreement') AND valid = 2) = 4
         AS drills_ok
    FROM drills
)
SELECT result.*, drills_ok AND min(passed) OVER (ORDER BY rate) AS eligible
  FROM result CROSS JOIN checked
 ORDER BY rate;
