-- Count today's v4 transmissions, including retries. Never reduce a reservation counter.
with usage_today as (
    select endpoint_id, sum(attempts)::integer as calls
    from observation
    where requested_at >= date_trunc('day',now(),'Asia/Seoul')
    group by endpoint_id
)
update monitored_endpoint e
set spent_on=(now() at time zone 'Asia/Seoul')::date,
    spent=greatest(u.calls,case when e.spent_on=(now() at time zone 'Asia/Seoul')::date then e.spent else 0 end)
from usage_today u where e.id=u.endpoint_id;

-- A dynamic JSON API need not implement a health check's status contract.
-- Classification is explicit. A filename, path or content type does not imply a backend.
alter table monitored_endpoint drop constraint monitored_endpoint_kind_check;
alter table monitored_endpoint add check(kind in ('WEB','JSON','HEALTH','API_JSON'));
drop view monitor_history;
alter table monitored_endpoint alter column observation_type set expression as
    (case when kind in ('HEALTH','API_JSON') then 'API' else 'Deployment' end);
create view monitor_history as
select o.*, e.observation_type, e.kind, e.service_id, s.project_id, s.environment
from observation o join monitored_endpoint e on e.id=o.endpoint_id
join monitored_service s on s.id=e.service_id;
