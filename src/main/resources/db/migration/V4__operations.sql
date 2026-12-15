-- The existing provider keys are short IDs. Operations share a budget by origin.
ALTER TABLE provider_budget ALTER COLUMN provider TYPE varchar(300);
CREATE TABLE monitored_service (
 id bigserial PRIMARY KEY,
 name varchar(60) NOT NULL,
 category varchar(32) NOT NULL,
 description varchar(240) NOT NULL,
 project varchar(200) NOT NULL,
 environment text NOT NULL CHECK(environment IN ('Local','Preview','Production','Mock')),
 origin varchar(260) NOT NULL,
 state text NOT NULL DEFAULT 'ACTIVE' CHECK(state IN ('ACTIVE','PAUSED','ARCHIVED')),
 automatic boolean NOT NULL DEFAULT false,
 UNIQUE(environment, origin)
);
CREATE TABLE monitored_endpoint (
 id bigserial PRIMARY KEY,
 service_id bigint NOT NULL REFERENCES monitored_service,
 path varchar(200) NOT NULL,
 kind text NOT NULL CHECK(kind IN ('WEB','JSON','HEALTH')),
 verified boolean NOT NULL DEFAULT false,
 minutes integer NOT NULL DEFAULT 0 CHECK(minutes=0 OR minutes BETWEEN 5 AND 1440),
 due timestamptz,
 UNIQUE(service_id,path)
);
CREATE INDEX monitor_due ON monitored_endpoint(due) WHERE minutes>0;
CREATE TABLE observation (
 id bigserial PRIMARY KEY,
 endpoint_id bigint NOT NULL REFERENCES monitored_endpoint,
 requested_at timestamptz NOT NULL,
 automatic boolean NOT NULL,
 status int,
 failure text,
 duration_ms bigint NOT NULL,
 bytes_read integer NOT NULL,
 complete boolean NOT NULL,
 shape jsonb,
 attempts integer NOT NULL CHECK(attempts BETWEEN 1 AND 2),
 first_status integer,
 previous_id bigint REFERENCES observation,
 changed boolean,
 scope_changed boolean NOT NULL
);
CREATE INDEX observation_history ON observation(requested_at DESC,id DESC);
CREATE INDEX observation_latest ON observation(endpoint_id,id DESC);
CREATE INDEX observation_previous ON observation(endpoint_id,(failure IS NULL),id DESC);
CREATE INDEX observation_changes ON observation(id DESC) WHERE changed OR scope_changed;
