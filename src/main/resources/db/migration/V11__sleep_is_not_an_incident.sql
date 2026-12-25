-- The ledger keeps connections that sleep cut off, because rechecks depend on it.
-- Counts, lights and alerts leave them out through this one flag. It follows the
-- cause, so an outage that goes on while the Mac is awake becomes an incident.
create index incident_slept on incident(endpoint_id) where cause='HOST_SLEEP';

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
       ) end as last_confirmed_at,
       o.automatic and coalesce(o.failure in ('NETWORK_ERROR','TIMEOUT'),false) and exists (
         select from incident i where i.endpoint_id=o.endpoint_id and i.cause='HOST_SLEEP'
           and o.id>=i.opened_run and (i.closed_run is null or o.id<i.closed_run)
       ) as asleep
from observation o join monitored_endpoint e on e.id=o.endpoint_id
join monitored_service s on s.id=e.service_id
where o.run_state<>'RUNNING';
