-- Reconstruct thresholds and holdout metrics from anonymous records alone.
-- :report is the UTF-8 JSON text. Calibration and evaluation never share labels.
WITH
 grid(t) AS (VALUES (0),(.50),(.60),(.70),(.80),(.85),(.90),(.925),(.95),(.975),(.99)),
 packets AS (
   SELECT json_extract(value,'$.job[0]') block,
          json_extract(value,'$.job[1]') arm,
          json_extract(value,'$.rows') lines
   FROM json_each(:report,'$.groups')
 ),
 trials AS (
  SELECT arm,block,json_extract(i.value,'$.first.ms') m1,
     json_extract(i.value,'$.second.ms') m2,
     json_extract(i.value,'$.first.error') IS NOT NULL AS f1,
     json_extract(i.value,'$.second.error') IS NOT NULL AS f2,
     COALESCE(json_extract(i.value,'$.first.right'),0) AS right1,
     COALESCE(json_extract(i.value,'$.agree'),0) AS agree,
     MIN(json_extract(i.value,'$.first.score'),json_extract(i.value,'$.second.score')) AS score
  FROM packets, json_each(packets.lines) AS i
 ),
 candidates AS (
   SELECT arm,t FROM trials CROSS JOIN grid
   WHERE block<2 AND agree=1 AND score>=t
   GROUP BY arm,t HAVING count(*)>=32 AND 10*sum(right1)>=9*count(*)
 ),
 chosen AS (SELECT arm,min(t) AS cutoff FROM candidates GROUP BY arm),
 policies(policy) AS (VALUES ('once'),('agreement'),('checked')),
 decisions AS (
   SELECT arm,policy,cutoff,right1,
     CASE WHEN policy='once' THEN m1 ELSE m2 END AS ms,
     CASE WHEN policy='once' THEN f1 ELSE f1+f2 END AS failures,
     CASE WHEN policy='once' THEN 1-f1
       WHEN policy='agreement' THEN agree
       WHEN agree=1 AND cutoff IS NOT NULL AND score>=cutoff THEN 1
       ELSE 0 END AS shown
   FROM trials LEFT JOIN chosen USING(arm) CROSS JOIN policies
   WHERE block>=2
 ),
 ordered AS (
   SELECT *, ROW_NUMBER() OVER (PARTITION BY arm,policy ORDER BY ms) AS ordinal,
     COUNT(*) OVER (PARTITION BY arm,policy) AS population
   FROM decisions
 ),
 stats AS (
   SELECT arm,policy,cutoff,count(*) AS n,sum(failures) AS failedCalls,
    sum(shown) AS shown, sum(right1*shown) AS correct,
    sum((1-right1)*shown) AS wrong, sum((ms<=2000)*shown*right1) AS onTime,
    min(CASE WHEN ordinal*100>=95*population THEN ms END) AS p95,
    (policy='once' OR (policy='checked' AND cutoff IS NOT NULL)) AS eligible
   FROM ordered GROUP BY arm,policy,cutoff
 )
SELECT *, (eligible AND failedCalls=0 AND 5*shown>=2*n AND 10*correct>=9*shown AND p95<=2000) AS passed
FROM stats
ORDER BY passed DESC,onTime DESC,wrong,(policy='checked'),(arm IN ('C','D')),(arm IN ('B','D')),policy;
