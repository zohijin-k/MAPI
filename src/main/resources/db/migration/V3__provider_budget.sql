CREATE TABLE provider_budget (
    provider varchar(16) PRIMARY KEY,
    budget_date date NOT NULL,
    used integer NOT NULL DEFAULT 0 CHECK (used >= 0),
    owner uuid,
    lease_until timestamptz,
    blocked_until timestamptz,
    last_request varchar(256),
    finished_at timestamptz
);
