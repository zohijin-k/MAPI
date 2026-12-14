CREATE TABLE api_definition (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    name varchar(100) NOT NULL CHECK (length(btrim(name)) > 0),
    method varchar(7) NOT NULL CHECK (method IN ('GET','POST','PUT','PATCH','DELETE','HEAD','OPTIONS')),
    target varchar(40)
);

CREATE TABLE api_execution (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    api_id bigint NOT NULL REFERENCES api_definition(id),
    method varchar(7) NOT NULL CHECK (method = 'GET'),
    requested_at timestamptz NOT NULL,
    responded_at timestamptz,
    duration_ms bigint NOT NULL CHECK (duration_ms >= 0),
    external_status integer CHECK (external_status BETWEEN 100 AND 599),
    success boolean NOT NULL,
    failure varchar(32),
    observation jsonb NOT NULL,
    CHECK (success = (failure IS NULL)),
    CHECK (NOT success OR (external_status IS NOT NULL AND external_status BETWEEN 200 AND 299)),
    CHECK ((responded_at IS NULL) = (external_status IS NULL))
);

CREATE INDEX api_execution_history ON api_execution (api_id, id DESC);
