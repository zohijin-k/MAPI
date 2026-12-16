-- Preserve service and endpoint identifiers, including every legacy history link.
create table monitor_project (
    id bigserial primary key,
    name varchar(60) not null,
    repository varchar(200) not null
);
alter table monitored_service add column project_id bigint references monitor_project;
insert into monitor_project(id,name,repository) select id,name,project from monitored_service;
select setval('monitor_project_id_seq',coalesce(max(id),0)+1,false) from monitor_project;
-- Only pair unambiguous web/API siblings from the same repository.
update monitored_service s set project_id=coalesce((
    select min(p.id) from monitor_project p
    where s.project<>'' and s.project=p.repository and s.name=p.name||' API'
    having count(*)=1
),s.id);
delete from monitor_project p where not exists (select from monitored_service where project_id=p.id);
alter table monitored_service alter column project_id set not null;
create index monitor_members on monitored_service(project_id,environment);
alter table monitored_endpoint
    add column observation_type text generated always as
        (case when kind='HEALTH' then 'API' else 'Deployment' end) stored,
    add column spent_on date,
    add column spent integer not null default 0 check (spent>=0);
alter table observation add column next_due timestamptz;
create index observation_failure on observation(endpoint_id,id desc) where failure is not null;

create table monitor_control (
    singleton boolean primary key default true check(singleton),
    paused boolean not null default false
);
insert into monitor_control default values;
-- No automatic traffic from test or preview entries left enabled by earlier versions.
update monitored_service set automatic=false where environment in ('Mock','Preview');

-- Origin, environment and path cannot be edited through the registry.
create view monitor_history as
select o.*, e.observation_type, e.kind, e.service_id, s.project_id, s.environment
from observation o join monitored_endpoint e on e.id=o.endpoint_id
join monitored_service s on s.id=e.service_id;
