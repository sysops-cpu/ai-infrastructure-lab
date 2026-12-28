-- Independent reconstruction from raw events. Pass the JSON text as :trace.
-- Use signed outstanding faults per node, then count distinct unavailable nodes.
-- The primary implementation instead matches each individual fault signature.
WITH RECURSIVE events AS (
  SELECT json_extract(value,'$.node_id') AS node,
         CAST(ROUND(json_extract(value,'$.event_time') * 10000) AS INT) AS t,
         CASE json_extract(value,'$.event_type') WHEN 'fault_start' THEN 1 ELSE -1 END AS delta
  FROM json_each(:trace)
), offsets AS (
  SELECT node, t, SUM(delta) AS change FROM events GROUP BY node, t
), history AS (
  SELECT node, t AS a,
         LEAD(t) OVER (PARTITION BY node ORDER BY t) AS b,
         SUM(change) OVER (PARTITION BY node ORDER BY t) AS outstanding
  FROM offsets
), weeks(t) AS (
  SELECT 40000 UNION ALL SELECT t + 70000 FROM weeks WHERE t < 3470000
), boundaries AS (
  SELECT t FROM events WHERE t > 40000 AND t < 3470000
  UNION SELECT t FROM weeks
), spans AS (
  SELECT t AS a, LEAD(t) OVER (ORDER BY t) AS b FROM boundaries
)
SELECT s.a, s.b, COUNT(DISTINCT h.node) AS offline
FROM spans s
LEFT JOIN history h ON h.outstanding > 0 AND h.a <= s.a AND h.b > s.a
WHERE s.b IS NOT NULL
GROUP BY s.a, s.b ORDER BY s.a;
