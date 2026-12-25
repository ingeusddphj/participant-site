alter table public.jobs add column if not exists body_html text
  constraint jobs_body_html_size check (octet_length(body_html) <= 300000);

notify pgrst, 'reload schema';
