-- Keep observation foreign keys intact. A new registration gets new IDs.
alter table monitored_service drop constraint monitored_service_state_check;
alter table monitored_service add check (state in ('ACTIVE','PAUSED','ARCHIVED','DELETED'));
alter table monitored_service drop constraint monitored_service_environment_origin_key;
create unique index monitored_service_registered_origin on monitored_service(environment,origin)
    where state <> 'DELETED';
