-- One fixed seven-day window per public endpoint, selected before cutover.
-- Run with psql -X -v endpoint=... -v minutes=... -v start_at=... -f lab/coverage.sql
\set ON_ERROR_STOP on
begin read only;
with config as (
  select e.id, :'start_at'::timestamptz as started, make_interval(mins => :minutes) as span
  from monitored_endpoint e join monitored_service s on e.service_id=s.id
  where e.id=:endpoint and e.kind in ('WEB','HEALTH') and s.environment='Production'
    and :minutes between 5 and 1440
), slots as (
  select id,t,t+span as stop
  from config c cross join lateral generate_series(started,started+interval '168 hours'-span,span) t
  where started+interval '168 hours'<=now()
), receipts as (
  select slots.id,t,
      count(o.id) filter(where run_state='COMPLETED') as recorded,
      count(o.id) filter(where run_state='UNKNOWN') as missing,
      count(o.id) filter(where run_state='RUNNING') as pending
  from slots left join observation o on o.endpoint_id=slots.id and o.automatic
      and o.reserved_at>=t and o.reserved_at<slots.stop
  group by slots.id,t
)
select id,count(*) as planned_slots,count(*) filter(where recorded>0) as recorded_slots,
    count(*) filter(where recorded=0 and pending=0 and missing=0) as empty_slots,
    sum(missing) as unknown_runs,sum(pending) as pending_runs,
    round(100.0*count(*) filter(where recorded>0)/count(*),2) as coverage_percent
from receipts group by id;
commit;
