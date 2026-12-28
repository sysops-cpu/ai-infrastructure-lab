-- Independent SQL audit for the fixed terminology rule. Bind :input to the JSON file.
WITH observations AS (
 SELECT CAST(g.key AS INTEGER)*4+CAST(r.key AS INTEGER)+1 AS pos,
  r.value ->> '$.second.ms' AS ms,
  r.value ->> '$.first.right' AS good,
  COALESCE((r.value ->> '$.agree')=1 AND
     (r.value ->> '$.first.score')>=.99 AND
     (r.value ->> '$.second.score')>=.99,0) AS visible,
  ((r.value ->> '$.first.error') IS NOT NULL)+((r.value ->> '$.second.error') IS NOT NULL) AS failed
 FROM json_each(:input,'$.groups') g, json_each(g.value,'$.rows') r
), ranks AS (
 SELECT *,row_number() OVER (ORDER BY ms,pos) AS n FROM observations
)
SELECT count(*) AS questions, sum(failed) AS failures, SUM(visible) AS shown, SUM(visible*good) AS rights,
 SUM(visible*(1-good)) AS wrong, SUM(visible*good*(ms<=2000)) AS timely, MIN(CASE WHEN n>=130 THEN ms END) AS p95,
 (SELECT group_concat(pos,',') FROM (SELECT pos FROM observations WHERE NOT good AND visible ORDER BY pos)) AS misses
FROM ranks;
