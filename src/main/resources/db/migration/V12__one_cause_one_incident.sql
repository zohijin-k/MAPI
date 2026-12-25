-- Sources that share one companion are now linked by their first check after the
-- failure began, not only within five minutes. Clearing the cause makes the
-- application explain these incidents again when it starts.
update incident set cause=null where cause in ('SOURCE_STATUS','SHARED_PROBE');
