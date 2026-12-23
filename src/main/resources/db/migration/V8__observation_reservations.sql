-- One durable ID from reservation through completion. Existing observations are final.
alter table observation
    add column run_state text not null default 'COMPLETED'
        check (run_state in ('RUNNING','COMPLETED','UNKNOWN')),
    add column lease_owner uuid,
    add column reserved_at timestamptz,
    add column lease_until timestamptz,
    add constraint observation_reservation check (
        run_state='COMPLETED' or
        (lease_owner is not null and reserved_at is not null and lease_until is not null
         and status is null and failure is null and not complete));
create index observation_expiration on observation(lease_until) where run_state='RUNNING';
create index observation_confirmed on observation(endpoint_id,id desc)
    where run_state='COMPLETED' and failure is null and complete;

-- Hide in-flight rows. Do not expose lease ownership to API clients.
create or replace view monitor_history as
select o.id,o.endpoint_id,o.requested_at,o.automatic,o.status,o.failure,o.duration_ms,
       o.bytes_read,o.complete,o.shape,o.attempts,o.first_status,o.previous_id,o.changed,
       o.scope_changed,o.next_due,e.observation_type,e.kind,e.service_id,s.project_id,s.environment,
       o.run_state,o.reserved_at,o.lease_until,
       case when o.run_state='UNKNOWN' then (
         select prior.requested_at from observation prior
         where prior.endpoint_id=o.endpoint_id and prior.id<o.id
           and prior.run_state='COMPLETED' and prior.failure is null and prior.complete
         order by prior.id desc limit 1
       ) end as last_confirmed_at
from observation o join monitored_endpoint e on e.id=o.endpoint_id
join monitored_service s on s.id=e.service_id
where o.run_state<>'RUNNING';
