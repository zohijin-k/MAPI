-- One row per run of consecutive automatic failures. Cause and resolution stay
-- null here: the application fills both, so old and new incidents share one rule set.
create table incident (
    id bigserial primary key,
    endpoint_id bigint not null references monitored_endpoint,
    opened_run bigint not null unique references observation,
    opened_at timestamptz not null,
    failure text not null,
    status integer,
    cause text,
    related bigint[] not null default '{}',
    closed_run bigint references observation,
    closed_at timestamptz,
    resolution text check (resolution in ('UNASSISTED','SOURCE_REFRESH','PROBE_RESTART')),
    interrupted boolean not null default false,
    check ((closed_run is null) = (closed_at is null)),
    check (closed_run is not null or resolution is null)
);
create unique index incident_open on incident(endpoint_id) where closed_at is null;
create index incident_recent on incident(opened_at desc);

-- The companion keeps only its latest 20 events on disk.
create table probe_event (
    probe text not null,
    at timestamptz not null,
    state text not null,
    primary key (probe, at, state)
);

-- Same boundaries as the operations report: partial, manual and unknown runs
-- neither open nor close an incident.
with outcome as (
    select id, endpoint_id, requested_at, failure, status,
           lag(failure) over (partition by endpoint_id order by requested_at, id) as prior
    from observation
    where automatic and run_state='COMPLETED' and failure is distinct from 'BODY_TOO_LARGE'
      and (complete or failure is not null)
)
insert into incident(endpoint_id,opened_run,opened_at,failure,status,closed_run,closed_at,interrupted)
select o.endpoint_id, o.id, o.requested_at, o.failure, o.status, c.id, c.requested_at,
       exists (select from observation u
               where u.endpoint_id=o.endpoint_id and u.automatic and u.run_state='UNKNOWN'
                 and u.requested_at>o.requested_at
                 and (c.id is null or u.requested_at<c.requested_at))
from outcome o
left join lateral (
    select id, requested_at from observation n
    where n.endpoint_id=o.endpoint_id and n.automatic and n.run_state='COMPLETED'
      and n.failure is null and n.complete and (n.requested_at,n.id)>(o.requested_at,o.id)
    order by n.requested_at, n.id limit 1
) c on true
where o.failure is not null and o.prior is null
order by o.requested_at, o.id;
