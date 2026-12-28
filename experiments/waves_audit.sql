-- Independent SQL calculation of scheduled workload statistics. Keep rejections.
WITH work AS (
 SELECT b.value ->> '$.arm' AS arm, b.value ->> '$.block' AS block,
        CAST(w.key AS INTEGER) AS wave, t.value ->> '$.result.route' AS route,
        t.value ->> '$.result.correct' AS correct,
        t.value ->> '$.result.decision_us' AS latency
 FROM json_each(:input, '$.blocks') b, json_each(b.value, '$.waves') w, json_each(w.value) t
), ranked AS (
 SELECT *, row_number() OVER (PARTITION BY arm ORDER BY latency) AS seq,
        row_number() OVER (PARTITION BY arm,route ORDER BY latency) AS seq_route,
        count(*) OVER (PARTITION BY arm,route) AS per_route,
        count(*) OVER (PARTITION BY arm) AS n,
        (route NOT IN ('score','disagreement','shown')) AS service_miss
 FROM work
)
SELECT arm, count(*) AS arrivals, sum(route='shown') AS shown,
       sum(coalesce(correct, 0)) AS correct, sum(service_miss) AS infrastructure,
       min(latency) FILTER (WHERE seq * 100 >= n * 95) AS p95_us,
       min(latency) FILTER (WHERE route='shown' AND seq_route * 100 >= per_route*95) AS shown_p95_us,
       max(latency) AS max_us,
       count(DISTINCT (100*block + wave)) FILTER (WHERE service_miss) AS missed_waves,
       count(DISTINCT block) FILTER (WHERE service_miss AND wave=0) AS missed_starts
FROM ranked GROUP BY arm ORDER BY arm;
