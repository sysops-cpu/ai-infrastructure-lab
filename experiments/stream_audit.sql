-- The caller binds a JSON document as :document. Read the observations, never its summary.
WITH requests AS (
    SELECT
        coalesce(json_extract(value, '$.batchThreads'), json_extract(value, '$.slots')) AS setting,
        json_extract(value, '$.condition') AS scenario,
        json_extract(value, '$.block') AS block_id,
        json_extract(value, '$.group') AS wave,
        json_extract(value, '$.ok') AS ok,
        json_extract(value, '$.offsetMs') AS offset_ms,
        json_extract(value, '$.firstMs') AS first_ms,
        json_extract(value, '$.endMs') AS end_ms,
        json_extract(value, '$.generated') AS generated
    FROM json_each(:document, '$.rows')
),
-- Four streams can overlap. Only the last end time closes a burst.
waves AS (
    SELECT setting, scenario, block_id, wave,
           count(*) AS attempts, sum(ok) AS completed,
           sum(CASE WHEN ok THEN generated ELSE 0 END) AS tokens,
           max(offset_ms + end_ms) AS wall_ms,
           max(offset_ms) - min(offset_ms) AS skew_ms
    FROM requests
    GROUP BY setting, scenario, block_id, wave
),
activity AS (
    SELECT setting, scenario, sum(attempts) AS attempts, sum(completed) AS complete,
           round(sum(tokens) * 1000.0 / nullif(sum(wall_ms), 0), 2) AS rate,
           round(max(skew_ms), 3) AS skew
    FROM waves
    GROUP BY setting, scenario
),
ranks AS (
    SELECT setting, scenario, first_ms, end_ms,
           row_number() OVER (PARTITION BY setting, scenario ORDER BY first_ms) AS first_rank,
           row_number() OVER (PARTITION BY setting, scenario ORDER BY end_ms) AS end_rank,
           count(*) OVER (PARTITION BY setting, scenario) AS n
    FROM requests WHERE ok = 1
),
-- ceil(95*n/100) is integer division of (95*n + 99) by 100.
quantiles AS (
    SELECT setting, scenario,
        max(first_ms) FILTER (WHERE first_rank = (n+1)/2) AS p50_first,
        max(first_ms) FILTER (WHERE first_rank = (95*n+99)/100) AS p95_first,
        max(end_ms) FILTER (WHERE end_rank = (n+1)/2) AS p50_end,
        max(end_ms) FILTER (WHERE end_rank = (95*n+99)/100) AS p95_end
    FROM ranks
    GROUP BY setting, scenario
)
SELECT setting, scenario, attempts, complete, rate AS tokensPerActiveSecond, skew AS maxLaunchSkewMs,
       p50_first AS p50FirstMs, p95_first AS p95FirstMs,
       p50_end AS p50EndMs, p95_end AS p95EndMs,
       CASE WHEN attempts = 72 AND complete = 72 AND p95_first <= 500 AND p95_end <= 3000
            THEN 1 ELSE 0 END AS passes
FROM activity LEFT JOIN quantiles USING (setting, scenario)
ORDER BY setting, scenario;
