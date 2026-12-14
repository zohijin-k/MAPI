ALTER TABLE api_definition
    ADD COLUMN description varchar(400),
    ADD COLUMN documentation_url varchar(512),
    ADD COLUMN page_no integer CHECK (page_no BETWEEN 1 AND 10000),
    ADD COLUMN num_of_rows integer CHECK (num_of_rows BETWEEN 1 AND 100),
    ADD COLUMN response_type varchar(4) CHECK (response_type IN ('json', 'xml')),
    ADD COLUMN deleted boolean NOT NULL DEFAULT false,
    ADD COLUMN version bigint NOT NULL DEFAULT 0;

CREATE INDEX active_api_list ON api_definition(id DESC) WHERE NOT deleted;
