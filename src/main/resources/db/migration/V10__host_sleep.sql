-- Periods in which the whole server stood still, usually because the Mac slept.
create table host_sleep (
    began timestamptz primary key,
    ended timestamptz not null,
    check (ended>began)
);
