-- The companion keeps only its latest result, so why a source failed is lost once it
-- recovers. Keep the saved reason with the incident. Earlier incidents stay unknown.
alter table incident add column reason text;
